/**
 * Who should take a request (docs/request-triage.md, "Who should take it"):
 * a short ordered list of the matter's own owners and editors, each with the
 * reasons it is there. It is made in code, by comparing the candidates with one
 * another; no model is asked, no score is shown, and nothing here is sent to
 * Jev or to the firm's AI route.
 *
 * What counts, in this order of weight:
 *   level      the person's cost level against the request's complexity
 *   practice   the matter's practice area against the areas the person declared
 *   load       «within» or «near» their capacity (never a number)
 *   history    requests of the same type the person closed IN THIS MATTER, never
 *              in another one
 * Two rules remove a person before the ordering: an urgent request is not
 * suggested to an apprentice unless the apprentice's mentor is on the matter,
 * and a routine one is not suggested to a partner who is near their capacity.
 * Equal candidates are told apart by a hash of the request and the person, so
 * the same request always gives the same list and no name always comes first.
 *
 * A reason is a code with a small value; the screen words it in the reader's
 * language. Missing data is said as such (`*_no_data`), never filled in.
 */

import { createHash } from "node:crypto";
import type {
  MatterRequestComplexity,
  MatterRequestLevel,
  PersonLoadStatus,
  SuggestedOwner,
  SuggestedOwnerOption,
  SuggestedOwnerReason,
  TriageUrgency,
} from "@mike/contracts";
import { normalizePractice, projectPractice } from "../../lib/training";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { listAssignees } from "./requests.assignees";
import { getAssigneeStatuses } from "./requests.load";

export const SUGGESTED_OWNER_MAX = 3;
/** Rows of closed requests read for the history of one matter and type. */
const HISTORY_ROWS = 1_000;

const FITS: Record<MatterRequestComplexity, readonly MatterRequestLevel[]> = {
  routine: ["apprentice", "junior"],
  standard: ["junior", "senior"],
  complex: ["senior", "partner"],
};

export type OwnerCandidate = {
  user_id: string;
  label: string | null;
  level: MatterRequestLevel | null;
  /** The firm's practice areas the person declared (normalized); empty when none. */
  areas: readonly string[];
  load: PersonLoadStatus | null;
  /** Requests of this type the person closed in this matter. */
  history: number;
  /** The person is an apprentice and their mentor is on the matter. */
  mentorInMatter: boolean;
};

export type RankInput = {
  requestId: string;
  complexity: MatterRequestComplexity;
  urgency: TriageUrgency;
  /** The matter's practice area, normalized; null when it has none. */
  practice: string | null;
  /** The practice area as written, for the reason's sentence. */
  practiceLabel: string | null;
  jevUserId: string | null;
  candidates: readonly OwnerCandidate[];
};

const tiebreak = (requestId: string, userId: string) => createHash("sha256").update(`${requestId}:${userId}`).digest("hex");

function levelRank(level: MatterRequestLevel | null, complexity: MatterRequestComplexity): number {
  if (level === null) return 1;
  return FITS[complexity].includes(level) ? 0 : 2;
}

function practiceRank(areas: readonly string[], practice: string | null): number {
  if (practice === null || areas.length === 0) return 1;
  return areas.includes(practice) ? 0 : 2;
}

const loadRank = (load: PersonLoadStatus | null) => (load === "within" ? 0 : load === "near" ? 2 : 1);

/** Whether the request's urgency and the person's level or load take them out of the list. */
function excluded(candidate: OwnerCandidate, input: RankInput): boolean {
  if (input.urgency === "urgent" && candidate.level === "apprentice" && !candidate.mentorInMatter) return true;
  if (input.complexity === "routine" && candidate.level === "partner" && candidate.load === "near") return true;
  return false;
}

function reasonsOf(candidate: OwnerCandidate, input: RankInput): SuggestedOwnerReason[] {
  const reasons: SuggestedOwnerReason[] = [];
  if (candidate.level !== null && levelRank(candidate.level, input.complexity) === 0)
    reasons.push({ code: "level_fits", complexity: input.complexity });
  if (input.practice === null || candidate.areas.length === 0) reasons.push({ code: "practice_no_data" });
  else if (candidate.areas.includes(input.practice)) reasons.push({ code: "practice_match", practice: input.practiceLabel ?? input.practice });
  else reasons.push({ code: "practice_other" });
  reasons.push({ code: candidate.load === "within" ? "load_within" : candidate.load === "near" ? "load_near" : "load_no_data" });
  if (candidate.history > 0) reasons.push({ code: "history", count: candidate.history });
  if (input.urgency === "urgent" && candidate.level === "apprentice" && candidate.mentorInMatter) reasons.push({ code: "mentor_in_matter" });
  return reasons;
}

