/**
 * Inviting a person of the client to their account, and looking at an invitation (docs/client-accounts.md, C7-3).
 * Nothing here signs anyone in: an invitation only says that a lawyer asked for this person's access, and its page
 * shows the state. The token is random, leaves the server only inside the email, and only its SHA-256 is stored.
 */

import { timingSafeEqual } from "node:crypto";
import type { ClientInvitationCheck, ClientInvitationSent } from "@mike/contracts";
import { isClientAccountsEnabled } from "../../lib/clientAccountsSwitch";
import { clientInvitationLink, clientInvitationMailAvailable, sendClientInvitationMail } from "../../lib/clientInvitationMail";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeLibrary } from "./client-library.access";
import {
  CLIENT_ACCOUNT_PERSON_EXPIRED_CODE,
  CLIENT_ACCOUNT_PERSON_REMOVED_CODE,
  CLIENT_ACCOUNTS_OFF_CODE,
  accountOfPerson,
  createClientAccount,
  isClientAccountClosed,
  isClientAccountUsable,
  organizationOfAccount,
  type ClientAccountActor,
} from "./client-library.accounts";
import { endOpenInvitations, invitationBundles, recordInvitationEnd } from "./client-library.invitations.read";
import {
  CLIENT_ACCOUNT_CLOSED_CODE,
  CLIENT_INVITATION_MAIL_FAILED_CODE,
  CLIENT_INVITATION_MAIL_UNAVAILABLE_CODE,
  CLIENT_INVITATION_NO_EMAIL_CODE,
  CLIENT_INVITATION_OPEN_CODE,
  CLIENT_INVITATION_TTL_MS,
  hasEnd,
  hashInvitationToken,
  isInvitationTokenShape,
  newInvitationToken,
  standingOf,
  type InvitationBundle,
  type InvitationRow,
} from "./client-library.invitations.shared";
import { personEvents } from "./client-library.people.read";
import { derivePeople } from "./client-library.people.shared";

const NOT_FOUND = "Not found";

/**
 * Sends (or sends again) the invitation of an authorized person who has an email. For the people who authorize people
 * (owner or editor seat of an open retainer matter; never a person in training), with the firm's switch on, a way to send
 * the email configured, and a person authorized now. Creates the person's account if there is none; revokes the invitation
 * still open (one open invitation per account); writes the new one before the email goes out, and revokes it again if the
 * email is not accepted, so a link nobody received never stays open.
 */
export async function inviteClientPerson(
  db: Db,
  input: { projectId: unknown; personId: unknown; actor: ClientAccountActor; now?: Date },
): Promise<ServiceResult<ClientInvitationSent>> {
  try {
    const { personId } = input;
    const now = input.now ?? new Date();
    if (typeof personId !== "string" || !isUuid(personId)) return failure("not_found", NOT_FOUND);
    const access = await authorizeLibrary(db, { ...input.actor, projectId: input.projectId }, { write: true });
    if (!access.ok) return access;
    if (!(await isClientAccountsEnabled(db, access.data.organizationId)))
      return failure("conflict", "Client accounts are off for this firm.", CLIENT_ACCOUNTS_OFF_CODE);
    if (!clientInvitationMailAvailable())
      return failure("conflict", "The invitation email cannot be sent from this server.", CLIENT_INVITATION_MAIL_UNAVAILABLE_CODE);

    const events = await personEvents(db, access.data.matterId);
    if (!events.some((event) => event.person_id === personId && event.action === "added")) return failure("not_found", NOT_FOUND);
    const person = derivePeople(events, now).find((candidate) => candidate.personId === personId);
    if (!person) return failure("conflict", "The person was removed; add them again.", CLIENT_ACCOUNT_PERSON_REMOVED_CODE);
    if (!person.active) return failure("conflict", "The person's authorization is over; reconfirm them first.", CLIENT_ACCOUNT_PERSON_EXPIRED_CODE);
    if (!person.email) return failure("conflict", "The person has no email.", CLIENT_INVITATION_NO_EMAIL_CODE);

    let account = await accountOfPerson(db, access.data.matterId, personId);
    if (account && (await isClientAccountClosed(db, account.id)))
      return failure("conflict", "The person's account is closed; add them again.", CLIENT_ACCOUNT_CLOSED_CODE);
    if (!account) {
      const created = await createClientAccount(db, { projectId: input.projectId, personId, email: person.email, actor: input.actor });
      if (!created.ok) return created;
      account = { id: created.data.account_id, matter_id: created.data.matter_id, person_id: personId, email: created.data.email, created_at: created.data.created_at };
    }
    const firm = await organizationOfAccount(db, account.id);
    if (!firm) return internalFailure(new Error("Client invitation firm was not found"));

    // One open invitation per account: the previous one is revoked (or recorded as expired when it had run out) first.
    await endOpenInvitations(db, account.id, { reason: "replaced", actorUserId: input.actor.userId }, now);

    const token = newInvitationToken();
    const expiresAt = new Date(now.getTime() + CLIENT_INVITATION_TTL_MS);
    const { data, error } = await db
      .from("client_account_invitations")
      .insert({
        account_id: account.id,
        matter_id: account.matter_id,
        token_hash: hashInvitationToken(token),
        expires_at: expiresAt.toISOString(),
        created_by: input.actor.userId,
        created_at: now.toISOString(),
      })
      .select("id, account_id, token_hash, expires_at, created_by, created_at")
      .single();
    if (error) {
      if ((error as { code?: string }).code === "23505")
        return failure("conflict", "Another invitation was sent at the same moment.", CLIENT_INVITATION_OPEN_CODE);
      return internalFailure(error);
    }
    const invitation = data as InvitationRow;

    const sent = await sendClientInvitationMail({ to: account.email, firmName: firm.firmName, link: clientInvitationLink(token), expiresAt });
    if (!sent) {
      await recordInvitationEnd(db, { invitation, events: [] }, { action: "revoked", reason: "send_failed", actorUserId: input.actor.userId });
      return failure("conflict", "The invitation email was not sent.", CLIENT_INVITATION_MAIL_FAILED_CODE);
    }
    return ok({ person_id: personId, status: "sent", sent_at: invitation.created_at, expires_at: invitation.expires_at });
  } catch (error) {
    return internalFailure(error);
  }
}

