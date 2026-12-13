/**
 * The identity of a client's account (docs/client-accounts.md, Donna layer 7, slice C7-2). One account per
 * person of the client a lawyer authorized to ask the assistant (client-library.people.*), in the SAME matter,
 * with the person's email (normalized, kept for the invitation of a later slice). It is not a firm user: it has
 * no sign-in, no password, no session, no organization or matter membership, and no route reaches it yet.
 *
 * Whether an account is usable is worked out when read, never stored (`isClientAccountUsable`): it is not when
 * the account was closed, the person was removed or their 12-month authorization is over, the firm's switch
 * «Cuentas de cliente» is off, or the matter is archived. Nothing is cached, so removing the person closes the
 * account at the very next read. Creating and closing are insert-only records (client_accounts,
 * client_account_events) written before anything answers success, by the people who may authorize people
 * (client-library.access.ts): the owner or editor seat of the matter, never a person in training.
 */

import { isClientAccountsEnabled } from "../../lib/clientAccountsSwitch";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeLibrary } from "./client-library.access";
import { personEvents } from "./client-library.people.read";
import { derivePeople } from "./client-library.people.shared";

/** The firm has «Cuentas de cliente» off (409). */
export const CLIENT_ACCOUNTS_OFF_CODE = "client_accounts_off";
/** The person was removed from the matter's list; they are added again first (409). */
export const CLIENT_ACCOUNT_PERSON_REMOVED_CODE = "client_account_person_removed";
/** The person's 12-month authorization is over; it is reconfirmed first (409). */
export const CLIENT_ACCOUNT_PERSON_EXPIRED_CODE = "client_account_person_expired";
/** The person already has an account, open or closed (409). */
export const CLIENT_ACCOUNT_EXISTS_CODE = "client_account_exists";
/** The email is not one an invitation could be sent to (400). */
export const CLIENT_ACCOUNT_EMAIL_INVALID_CODE = "client_account_email_invalid";

export const CLIENT_ACCOUNT_EMAIL_MAX_CHARS = 254;

const NOT_FOUND = "Not found";

/** Why an account is not usable now. */
export type ClientAccountUnusableReason =
  | "not_found"
  | "closed"
  | "person_removed"
  | "person_expired"
  | "switch_off"
  | "matter_archived"
  | "matter_not_retainer";

export type ClientAccountUsable =
  | { usable: true; accountId: string; matterId: string; projectId: string; organizationId: string; personId: string }
  | { usable: false; reason: ClientAccountUnusableReason };

export type ClientAccountActor = { userId: string; userEmail?: string | null };

export type ClientAccount = {
  account_id: string;
  matter_id: string;
  person_id: string;
  email: string;
  created_at: string;
};

export type ClientAccountClosed = { account_id: string; closed: true; changed: boolean };

/** The email as stored: Unicode-normalized, trimmed, lower case. Null when it is not a plausible address of one person. */
export function normalizeClientEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.normalize("NFKC").trim().toLowerCase();
  if (email.length < 3 || email.length > CLIENT_ACCOUNT_EMAIL_MAX_CHARS) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069\s]/.test(email)) return null;
  // One «@», something before it, and a dot inside the domain with something on each side (what the table's check asks).
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@")) return null;
  return email.slice(at + 2, -1).includes(".") ? email : null;
}

type AccountRow = { id: string; matter_id: string; person_id: string; email: string; created_at: string };

async function readAccount(db: Db, accountId: string): Promise<AccountRow | null> {
  const { data, error } = await db
    .from("client_accounts")
    .select("id, matter_id, person_id, email, created_at")
    .eq("id", accountId)
    .maybeSingle();
  if (error) throw new Error("Client account read failed", { cause: error });
  return (data as AccountRow | null) ?? null;
}

async function isClosed(db: Db, accountId: string): Promise<boolean> {
  const { data, error } = await db
    .from("client_account_events")
    .select("id")
    .eq("account_id", accountId)
    .eq("action", "closed")
    .limit(1);
  if (error) throw new Error("Client account events read failed", { cause: error });
  return ((data as unknown[] | null) ?? []).length > 0;
}

/**
 * Whether the account may be used at `now`. Asks the database on every call (nothing cached) and THROWS on a
 * failed read, so a caller that treats an exception as «not usable» fails closed. It checks nothing about who
 * asks: it is for the server's own use, never reachable from a request.
 */
