// Who carries an asunto (projects.user_id) while they stay in the firm.
//
// Only a firm owner or admin who can open the asunto, and who is not in
// training, changes it; the new carrier is another active firm member who is not
// in training (the same stage reading as assigning a request). The write is one
// database call, change_project_carrier, under the firm's lock: the carrier,
// the matter team (new carrier matter_owner, previous carrier editor) or the
// previous carrier's access on an asunto without a team, and the insert-only
// audit row move together. Chats and documents are not touched: they belong
// to whoever made them.

import { checkProjectAccess } from "../../lib/access";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { pickEffectiveStage, resolveTrainingStage } from "../../lib/training";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { isUuid } from "../../lib/uuid";

export const CARRIER_FORBIDDEN_CODE = "carrier_forbidden";
export const CARRIER_TARGET_INVALID_CODE = "carrier_target_invalid";
export const CARRIER_TARGET_TRAINEE_CODE = "carrier_target_trainee";
export const CARRIER_UNCHANGED_CODE = "carrier_unchanged";

const NOT_FOUND = failure("not_found", "Project not found");

export type CarrierPerson = { user_id: string; display_name: string | null; email: string | null };
export type ProjectCarrierOptions = {
  carrier: CarrierPerson | null;
  /** The asunto has a team (an iguala or private matter): the previous carrier stays on it as editor. */
  has_team: boolean;
  candidates: CarrierPerson[];
};
export type ProjectCarrierChange = { user_id: string; previous_user_id: string | null; matter_id: string | null };

type Actor = { projectId: string; userId: string; userEmail?: string };
type Scope = { orgId: string; carrierId: string | null; practice: string | null; hasTeam: boolean };

/** Reachable by the actor, in a firm, the actor an owner/admin outside training. */
async function authorize(db: Db, actor: Actor): Promise<ServiceResult<Scope>> {
  if (!isUuid(actor.projectId)) return NOT_FOUND;
  const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
  if (!access.ok) return NOT_FOUND;
  const project = access.project as { org_id?: string | null; user_id?: string | null };
  const orgId = project.org_id;
  if (!orgId) return NOT_FOUND;
  const forbidden = failure("forbidden", "Only a firm owner or admin can change who carries an asunto.", CARRIER_FORBIDDEN_CODE);
  if (access.orgRole !== "owner" && access.orgRole !== "admin") return forbidden;
  const stage = await resolveTrainingStage(db, actor.userId, { orgId, projectId: actor.projectId });
  if (stage !== null) return forbidden;
  const { data: row, error } = await db.from("projects").select("practice").eq("id", actor.projectId).maybeSingle();
  if (error) return internalFailure(error);
  const { data: matter, error: matterError } = await db.from("matters").select("id").eq("project_id", actor.projectId).maybeSingle();
  if (matterError) return internalFailure(matterError);
  return ok({
    orgId,
    carrierId: project.user_id ?? null,
    practice: (row as { practice?: string | null } | null)?.practice ?? null,
    hasTeam: !!matter,
  });
}

/** Active firm members who are not in training, for the project's practice area. */
async function eligibleMembers(db: Db, scope: Scope): Promise<ServiceResult<{ eligible: string[]; trainees: Set<string> }>> {
  const members = await db.from("org_members").select("user_id").eq("org_id", scope.orgId);
  if (members.error) return internalFailure(members.error);
  const ids = ((members.data ?? []) as { user_id: string }[]).map((row) => row.user_id);
  if (ids.length === 0) return ok({ eligible: [], trainees: new Set() });
  const stages = await db.from("training_stages").select("trainee_user_id, practice, stage").eq("org_id", scope.orgId).in("trainee_user_id", ids);
  if (stages.error) return internalFailure(stages.error);
  const rowsOf = new Map<string, { practice: string | null; stage: string }[]>();
  for (const row of (stages.data ?? []) as { trainee_user_id: string; practice: string | null; stage: string }[])
    rowsOf.set(row.trainee_user_id, [...(rowsOf.get(row.trainee_user_id) ?? []), row]);
  const leaving = await db.from("user_profiles").select("user_id").in("user_id", ids).not("account_deletion_requested_at", "is", null);
  if (leaving.error) return internalFailure(leaving.error);
  const gone = new Set(((leaving.data ?? []) as { user_id: string }[]).map((row) => row.user_id));
  const trainees = new Set(ids.filter((id) => pickEffectiveStage(rowsOf.get(id) ?? [], scope.practice) !== null));
  return ok({ eligible: ids.filter((id) => !gone.has(id) && !trainees.has(id)), trainees });
}

