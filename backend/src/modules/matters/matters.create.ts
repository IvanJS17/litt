/**
 * Making an iguala from the app (docs/matter-requests.md, «Crear una iguala»).
 *
 * A person says «asunto» for a project. An iguala is that project bound to a
 * PRIVATE matter with a team, marked as a retainer. Nothing in the app created
 * the matter row before, so every feature that hangs from a retainer (requests,
 * client profile, radar, report, email rules, WhatsApp) was unreachable.
 *
 * Creating the matter and writing its team change who can reach the asunto, so
 * both are single database calls (create_retainer_matter, set_matter_team):
 * the firm's workspace, the matter, the team, the project turning private and
 * the audit events are one transaction, and the function rechecks who may do it
 * under the organization lock. This module checks first only to give a clear
 * answer (and to read who to offer); the database is the boundary.
 *
 * Who marks: the owner of the asunto, or an owner or admin of the firm who
 * reaches it; never a person in training. Who changes the team afterwards: the
 * matter's active owner.
 */

import { checkProjectAccess } from "../../lib/access";
import { listMembers } from "../../lib/orgs";
import { resolveTrainingStage } from "../../lib/training";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember, refuseTrainee, RETAINER_TRAINEE_CODE } from "./matters.access";
import { MATTER_NOT_PRIVATE_CODE } from "./matters.retainer";

export type TeamRole = "matter_owner" | "editor" | "viewer";
export type TeamMember = { user_id: string; role: TeamRole };

const TEAM_ROLES: ReadonlySet<string> = new Set(["matter_owner", "editor", "viewer"]);

export const RETAINER_FORBIDDEN_CODE = "retainer_forbidden";
export { RETAINER_TRAINEE_CODE };
export const MATTER_TEAM_TRAINEE_OWNER_CODE = "matter_team_trainee_owner";
export const MATTER_EXISTS_CODE = "matter_exists";
export const MATTER_TEAM_INVALID_CODE = "matter_team_invalid";
export const MATTER_TEAM_OWNER_MISSING_CODE = "matter_team_owner_missing";
export const MATTER_TEAM_PROJECT_OWNER_MISSING_CODE = "matter_team_project_owner_missing";
export const MATTER_OWNER_REQUIRED_CODE = "matter_owner_required";

const NOT_FOUND = () => failure("not_found", "Not found.", "not_found");

export type FirmMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  org_role: string;
  /** In training: never offered as Responsable (their most is editing). */
  in_training: boolean;
};

export type TeamSetupMember = TeamMember & {
  /** Why the person is on the proposed team (create mode only). */
  reason?: "project_owner" | "you" | "access";
};

export type RetainerTeamSetup = {
  /** `create`: the asunto has no matter yet. `edit`: its team. */
  mode: "create" | "edit";
  matter_id: string | null;
  project_id: string;
  project_owner_id: string | null;
  team: TeamSetupMember[];
  members: FirmMember[];
};

function parseTeam(value: unknown): ServiceResult<TeamMember[]> {
  if (!Array.isArray(value) || value.length === 0 || value.length > 60)
    return failure("validation", "The team is not valid.", MATTER_TEAM_INVALID_CODE);
  const seen = new Set<string>();
  const team: TeamMember[] = [];
  for (const item of value) {
    const row = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
    const userId = row?.user_id;
    const role = row?.role;
    if (
      typeof userId !== "string" ||
      !isUuid(userId) ||
      typeof role !== "string" ||
      !TEAM_ROLES.has(role) ||
      seen.has(userId.toLowerCase())
    )
      return failure("validation", "The team is not valid.", MATTER_TEAM_INVALID_CODE);
    seen.add(userId.toLowerCase());
    team.push({ user_id: userId.toLowerCase(), role: role as TeamRole });
  }
  if (!team.some((member) => member.role === "matter_owner"))
    return failure("validation", "The team needs an owner.", MATTER_TEAM_OWNER_MISSING_CODE);
  return ok(team);
}

