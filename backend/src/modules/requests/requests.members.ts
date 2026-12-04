/**
 * Adding a person to a retainer matter from one of its requests, to assign
 * work (docs/request-triage.md, "Who should take it"). Few and strict rules:
 *
 *   who      the matter owner or a firm owner/admin, who must already be able to
 *            open the matter (an active member), and not a person in training
 *   whom     somebody of the firm who is not active on the matter, never the
 *            person adding
 *   how      always as `editor`; the request takes no role, and a `confirm: true`
 *            is required, so nothing is written by accident
 *   record   an insert-only request event and an audit row: who, whom, role,
 *            never text
 *
 * The write is one `matter_memberships` row. The database's own triggers keep a
 * private matter's project access in step with its team and advance the
 * organization's authorization epoch, exactly as for any other change of a
 * matter's team. Nothing here caches a decision, and removing the row ends the
 * member's access on their next request.
 */

import type { MatterRequestMemberAdded, MatterRequestMemberCandidates } from "@mike/contracts";
import { getOrgRole } from "../../lib/access";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { resolveTrainingStage } from "../../lib/training";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember, type MatterAccess } from "../matters/matters.service";
import { suggestedLevel } from "./requests.assignees";
import { recordRequestEvent } from "./requests.events";
import { ASSIGN_TRAINEE_CODE, INVALID_REQUEST_CODE, NOT_A_RETAINER_CODE } from "./requests.shared";

export const ADD_MEMBER_FORBIDDEN_CODE = "add_member_forbidden";
export const CONFIRMATION_REQUIRED_CODE = "confirmation_required";
export const CANNOT_ADD_SELF_CODE = "cannot_add_self";
export const ALREADY_MEMBER_CODE = "already_member";
export const MEMBER_ADDED_AUDIT_ACTION = "matter.member_added";

const NOT_FOUND = "Not found";

type Actor = { userId: string; userEmail?: string | null; projectId: unknown; matterId: unknown };

/** The matter owner, or a firm owner or admin (who is on the matter, or access would not have come this far). */
export async function mayAddMembers(db: Db, userId: string, access: MatterAccess): Promise<boolean> {
  if (access.role === "matter_owner") return true;
  const orgRole = await getOrgRole(userId, access.organizationId, db);
  return orgRole === "owner" || orgRole === "admin";
}

async function authorize(db: Db, actor: Actor): Promise<ServiceResult<MatterAccess>> {
  const access = await authorizeMatterMember(db, { ...actor, write: true });
  if (!access.ok) return access;
  if (!access.data.isRetainer) return failure("conflict", "The matter is not a retainer.", NOT_A_RETAINER_CODE);
  const stage = await resolveTrainingStage(db, actor.userId, {
    orgId: access.data.organizationId,
    projectId: access.data.projectId,
  });
  if (stage !== null) return failure("forbidden", "People in training cannot add people to a matter.", ASSIGN_TRAINEE_CODE);
  if (!(await mayAddMembers(db, actor.userId, access.data)))
    return failure("forbidden", "Only the matter owner or a firm admin can add a person.", ADD_MEMBER_FORBIDDEN_CODE);
  return access;
}

async function requestExists(db: Db, matterId: string, requestId: unknown): Promise<ServiceResult<null>> {
  if (typeof requestId !== "string" || !isUuid(requestId)) return failure("not_found", NOT_FOUND);
  const { data, error } = await db
    .from("matter_requests")
    .select("id")
    .eq("id", requestId)
    .eq("matter_id", matterId)
    .maybeSingle();
  if (error) return internalFailure(error);
  return data ? ok(null) : failure("not_found", NOT_FOUND);
}