export async function isClientAccountUsable(db: Db, accountId: string, now: Date = new Date()): Promise<ClientAccountUsable> {
  const no = (reason: ClientAccountUnusableReason): ClientAccountUsable => ({ usable: false, reason });
  if (typeof accountId !== "string" || !isUuid(accountId)) return no("not_found");
  const account = await readAccount(db, accountId);
  if (!account) return no("not_found");
  if (await isClosed(db, accountId)) return no("closed");

  const { data: matter, error } = await db
    .from("matters")
    .select("id, project_id, workspace_id, status, is_retainer, visibility")
    .eq("id", account.matter_id)
    .maybeSingle();
  if (error) throw new Error("Client account matter read failed", { cause: error });
  const row = matter as { id?: string; project_id?: string; workspace_id?: string; status?: string; is_retainer?: boolean; visibility?: string } | null;
  if (!row?.id || !row.project_id || !row.workspace_id) return no("not_found");
  if (row.is_retainer !== true || row.visibility !== "private") return no("matter_not_retainer");
  if (row.status === "archived") return no("matter_archived");

  const { data: workspace, error: workspaceError } = await db
    .from("workspaces")
    .select("organization_id")
    .eq("id", row.workspace_id)
    .maybeSingle();
  if (workspaceError) throw new Error("Client account workspace read failed", { cause: workspaceError });
  const organizationId = (workspace as { organization_id?: string } | null)?.organization_id;
  if (!organizationId) return no("not_found");
  if (!(await isClientAccountsEnabled(db, organizationId))) return no("switch_off");

  const person = derivePeople(await personEvents(db, account.matter_id), now).find((candidate) => candidate.personId === account.person_id);
  if (!person) return no("person_removed");
  if (!person.active) return no("person_expired");
  return { usable: true, accountId, matterId: account.matter_id, projectId: row.project_id, organizationId, personId: account.person_id };
}

/**
 * Creates the account of an authorized person of the matter bound to `projectId`. For the people who may
 * authorize people (owner or editor seat of a retainer matter that is not archived; never a person in training),
 * with the firm's switch on and a person who is authorized now. One account per person, ever: a closed one
 * is not reopened (the person is added again).
 */
export async function createClientAccount(
  db: Db,
  input: { projectId: unknown; personId: unknown; email: unknown; actor: ClientAccountActor },
): Promise<ServiceResult<ClientAccount>> {
  try {
    const { personId } = input;
    if (typeof personId !== "string" || !isUuid(personId)) return failure("not_found", NOT_FOUND);
    const access = await authorizeLibrary(db, { ...input.actor, projectId: input.projectId }, { write: true });
    if (!access.ok) return access;
    const email = normalizeClientEmail(input.email);
    if (!email) return failure("validation", "email is not a valid address.", CLIENT_ACCOUNT_EMAIL_INVALID_CODE);
    if (!(await isClientAccountsEnabled(db, access.data.organizationId)))
      return failure("conflict", "Client accounts are off for this firm.", CLIENT_ACCOUNTS_OFF_CODE);

    const events = await personEvents(db, access.data.matterId);
    if (!events.some((event) => event.person_id === personId && event.action === "added")) return failure("not_found", NOT_FOUND);
    const person = derivePeople(events, new Date()).find((candidate) => candidate.personId === personId);
    if (!person) return failure("conflict", "The person was removed; add them again.", CLIENT_ACCOUNT_PERSON_REMOVED_CODE);
    if (!person.active) return failure("conflict", "The person's authorization is over; reconfirm them first.", CLIENT_ACCOUNT_PERSON_EXPIRED_CODE);

    const { data: existing, error: existingError } = await db.from("client_accounts").select("id").eq("person_id", personId).limit(1);
    if (existingError) return internalFailure(existingError);
    if (((existing as unknown[] | null) ?? []).length > 0)
      return failure("conflict", "The person already has an account.", CLIENT_ACCOUNT_EXISTS_CODE);

    const { data, error } = await db
      .from("client_accounts")
      .insert({ matter_id: access.data.matterId, person_id: personId, email, created_by: input.actor.userId })
      .select("id, matter_id, person_id, email, created_at")
      .single();
    if (error) {
      if ((error as { code?: string }).code === "23505")
        return failure("conflict", "The person already has an account.", CLIENT_ACCOUNT_EXISTS_CODE);
      return internalFailure(error);
    }
    const row = data as AccountRow;
    return ok({ account_id: row.id, matter_id: row.matter_id, person_id: row.person_id, email: row.email, created_at: row.created_at });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Closes an account for good, for the same people who create it. Closing one already closed changes nothing. */
export async function closeClientAccount(
  db: Db,
  input: { projectId: unknown; accountId: unknown; actor: ClientAccountActor },
): Promise<ServiceResult<ClientAccountClosed>> {
  try {
    const { accountId } = input;
    if (typeof accountId !== "string" || !isUuid(accountId)) return failure("not_found", NOT_FOUND);
    const access = await authorizeLibrary(db, { ...input.actor, projectId: input.projectId }, { write: true });
    if (!access.ok) return access;
    const account = await readAccount(db, accountId);
    // An account of another matter is not found here: a matter's people never reach another matter's accounts.
    if (!account || account.matter_id !== access.data.matterId) return failure("not_found", NOT_FOUND);
    if (await isClosed(db, accountId)) return ok({ account_id: accountId, closed: true, changed: false });
    const { error } = await db
      .from("client_account_events")
      .insert({ account_id: accountId, matter_id: account.matter_id, action: "closed", reason: "lawyer", actor_user_id: input.actor.userId });
    if (error) {
      // A concurrent close wrote the one «closed» row first.
      if ((error as { code?: string }).code === "23505") return ok({ account_id: accountId, closed: true, changed: false });
      return internalFailure(error);
    }
    return ok({ account_id: accountId, closed: true, changed: true });
  } catch (error) {
    return internalFailure(error);
  }
}