/** The refusals the two functions raise, mapped once. */
function sqlFailure(error: { code?: string | null; hint?: string | null }): ServiceResult<never> {
  switch (error.code) {
    case "P0002":
      return NOT_FOUND();
    case "42501":
      if (error.hint === RETAINER_TRAINEE_CODE)
        return failure("forbidden", "People in training cannot mark a retainer.", RETAINER_TRAINEE_CODE);
      if (error.hint === MATTER_OWNER_REQUIRED_CODE)
        return failure("forbidden", "Only the matter owner can change the team.", MATTER_OWNER_REQUIRED_CODE);
      return failure(
        "forbidden",
        "Only the owner of the asunto or a firm owner or admin can mark a retainer.",
        RETAINER_FORBIDDEN_CODE,
      );
    case "55000":
      return error.hint === MATTER_NOT_PRIVATE_CODE
        ? failure("conflict", "Only a private matter has a team.", MATTER_NOT_PRIVATE_CODE)
        : failure("conflict", "The asunto already has a matter.", MATTER_EXISTS_CODE);
    case "22023":
      return failure(
        "validation",
        "The team is not valid.",
        error.hint === MATTER_TEAM_OWNER_MISSING_CODE ||
          error.hint === MATTER_TEAM_TRAINEE_OWNER_CODE ||
          error.hint === MATTER_TEAM_PROJECT_OWNER_MISSING_CODE
          ? error.hint
          : MATTER_TEAM_INVALID_CODE,
      );
    default:
      return internalFailure(error);
  }
}

type Actor = { userId: string; userEmail?: string | null };

/** The people proposed for a new iguala's team: the asunto's owner, the person marking, and whoever already has explicit access. */
async function proposedTeam(
  db: Db,
  input: { projectId: string; orgId: string; ownerId: string | null; actorId: string; members: FirmMember[] },
): Promise<TeamSetupMember[]> {
  const inFirm = new Map(input.members.map((member) => [member.user_id, member]));
  const team = new Map<string, TeamSetupMember>();
  // A person in training is proposed as an editor at most: never Responsable.
  const ownerRole = (userId: string): TeamRole => (inFirm.get(userId)?.in_training ? "editor" : "matter_owner");
  if (input.ownerId && inFirm.has(input.ownerId))
    team.set(input.ownerId, { user_id: input.ownerId, role: ownerRole(input.ownerId), reason: "project_owner" });
  if (!team.has(input.actorId) && inFirm.has(input.actorId))
    team.set(input.actorId, { user_id: input.actorId, role: "editor", reason: "you" });

  const { data: overrides, error: overrideError } = await db
    .from("project_org_access_overrides")
    .select("user_id, role")
    .eq("project_id", input.projectId)
    .eq("org_id", input.orgId);
  if (overrideError) throw new Error("access override read failed", { cause: overrideError });
  for (const row of (overrides ?? []) as { user_id: string; role: string }[]) {
    if (row.role === "deny" || team.has(row.user_id) || !inFirm.has(row.user_id)) continue;
    team.set(row.user_id, { user_id: row.user_id, role: row.role === "viewer" ? "viewer" : "editor", reason: "access" });
  }

  const { data: grants, error: grantError } = await db
    .from("project_access_grants")
    .select("email, role")
    .eq("project_id", input.projectId);
  if (grantError) throw new Error("access grant read failed", { cause: grantError });
  const byEmail = new Map(
    input.members.filter((member) => member.email).map((member) => [member.email!.toLowerCase(), member]),
  );
  for (const row of (grants ?? []) as { email: string; role: string }[]) {
    const member = byEmail.get(String(row.email).toLowerCase());
    if (!member || team.has(member.user_id)) continue;
    team.set(member.user_id, { user_id: member.user_id, role: row.role === "viewer" ? "viewer" : "editor", reason: "access" });
  }
  return [...team.values()];
}

async function firmMembers(db: Db, userId: string, orgId: string): Promise<FirmMember[]> {
  const listed = await listMembers(db, { userId, orgId });
  if (!listed.ok) throw new Error("firm members read failed");
  const { data: stages, error } = await db.from("training_stages").select("trainee_user_id").eq("org_id", orgId);
  if (error) throw new Error("training stages read failed", { cause: error });
  const inTraining = new Set(((stages ?? []) as { trainee_user_id: string }[]).map((row) => row.trainee_user_id));
  return (listed.members as { user_id: string; role: string; email: string | null; display_name: string | null }[]).map(
    (member) => ({
      user_id: member.user_id,
      display_name: member.display_name ?? null,
      email: member.email ?? null,
      org_role: member.role,
      in_training: inTraining.has(member.user_id),
    }),
  );
}

/**
 * What the team step shows. For an asunto without a matter: who may mark it
 * (the owner of the asunto, or an owner or admin of the firm who reaches it,
 * never a person in training) and the people proposed for the team. For one
 * with a matter: its current team, to its active owner only.
 */