/** The firm's people who are not active on the matter, for the one who may add them. */
export async function listMemberCandidates(
  db: Db,
  actor: Actor & { requestId: unknown },
): Promise<ServiceResult<MatterRequestMemberCandidates>> {
  try {
    const access = await authorize(db, actor);
    if (!access.ok) return access;
    const { matterId, organizationId } = access.data;
    const found = await requestExists(db, matterId, actor.requestId);
    if (!found.ok) return found;
    const [orgMembers, memberships] = await Promise.all([
      db.from("org_members").select("user_id, role").eq("org_id", organizationId),
      db.from("matter_memberships").select("user_id").eq("matter_id", matterId).eq("status", "active"),
    ]);
    if (orgMembers.error) return internalFailure(orgMembers.error);
    if (memberships.error) return internalFailure(memberships.error);
    const onMatter = new Set(((memberships.data ?? []) as unknown as { user_id: string }[]).map((row) => row.user_id));
    const people = ((orgMembers.data ?? []) as unknown as { user_id: string; role: string }[]).filter(
      (row) => !onMatter.has(row.user_id) && row.user_id !== actor.userId,
    );
    if (people.length === 0) return ok({ candidates: [] });
    const ids = people.map((row) => row.user_id);
    const stages = await db
      .from("training_stages")
      .select("trainee_user_id, stage")
      .eq("org_id", organizationId)
      .in("trainee_user_id", ids);
    if (stages.error) return internalFailure(stages.error);
    const stageOf = new Map<string, string>();
    for (const row of (stages.data ?? []) as unknown as { trainee_user_id: string; stage: string }[])
      if (stageOf.get(row.trainee_user_id) !== "pasante") stageOf.set(row.trainee_user_id, row.stage);
    const profiles = await loadCreatorProfiles(db, ids.map((user_id) => ({ user_id })));
    return ok({
      candidates: people
        .map((row) => {
          const profile = profiles.get(row.user_id);
          return {
            user_id: row.user_id,
            display_name: profile?.display_name ?? null,
            email: profile?.email ?? null,
            suggested_level: suggestedLevel(stageOf.get(row.user_id) ?? null, row.role),
          };
        })
        .sort((a, b) => (a.display_name ?? a.email ?? "").localeCompare(b.display_name ?? b.email ?? "")),
    });
  } catch (error) {
    return internalFailure(error);
  }
}

/** The body is exactly `{ user_id, confirm: true }`; anything else, a role included, is refused. */
function parseBody(body: unknown): ServiceResult<string> {
  const invalid = () => failure("validation", "Invalid request.", INVALID_REQUEST_CODE);
  if (typeof body !== "object" || body === null || Array.isArray(body)) return invalid();
  const keys = Object.keys(body);
  if (keys.some((key) => key !== "user_id" && key !== "confirm")) return invalid();
  const { user_id: userId, confirm } = body as { user_id?: unknown; confirm?: unknown };
  if (typeof userId !== "string" || !isUuid(userId)) return invalid();
  if (confirm !== true)
    return failure("validation", "Confirm before adding a person to the matter.", CONFIRMATION_REQUIRED_CODE);
  return ok(userId);
}

export async function addMatterMember(
  db: Db,
  actor: Actor & { requestId: unknown; body: unknown },
): Promise<ServiceResult<MatterRequestMemberAdded>> {
  try {
    const access = await authorize(db, actor);
    if (!access.ok) return access;
    const { matterId, projectId, organizationId } = access.data;
    const found = await requestExists(db, matterId, actor.requestId);
    if (!found.ok) return found;
    const parsed = parseBody(actor.body);
    if (!parsed.ok) return parsed;
    const target = parsed.data;
    if (target === actor.userId)
      return failure("validation", "Nobody adds themself to a matter.", CANNOT_ADD_SELF_CODE);

    const { data: orgMember, error: orgError } = await db
      .from("org_members")
      .select("user_id")
      .eq("org_id", organizationId)
      .eq("user_id", target)
      .maybeSingle();
    if (orgError) return internalFailure(orgError);
    if (!orgMember) return failure("not_found", NOT_FOUND);

    const { data: existing, error: existingError } = await db
      .from("matter_memberships")
      .select("status")
      .eq("matter_id", matterId)
      .eq("user_id", target)
      .maybeSingle();
    if (existingError) return internalFailure(existingError);
    const current = existing as { status?: string } | null;
    if (current?.status === "active")
      return failure("conflict", "That person is already on the matter.", ALREADY_MEMBER_CODE);

    const write = current
      ? await db
          .from("matter_memberships")
          .update({ role: "editor", status: "active" })
          .eq("matter_id", matterId)
          .eq("user_id", target)
      : await db.from("matter_memberships").insert({ matter_id: matterId, user_id: target, role: "editor", status: "active" });
    if (write.error) return internalFailure(write.error);

    await recordRequestEvent(db, {
      requestId: actor.requestId as string,
      matterId,
      actorUserId: actor.userId,
      action: "member_added",
      detail: { member_user_id: target, role: "editor", from: "suggestion" },
    });
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: organizationId,
      action: MEMBER_ADDED_AUDIT_ACTION,
      surface: "matter",
      projectId,
      detail: { matter_id: matterId, request_id: actor.requestId, member_user_id: target, role: "editor" },
    });
    return ok({ user_id: target, role: "editor" });
  } catch (error) {
    return internalFailure(error);
  }
}