/** The invitation a token names, or null. The stored hash is compared in constant time as well as looked up. THROWS on a failed read. */
export async function findInvitation(db: Db, token: unknown): Promise<InvitationBundle | null> {
  if (!isInvitationTokenShape(token)) return null;
  const hash = hashInvitationToken(token);
  const { data, error } = await db
    .from("client_account_invitations")
    .select("id, account_id, token_hash, expires_at, created_by, created_at")
    .eq("token_hash", hash)
    .maybeSingle();
  if (error) throw new Error("Client invitation read failed", { cause: error });
  const row = data as InvitationRow | null;
  if (!row || typeof row.token_hash !== "string") return null;
  const stored = Buffer.from(row.token_hash, "utf8");
  const given = Buffer.from(hash, "utf8");
  if (stored.length !== given.length || !timingSafeEqual(stored, given)) return null;
  const bundle = (await invitationBundles(db, [row.account_id])).get(row.account_id)?.find((candidate) => candidate.invitation.id === row.id);
  return bundle ?? { invitation: row, events: [] };
}

/**
 * The firm an invitation belongs to, for the guard of the client routes (middleware/clientAccounts.ts reads it from
 * `res.locals.clientOrgId`). Null for a token that names nothing. THROWS on a failed read, so the caller leaves the firm
 * unset and the guard answers as for a route that does not exist.
 */
export async function findClientInvitationFirm(db: Db, token: unknown): Promise<string | null> {
  const found = await findInvitation(db, token);
  if (!found) return null;
  return (await organizationOfAccount(db, found.invitation.account_id))?.organizationId ?? null;
}

/**
 * What a person who opens the link may know: `valid`, `expired`, `used` or `closed` (the person was removed, the
 * authorization ran out, the matter is archived, the account was closed, or the invitation was withdrawn), and the firm's
 * name. Reading never uses the invitation up and signs nobody in. A token that names nothing, and a firm with the switch
 * off, answer null: as a route that does not exist. An invitation found past its expiry gets its «expired» record (once).
 */
export async function getClientInvitationCheck(db: Db, token: unknown, now: Date = new Date()): Promise<ClientInvitationCheck | null> {
  const found = await findInvitation(db, token);
  if (!found) return null;
  const firm = await organizationOfAccount(db, found.invitation.account_id);
  if (!firm) return null;
  const usable = await isClientAccountUsable(db, found.invitation.account_id, now);
  if (!usable.usable) return usable.reason === "switch_off" ? null : { state: "closed", firm_name: firm.firmName };
  const standing = standingOf(found, now);
  if (standing === "used") return { state: "used", firm_name: firm.firmName };
  if (standing === "revoked") return { state: "closed", firm_name: firm.firmName };
  if (standing === "expired") {
    if (!hasEnd(found)) await recordInvitationEnd(db, found, { action: "expired" });
    return { state: "expired", firm_name: firm.firmName };
  }
  return { state: "valid", firm_name: firm.firmName };
}
