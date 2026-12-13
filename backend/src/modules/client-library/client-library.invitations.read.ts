/**
 * Reading and ending the invitations of a matter's client accounts (docs/client-accounts.md, C7-3). The stored
 * record is the invitation row (only the hash of its token) and its insert-only events; how an invitation stands is
 * worked out when read. Depends on nothing else of the module, so the list of people can show it.
 */

import type { ClientInvitationStatus, ClientInvitationView } from "@mike/contracts";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import type { Db } from "../../lib/supabase";
import {
  hasEnd,
  standingOf,
  type InvitationBundle,
  type InvitationEndAction,
  type InvitationEventRow,
  type InvitationRevokeReason,
  type InvitationRow,
} from "./client-library.invitations.shared";

const INVITATION_COLUMNS = "id, account_id, token_hash, expires_at, created_by, created_at";
const EVENT_COLUMNS = "id, seq, invitation_id, account_id, action, reason, actor_user_id, created_at";

/** The invitations of the accounts with their events, newest first per account. THROWS on a failed read. */
export async function invitationBundles(db: Db, accountIds: readonly string[]): Promise<Map<string, InvitationBundle[]>> {
  const invitations = await selectInBatches<InvitationRow>("client account invitations", accountIds, (batch) =>
    selectAllByKey<InvitationRow>("client account invitations", () =>
      db.from("client_account_invitations").select(INVITATION_COLUMNS).in("account_id", batch),
    ),
  );
  const events = await selectInBatches<InvitationEventRow>(
    "client account invitation events",
    invitations.map((invitation) => invitation.id),
    (batch) =>
      selectAllByKey<InvitationEventRow>("client account invitation events", () =>
        db.from("client_account_invitation_events").select(EVENT_COLUMNS).in("invitation_id", batch),
      ),
  );
  const byInvitation = new Map<string, InvitationEventRow[]>();
  for (const event of events) byInvitation.set(event.invitation_id, [...(byInvitation.get(event.invitation_id) ?? []), event]);
  const byAccount = new Map<string, InvitationBundle[]>();
  for (const invitation of invitations)
    byAccount.set(invitation.account_id, [
      ...(byAccount.get(invitation.account_id) ?? []),
      { invitation, events: (byInvitation.get(invitation.id) ?? []).sort((a, b) => Number(a.seq) - Number(b.seq)) },
    ]);
  for (const list of byAccount.values())
    list.sort((a, b) => b.invitation.created_at.localeCompare(a.invitation.created_at) || b.invitation.id.localeCompare(a.invitation.id));
  return byAccount;
}

/** Ends an invitation: one insert-only event, written before anything answers success. A concurrent end that won is not an error. */
export async function recordInvitationEnd(
  db: Db,
  bundle: InvitationBundle,
  end: { action: "revoked"; reason: InvitationRevokeReason; actorUserId: string | null } | { action: Exclude<InvitationEndAction, "revoked"> },
): Promise<void> {
  const row =
    end.action === "revoked"
      ? { action: "revoked", reason: end.reason, actor_user_id: end.actorUserId }
      : { action: end.action, reason: null, actor_user_id: null };
  const { error } = await db
    .from("client_account_invitation_events")
    .insert({ invitation_id: bundle.invitation.id, account_id: bundle.invitation.account_id, ...row });
  if (error && (error as { code?: string }).code !== "23505") throw new Error("Client invitation event write failed", { cause: error });
}

/** Ends every invitation of the account that is still open (revoked, with the reason) or found past its expiry (expired). */
export async function endOpenInvitations(
  db: Db,
  accountId: string,
  why: { reason: InvitationRevokeReason; actorUserId: string | null },
  now: Date,
): Promise<number> {
  let revoked = 0;
  for (const bundle of (await invitationBundles(db, [accountId])).get(accountId) ?? []) {
    if (hasEnd(bundle)) continue;
    if (standingOf(bundle, now) === "open") {
      await recordInvitationEnd(db, bundle, { action: "revoked", ...why });
      revoked += 1;
    } else await recordInvitationEnd(db, bundle, { action: "expired" });
  }
  return revoked;
}

/**
 * What the list of people shows of each person's invitation: the newest one of their account. `closed`: the account was
 * closed. `none`: no account, or the newest invitation was revoked (a new one is sent). Derived at `now`; nothing is written.
 */
export async function viewInvitations(
  db: Db,
  matterId: string,
  personIds: readonly string[],
  now: Date,
): Promise<Map<string, ClientInvitationView>> {
  const none: ClientInvitationView = { status: "none", sent_at: null, expires_at: null };
  const out = new Map<string, ClientInvitationView>(personIds.map((id) => [id, none]));
  if (personIds.length === 0) return out;
  const accounts = await selectAllByKey<{ id: string; person_id: string }>("client accounts", () =>
    db.from("client_accounts").select("id, person_id").eq("matter_id", matterId),
  );
  const mine = accounts.filter((account) => out.has(account.person_id));
  if (mine.length === 0) return out;
  const closed = new Set(
    (
      await selectInBatches<{ account_id: string }>("client account events", mine.map((account) => account.id), (batch) =>
        selectAllByKey<{ account_id: string; id: string }>("client account events", () =>
          db.from("client_account_events").select("id, account_id").in("account_id", batch).eq("action", "closed"),
        ),
      )
    ).map((row) => row.account_id),
  );
  const bundles = await invitationBundles(db, mine.map((account) => account.id));
  for (const account of mine) {
    if (closed.has(account.id)) {
      out.set(account.person_id, { status: "closed", sent_at: null, expires_at: null });
      continue;
    }
    const newest = bundles.get(account.id)?.[0];
    if (!newest) continue;
    const standing = standingOf(newest, now);
    const status: ClientInvitationStatus = standing === "open" ? "sent" : standing === "revoked" ? "none" : standing;
    if (status === "none") continue;
    out.set(account.person_id, { status, sent_at: newest.invitation.created_at, expires_at: newest.invitation.expires_at });
  }
  return out;
}