/** The ordered list, at most three, from people already known to be eligible. Pure and deterministic. */
export function rankOwners(input: RankInput): SuggestedOwner {
  const options = input.candidates
    .filter((candidate) => !excluded(candidate, input))
    .map((candidate) => ({ candidate, hash: tiebreak(input.requestId, candidate.user_id) }))
    .sort(
      (a, b) =>
        levelRank(a.candidate.level, input.complexity) - levelRank(b.candidate.level, input.complexity) ||
        practiceRank(a.candidate.areas, input.practice) - practiceRank(b.candidate.areas, input.practice) ||
        loadRank(a.candidate.load) - loadRank(b.candidate.load) ||
        b.candidate.history - a.candidate.history ||
        (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0),
    )
    .slice(0, SUGGESTED_OWNER_MAX)
    .map(({ candidate }): SuggestedOwnerOption => ({
      user_id: candidate.user_id,
      user_label: candidate.label,
      level: candidate.level,
      reasons: reasonsOf(candidate, input),
      jev: candidate.user_id === input.jevUserId,
    }));
  return { options };
}

type Scope = {
  userId: string;
  orgId: string;
  projectId: string;
  matterId: string;
  requestId: string;
  typeId: string;
  complexity: MatterRequestComplexity;
  urgency: TriageUrgency;
  jevUserId: string | null;
};

/**
 * Reads what the ranking needs and ranks. The caller has shown that the reader
 * assigns work in this matter and is not in training; for anybody else the card
 * carries no suggestion. Every read is in this matter and firm.
 */
export async function suggestOwner(db: Db, scope: Scope): Promise<ServiceResult<SuggestedOwner>> {
  try {
    const assignees = await listAssignees(db, { matterId: scope.matterId, organizationId: scope.orgId });
    if (!assignees.ok) return assignees;
    const people = assignees.data;
    if (people.length === 0) return ok({ options: [] });
    const ids = people.map((person) => person.user_id);
    const apprentices = people.filter((person) => person.suggested_level === "apprentice").map((person) => person.user_id);

    const [capacity, statuses, closed, pupils, members, practice] = await Promise.all([
      db.from("person_capacity").select("user_id, practice_areas").eq("org_id", scope.orgId).in("user_id", ids),
      getAssigneeStatuses(db, scope.orgId, scope.userId, ids),
      db
        .from("matter_requests")
        .select("assignee_user_id")
        .eq("matter_id", scope.matterId)
        .eq("type_id", scope.typeId)
        .eq("status", "closed")
        .neq("id", scope.requestId)
        .in("assignee_user_id", ids)
        .limit(HISTORY_ROWS),
      apprentices.length > 0
        ? db.from("training_pupils").select("trainee_user_id, mentor_user_id").eq("org_id", scope.orgId).in("trainee_user_id", apprentices)
        : Promise.resolve({ data: [], error: null }),
      db.from("matter_memberships").select("user_id").eq("matter_id", scope.matterId).eq("status", "active"),
      projectPractice(db, scope.projectId),
    ]);
    if (capacity.error) return internalFailure(capacity.error);
    if (!statuses.ok) return statuses;
    if (closed.error) return internalFailure(closed.error);
    if (pupils.error) return internalFailure(pupils.error);
    if (members.error) return internalFailure(members.error);

    const areasOf = new Map(
      ((capacity.data ?? []) as unknown as { user_id: string; practice_areas: string[] | null }[]).map((row) => [
        row.user_id,
        (row.practice_areas ?? []).map((area) => normalizePractice(area)).filter((area): area is string => area !== null),
      ]),
    );
    const history = new Map<string, number>();
    for (const row of (closed.data ?? []) as unknown as { assignee_user_id: string | null }[])
      if (row.assignee_user_id) history.set(row.assignee_user_id, (history.get(row.assignee_user_id) ?? 0) + 1);
    const onMatter = new Set(((members.data ?? []) as unknown as { user_id: string }[]).map((row) => row.user_id));
    const mentorOf = new Map(
      ((pupils.data ?? []) as unknown as { trainee_user_id: string; mentor_user_id: string }[]).map((row) => [row.trainee_user_id, row.mentor_user_id]),
    );

    return ok(
      rankOwners({
        requestId: scope.requestId,
        complexity: scope.complexity,
        urgency: scope.urgency,
        practice,
        practiceLabel: practice,
        jevUserId: scope.jevUserId,
        candidates: people.map((person) => ({
          user_id: person.user_id,
          label: person.display_name ?? person.email,
          level: person.suggested_level,
          areas: areasOf.get(person.user_id) ?? [],
          load: statuses.data.get(person.user_id) ?? null,
          history: history.get(person.user_id) ?? 0,
          mentorInMatter: mentorOf.has(person.user_id) && onMatter.has(mentorOf.get(person.user_id) as string),
        })),
      }),
    );
  } catch (error) {
    return internalFailure(error);
  }
}