export async function readRetainerTeamSetup(
  db: Db,
  input: Actor & { projectId: unknown },
): Promise<ServiceResult<RetainerTeamSetup>> {
  const { projectId } = input;
  if (typeof projectId !== "string" || !isUuid(projectId)) return NOT_FOUND();
  try {
    const access = await checkProjectAccess(projectId, input.userId, input.userEmail, db);
    if (!access.ok || !access.project.org_id) return NOT_FOUND();
    const orgId = access.project.org_id;
    const { data: matter, error } = await db
      .from("matters")
      .select("id")
      .eq("project_id", projectId)
      .maybeSingle();
    if (error) return internalFailure(error);
    const members = await firmMembers(db, input.userId, orgId);
    const ownerId = access.project.user_id ?? null;
    if (matter) {
      const matterId = (matter as { id: string }).id;
      const seat = await authorizeMatterMember(db, { ...input, projectId, matterId });
      if (!seat.ok) return seat;
      if (seat.data.role !== "matter_owner")
        return failure("forbidden", "Only the matter owner can change the team.", MATTER_OWNER_REQUIRED_CODE);
      const trainee = await refuseTrainee(db, input.userId, seat.data);
      if (trainee) return trainee;
      const { data: seats, error: seatError } = await db
        .from("matter_memberships")
        .select("user_id, role")
        .eq("matter_id", matterId)
        .eq("status", "active");
      if (seatError) return internalFailure(seatError);
      const team = ((seats ?? []) as { user_id: string; role: string }[])
        .filter((row) => TEAM_ROLES.has(row.role))
        .map((row) => ({ user_id: row.user_id, role: row.role as TeamRole }));
      return ok({ mode: "edit", matter_id: matterId, project_id: projectId, project_owner_id: ownerId, team, members });
    }
    if (!access.isCreator && access.orgRole !== "owner" && access.orgRole !== "admin")
      return failure("forbidden", "Only the owner of the asunto or a firm owner or admin can mark a retainer.", RETAINER_FORBIDDEN_CODE);
    if ((await resolveTrainingStage(db, input.userId, { orgId, projectId })) !== null)
      return failure("forbidden", "People in training cannot mark a retainer.", RETAINER_TRAINEE_CODE);
    const team = await proposedTeam(db, { projectId, orgId, ownerId, actorId: input.userId, members });
    return ok({ mode: "create", matter_id: null, project_id: projectId, project_owner_id: ownerId, team, members });
  } catch (error) {
    return internalFailure(error);
  }
}

export type CreatedRetainer = { matter_id: string; project_id: string; is_retainer: true };

/** Make the asunto an iguala: its private matter, its team and the retainer mark, in one transaction. */
export async function createRetainerMatter(
  db: Db,
  input: Actor & { projectId: unknown; team: unknown },
): Promise<ServiceResult<CreatedRetainer>> {
  const { projectId } = input;
  if (typeof projectId !== "string" || !isUuid(projectId)) return NOT_FOUND();
  const team = parseTeam(input.team);
  if (!team.ok) return team;
  try {
    const access = await checkProjectAccess(projectId, input.userId, input.userEmail, db);
    if (!access.ok || !access.project.org_id) return NOT_FOUND();
    const { data, error } = await db.rpc("create_retainer_matter", {
      p_actor_id: input.userId,
      p_project_id: projectId,
      p_team: team.data,
    });
    if (error) return sqlFailure(error);
    const row = data as { matter_id?: unknown } | null;
    if (!row || typeof row.matter_id !== "string")
      return internalFailure(new Error("create_retainer_matter answered without a matter"));
    return ok({ matter_id: row.matter_id, project_id: projectId, is_retainer: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Replace the team of a matter: the people added, whose role changed and removed, in one transaction. */
export async function setMatterTeam(
  db: Db,
  input: Actor & { projectId: unknown; matterId: unknown; team: unknown },
): Promise<ServiceResult<{ matter_id: string; team: TeamMember[] }>> {
  const team = parseTeam(input.team);
  if (!team.ok) return team;
  const seat = await authorizeMatterMember(db, input);
  if (!seat.ok) return seat;
  if (seat.data.role !== "matter_owner")
    return failure("forbidden", "Only the matter owner can change the team.", MATTER_OWNER_REQUIRED_CODE);
  try {
    const trainee = await refuseTrainee(db, input.userId, seat.data);
    if (trainee) return trainee;
    const { error } = await db.rpc("set_matter_team", {
      p_actor_id: input.userId,
      p_matter_id: seat.data.matterId,
      p_team: team.data,
    });
    if (error) return sqlFailure(error);
    return ok({ matter_id: seat.data.matterId, team: team.data });
  } catch (error) {
    return internalFailure(error);
  }
}
