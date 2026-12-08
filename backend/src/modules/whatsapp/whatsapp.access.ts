import { getOrgRole, isOrgAdmin } from "../../lib/access";
import { isPersonalOrg } from "../../lib/personalOrgs";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { ORG_ADMIN_REQUIRED_CODE } from "./whatsapp.shared";

export type Actor = { userId: string; userEmail?: string | null; orgId: unknown };

const NOT_FOUND = "Not found";

/**
 * The caller as an owner or admin of a team organization. A stranger and a
 * personal organization read as "not found"; a member (a pupil included) is
 * refused with 403: only owners and administrators link the number or assign
 * a group.
 */
export async function orgManager(db: Db, actor: Actor): Promise<ServiceResult<{ orgId: string }>> {
  if (typeof actor.orgId !== "string" || !isUuid(actor.orgId)) return failure("not_found", NOT_FOUND);
  try {
    if (await isPersonalOrg(db, actor.orgId)) return failure("not_found", NOT_FOUND);
    const role = await getOrgRole(actor.userId, actor.orgId, db);
    if (!role) return failure("not_found", NOT_FOUND);
    if (!isOrgAdmin(role))
      return failure("forbidden", "Only an owner or admin manages the WhatsApp link.", ORG_ADMIN_REQUIRED_CODE);
    return ok({ orgId: actor.orgId });
  } catch (error) {
    return internalFailure(error);
  }
}
