/**
 * What the client's portal needs to act (docs/client-accounts.md, C7-5): the account, its matter and the member of the firm it acts
 * for. The portal is a door of the assistant's own core, so it acts like the WhatsApp door does: for the person who set the door up,
 * here the lawyer who CREATED the client's account. That person's access gates every piece, and the work is charged to their firm.
 */

import type { Db } from "../../lib/supabase";
import { accountCreator, isClientAccountUsable } from "./client-library.accounts";

export const CLIENT_MESSAGE_ID_INVALID_CODE = "client_message_id_invalid";
export const CLIENT_QUESTIONS_BAD_PAGE_CODE = "client_questions_bad_page";
/** A page of the person's own history. */
export const PORTAL_HISTORY_PAGE_SIZE = 20;

export type PortalContext = {
  accountId: string;
  matterId: string;
  projectId: string;
  organizationId: string;
  /** The member the portal acts for: who created the account. */
  actorUserId: string;
};

/** The account's context when it is usable now (asked of the database every time), else null. THROWS on a failed read. */
export async function loadPortalContext(db: Db, accountId: string, now: Date): Promise<PortalContext | null> {
  const usable = await isClientAccountUsable(db, accountId, now);
  if (!usable.usable) return null;
  const actorUserId = await accountCreator(db, accountId);
  if (!actorUserId) return null;
  return { accountId, matterId: usable.matterId, projectId: usable.projectId, organizationId: usable.organizationId, actorUserId };
}
