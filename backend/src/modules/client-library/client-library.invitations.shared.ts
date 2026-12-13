/**
 * Vocabulary of the invitation of a client's person to their account (docs/client-accounts.md, C7-3). Pure.
 * The token is random (256 bits) and only its SHA-256 is stored; whether an invitation is open is worked out
 * when read, from its row and its insert-only events, never stored.
 */

import { createHash, randomBytes } from "node:crypto";

/** The person has no email to send the invitation to (409). */
export const CLIENT_INVITATION_NO_EMAIL_CODE = "client_person_no_email";
/** The person's account was closed; they are added again (409). */
export const CLIENT_ACCOUNT_CLOSED_CODE = "client_account_closed";
/** No way to send the email is configured (409; a 5xx body is rewritten to a plain error, and this one is a state the lawyer is told about): nothing is created. */
export const CLIENT_INVITATION_MAIL_UNAVAILABLE_CODE = "client_invitation_mail_unavailable";
/** The email was not accepted (409): the invitation is revoked, the lawyer tries again. */
export const CLIENT_INVITATION_MAIL_FAILED_CODE = "client_invitation_mail_failed";
/** Another invitation of the account was sent at the same moment (409). */
export const CLIENT_INVITATION_OPEN_CODE = "client_invitation_open";

/** An invitation lasts this long from when it is sent (docs/client-accounts.md). */
export const CLIENT_INVITATION_TTL_HOURS = 72;
export const CLIENT_INVITATION_TTL_MS = CLIENT_INVITATION_TTL_HOURS * 60 * 60 * 1000;

export type InvitationRow = {
  id: string;
  account_id: string;
  token_hash: string;
  expires_at: string;
  created_by: string;
  created_at: string;
};
export type InvitationEndAction = "revoked" | "expired" | "used";
export type InvitationEventRow = {
  id: string;
  seq: number;
  invitation_id: string;
  account_id: string;
  action: "invited" | InvitationEndAction;
  reason: "replaced" | "person_removed" | "account_closed" | "send_failed" | null;
  actor_user_id: string | null;
  created_at: string;
};
export type InvitationRevokeReason = NonNullable<InvitationEventRow["reason"]>;
export type InvitationBundle = { invitation: InvitationRow; events: InvitationEventRow[] };

/** `open`: no end event and not past its expiry. */
export type InvitationStanding = "open" | InvitationEndAction;

/** How an invitation stands at `now`: its end event decides; otherwise its expiry instant (at `expires_at` itself it is over). */
export function standingOf(bundle: InvitationBundle, now: Date): InvitationStanding {
  const end = bundle.events.find((event) => event.action === "revoked" || event.action === "expired" || event.action === "used");
  if (end) return end.action as InvitationEndAction;
  return now.getTime() < new Date(bundle.invitation.expires_at).getTime() ? "open" : "expired";
}

/** Whether an end event is still to be written for an invitation that is not open (read time: expiry found). */
export function hasEnd(bundle: InvitationBundle): boolean {
  return bundle.events.some((event) => event.action !== "invited");
}

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function newInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}
export function isInvitationTokenShape(value: unknown): value is string {
  return typeof value === "string" && TOKEN_SHAPE.test(value);
}
/** What is stored of a token: its SHA-256, hex. */
export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
