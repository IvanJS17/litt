import type { Db } from "../../lib/supabase";
import { getOrgRole, isOrgAdmin } from "../../lib/access";
import { isPersonalOrg } from "../../lib/personalOrgs";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isUuid } from "../../lib/uuid";
import { NOT_AUTHORIZED_CODE, ORG_ADMIN_REQUIRED_CODE } from "./emailIntake.shared";

export type Actor = { userId: string; userEmail?: string | null; orgId: unknown };

const NOT_FOUND = "Not found";

/**
 * The caller as an owner or admin of a team organization. A stranger and a
 * personal organization read as "not found"; a member (a pupil included) is
 * refused with 403: only owners and administrators connect or read the mailbox.
 */
export async function orgManager(db: Db, actor: Actor): Promise<ServiceResult<{ orgId: string }>> {
  if (typeof actor.orgId !== "string" || !isUuid(actor.orgId)) return failure("not_found", NOT_FOUND);
  try {
    if (await isPersonalOrg(db, actor.orgId)) return failure("not_found", NOT_FOUND);
    const role = await getOrgRole(actor.userId, actor.orgId, db);
    if (!role) return failure("not_found", NOT_FOUND);
    if (!isOrgAdmin(role))
      return failure("forbidden", "Only an owner or admin manages the requests mailbox.", ORG_ADMIN_REQUIRED_CODE);
    return ok({ orgId: actor.orgId });
  } catch (error) {
    return internalFailure(error);
  }
}

/** A pupil in training: never authorized to connect a personal mailbox. */
export async function isPupil(db: Db, orgId: string, userId: string): Promise<boolean> {
  const { data, error } = await db.from("training_pupils").select("trainee_user_id").eq("org_id", orgId).eq("trainee_user_id", userId).limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Whether this person is a member of the firm, is authorized, and is not a pupil. */
export async function stillAuthorized(db: Db, orgId: string, userId: string): Promise<boolean> {
  const { data: member, error } = await db.from("org_members").select("user_id").eq("org_id", orgId).eq("user_id", userId).limit(1);
  if (error) throw error;
  if ((member ?? []).length === 0) return false;
  const { data: granted, error: grantedError } = await db
    .from("email_intake_authorizations")
    .select("user_id")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .limit(1);
  if (grantedError) throw grantedError;
  return (granted ?? []).length > 0 && !(await isPupil(db, orgId, userId));
}

/**
 * The caller as a member the owner or an admin authorized to connect a personal
 * mailbox. A stranger and a personal organization read as "not found"; a member
 * who is not authorized (or is a pupil) is refused with 403.
 */
export async function personalScope(db: Db, actor: Actor): Promise<ServiceResult<{ orgId: string; userId: string }>> {
  if (typeof actor.orgId !== "string" || !isUuid(actor.orgId)) return failure("not_found", NOT_FOUND);
  try {
    if (await isPersonalOrg(db, actor.orgId)) return failure("not_found", NOT_FOUND);
    const role = await getOrgRole(actor.userId, actor.orgId, db);
    if (!role) return failure("not_found", NOT_FOUND);
    if (!(await stillAuthorized(db, actor.orgId, actor.userId)))
      return failure("forbidden", "A firm owner or admin has not allowed you a personal mailbox.", NOT_AUTHORIZED_CODE);
    return ok({ orgId: actor.orgId, userId: actor.userId });
  } catch (error) {
    return internalFailure(error);
  }
}