/** The current carrier and the people the asunto may be handed to, for who may change it. */
export async function getProjectCarrierOptions(db: Db, actor: Actor): Promise<ServiceResult<ProjectCarrierOptions>> {
  try {
    const scope = await authorize(db, actor);
    if (!scope.ok) return scope;
    const eligible = await eligibleMembers(db, scope.data);
    if (!eligible.ok) return eligible;
    const ids = [...new Set([...(scope.data.carrierId ? [scope.data.carrierId] : []), ...eligible.data.eligible])];
    const profiles = await loadCreatorProfiles(db, ids.map((user_id) => ({ user_id })));
    const person = (user_id: string): CarrierPerson => ({
      user_id,
      display_name: profiles.get(user_id)?.display_name ?? null,
      email: profiles.get(user_id)?.email ?? null,
    });
    return ok({
      carrier: scope.data.carrierId ? person(scope.data.carrierId) : null,
      has_team: scope.data.hasTeam,
      candidates: eligible.data.eligible
        .filter((id) => id !== scope.data.carrierId)
        .map(person)
        .sort((a, b) => (a.display_name ?? a.email ?? "").localeCompare(b.display_name ?? b.email ?? "")),
    });
  } catch (error) {
    return internalFailure(error);
  }
}

function sqlFailure(error: { code?: string | null }): ServiceResult<never> {
  switch (error.code) {
    case "P0002":
      return NOT_FOUND;
    case "42501":
      return failure("forbidden", "Only a firm owner or admin can change who carries an asunto.", CARRIER_FORBIDDEN_CODE);
    case "22023":
      return failure("validation", "Choose another current member of the firm.", CARRIER_TARGET_INVALID_CODE);
    default:
      return internalFailure(error);
  }
}

/** The body is exactly `{ user_id }`. */
export async function changeProjectCarrier(
  db: Db,
  actor: Actor & { body: unknown },
): Promise<ServiceResult<ProjectCarrierChange>> {
  try {
    const invalid = failure("validation", "Choose another current member of the firm.", CARRIER_TARGET_INVALID_CODE);
    const body = actor.body;
    if (typeof body !== "object" || body === null || Array.isArray(body)) return invalid;
    if (Object.keys(body).some((key) => key !== "user_id")) return invalid;
    const target = (body as { user_id?: unknown }).user_id;
    if (typeof target !== "string" || !isUuid(target)) return invalid;

    const scope = await authorize(db, actor);
    if (!scope.ok) return scope;
    if (target === scope.data.carrierId)
      return failure("conflict", "That person already carries this asunto.", CARRIER_UNCHANGED_CODE);
    const eligible = await eligibleMembers(db, scope.data);
    if (!eligible.ok) return eligible;
    if (!eligible.data.eligible.includes(target))
      return eligible.data.trainees.has(target)
        ? failure("validation", "People in training cannot carry an asunto.", CARRIER_TARGET_TRAINEE_CODE)
        : invalid;
    const { data, error } = await db.rpc("change_project_carrier", {
      p_actor_id: actor.userId,
      p_project_id: actor.projectId,
      p_target_user_id: target,
    });
    if (error) return sqlFailure(error);
    const row = data as { owner_user_id?: unknown; previous_user_id?: unknown; matter_id?: unknown } | null;
    if (!row || row.owner_user_id !== target) return internalFailure(new Error("carrier change is malformed"));
    return ok({
      user_id: target,
      previous_user_id: typeof row.previous_user_id === "string" ? row.previous_user_id : null,
      matter_id: typeof row.matter_id === "string" ? row.matter_id : null,
    });
  } catch (error) {
    return internalFailure(error);
  }
}
