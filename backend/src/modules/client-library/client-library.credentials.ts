/**
 * Setting up a client's access from an invitation (docs/client-accounts.md, C7-4): the second factor's secret the page shows,
 * and the completion that sets the password, activates the second factor, records the acceptance of the CLIENT terms, uses
 * the invitation up and starts a session. A client account is NOT a firm user: nothing here touches the identity service.
 * Nothing here logs or returns a password, a secret (but the one shown to the holder of the invitation), a code or a token.
 */

import type { ClientTotpSetup } from "@mike/contracts";
import { checkClientPassword, hashClientPassword, newTotpSecret, totpUri, verifyTotp } from "../../lib/clientCredentials";
import { CLIENT_TERMS_PENDING_CODE, clientTermsArePending, currentClientTermsVersion } from "../../lib/clientTerms";
import { qrSvgDataUri } from "../../lib/qrSvg";
import { decryptString, encryptString } from "../../lib/mcp/client";
import { failure, internalFailure, ok, type ServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { accountById, isClientAccountUsable, organizationOfAccount } from "./client-library.accounts";
import { findInvitation } from "./client-library.invitations";
import { standingOf, type InvitationBundle } from "./client-library.invitations.shared";
import { startClientSession, type StartedClientSession } from "./client-library.sessions";

const NOT_FOUND = "Not found";
/** The invitation is not open (used, expired, withdrawn, or its account is closed): 409. */
export const CLIENT_INVITATION_NOT_OPEN_CODE = "client_invitation_not_open";
/** The password is refused by the policy (400); `params.reason` says which rule. */
export const CLIENT_PASSWORD_INVALID_CODE = "client_password_invalid";
/** The code of the second factor is not the one the secret gives now (400). */
export const CLIENT_TOTP_CODE_INVALID_CODE = "client_totp_code_invalid";
/** The second factor was not started for this invitation (409): ask for the QR code first. */
export const CLIENT_TOTP_NOT_STARTED_CODE = "client_totp_not_started";
/** The version of the client terms the person accepted is not the current one (400). */
export const CLIENT_TERMS_VERSION_MISMATCH_CODE = "client_terms_version_mismatch";

type OpenInvitation = { bundle: InvitationBundle; accountId: string; firmName: string; email: string };

/** The invitation a token names when it is open now, with a usable account; otherwise the failure to answer. THROWS on a failed read. */
async function openInvitation(db: Db, token: unknown, now: Date): Promise<ServiceResult<OpenInvitation>> {
  const found = await findInvitation(db, token);
  if (!found) return failure("not_found", NOT_FOUND);
  const accountId = found.invitation.account_id;
  const usable = await isClientAccountUsable(db, accountId, now);
  // A firm with the switch off answers as a route that does not exist.
  if (!usable.usable && usable.reason === "switch_off") return failure("not_found", NOT_FOUND);
  if (!usable.usable || standingOf(found, now) !== "open")
    return failure("conflict", "This invitation can no longer be used.", CLIENT_INVITATION_NOT_OPEN_CODE);
  const firm = await organizationOfAccount(db, accountId);
  const account = await accountById(db, accountId);
  if (!firm || !account) return failure("not_found", NOT_FOUND);
  return ok({ bundle: found, accountId, firmName: firm.firmName, email: account.email });
}

type SetupRow = { secret_encrypted: string; secret_iv: string; secret_tag: string };

async function readSetup(db: Db, invitationId: string): Promise<SetupRow | null> {
  const { data, error } = await db
    .from("client_account_totp_setups")
    .select("secret_encrypted, secret_iv, secret_tag")
    .eq("invitation_id", invitationId)
    .maybeSingle();
  if (error) throw new Error("Client totp setup read failed", { cause: error });
  return (data as SetupRow | null) ?? null;
}

/**
 * The second factor's secret for an open invitation: made on the first ask, the same on every later ask (a reload shows the
 * same QR code), kept encrypted and bound to the invitation. It is not active until the invitation is completed. While the
 * client terms are pending nothing can be set up (409).
 */
export async function beginClientTotpSetup(db: Db, token: unknown, now: Date = new Date()): Promise<ServiceResult<ClientTotpSetup>> {
  try {
    const open = await openInvitation(db, token, now);
    if (!open.ok) return open;
    if (clientTermsArePending()) return failure("conflict", "The client terms are not available yet.", CLIENT_TERMS_PENDING_CODE);
    const invitationId = open.data.bundle.invitation.id;
    let row = await readSetup(db, invitationId);
    if (!row) {
      const sealed = encryptString(newTotpSecret());
      const { error } = await db.from("client_account_totp_setups").insert({
        invitation_id: invitationId,
        account_id: open.data.accountId,
        secret_encrypted: sealed.encrypted,
        secret_iv: sealed.iv,
        secret_tag: sealed.tag,
      });
      // Two asks at the same moment: the one that lost reads the winner's secret.
      if (error && (error as { code?: string }).code !== "23505") return internalFailure(error);
      row = await readSetup(db, invitationId);
    }
    const secret = row ? decryptString(row.secret_encrypted, row.secret_iv, row.secret_tag) : null;
    if (!secret) return internalFailure(new Error("Client totp secret could not be read"));
    const uri = totpUri(secret, open.data.firmName);
    return ok({ secret, otpauth_uri: uri, qr_code: qrSvgDataUri(uri), terms_version: currentClientTermsVersion(), firm_name: open.data.firmName });
  } catch (error) {
    return internalFailure(error);
  }
}

export type CompletedClientInvitation = { session: StartedClientSession; accountId: string; organizationId: string };
/** Not a `ServiceResult`: the session token is read from `session`, a field only the success has. */
export type CompleteClientInvitationResult = ({ ok: true } & CompletedClientInvitation) | ServiceFailure;

/**
 * Completes an invitation: password (policy), the code of the second factor (checked against the secret of this invitation),
 * and the CURRENT client terms version. The credentials row uses the invitation up in the same database statement (single use;
 * a second completion, a revoked or an expired invitation fails there), replaces the credentials the account had and ends its
 * other sessions. Then the acceptance of the terms is recorded and a session starts.
 */
export async function completeClientInvitation(
  db: Db,
  input: { token: unknown; password: unknown; totpCode: unknown; acceptedTermsVersion: unknown; now?: Date },
): Promise<CompleteClientInvitationResult> {
  try {
    const now = input.now ?? new Date();
    const open = await openInvitation(db, input.token, now);
    if (!open.ok) return open;
    if (clientTermsArePending()) return failure("conflict", "The client terms are not available yet.", CLIENT_TERMS_PENDING_CODE);
    if (input.acceptedTermsVersion !== currentClientTermsVersion())
      return failure("validation", "The terms version accepted is not the current one.", CLIENT_TERMS_VERSION_MISMATCH_CODE);
    const problem = checkClientPassword(input.password, open.data.email);
    if (problem) return failure("validation", "The password does not meet the policy.", CLIENT_PASSWORD_INVALID_CODE, { reason: problem });

    const invitationId = open.data.bundle.invitation.id;
    const setup = await readSetup(db, invitationId);
    if (!setup) return failure("conflict", "Set up the second factor first.", CLIENT_TOTP_NOT_STARTED_CODE);
    const secret = decryptString(setup.secret_encrypted, setup.secret_iv, setup.secret_tag);
    if (!secret) return internalFailure(new Error("Client totp secret could not be read"));
    if (!verifyTotp(secret, input.totpCode, now.getTime()))
      return failure("validation", "The code is not correct.", CLIENT_TOTP_CODE_INVALID_CODE);

    const passwordHash = await hashClientPassword(input.password as string);
    const { error } = await db.from("client_account_credentials").insert({
      account_id: open.data.accountId,
      invitation_id: invitationId,
      password_hash: passwordHash,
      secret_encrypted: setup.secret_encrypted,
      secret_iv: setup.secret_iv,
      secret_tag: setup.secret_tag,
    });
    if (error) {
      // 23505: the invitation was used or ended at the same moment; 23514: it passed its expiry.
      const code = (error as { code?: string }).code;
      if (code === "23505" || code === "23514")
        return failure("conflict", "This invitation can no longer be used.", CLIENT_INVITATION_NOT_OPEN_CODE);
      return internalFailure(error);
    }
    const accepted = await recordClientTermsAcceptance(db, open.data.accountId, currentClientTermsVersion(), invitationId);
    if (!accepted.ok) return accepted;
    const session = await startClientSession(db, open.data.accountId, now);
    const firm = await organizationOfAccount(db, open.data.accountId);
    if (!firm) return internalFailure(new Error("Client account firm was not found"));
    return { ok: true, session, accountId: open.data.accountId, organizationId: firm.organizationId };
  } catch (error) {
    return internalFailure(error);
  }
}

/** Records the acceptance of a client terms version (insert-only; accepting again is not an error). */
export async function recordClientTermsAcceptance(
  db: Db,
  accountId: string,
  version: string,
  invitationId: string | null = null,
): Promise<ServiceResult<{ version: string }>> {
  const { error } = await db
    .from("client_terms_acceptances")
    .insert({ account_id: accountId, version, ...(invitationId ? { invitation_id: invitationId } : {}) });
  if (error && (error as { code?: string }).code !== "23505") return internalFailure(error);
  return ok({ version });
}

/** A signed-in client accepts the CURRENT client terms again (when the version moved). */
export async function acceptCurrentClientTerms(db: Db, accountId: string, version: unknown): Promise<ServiceResult<{ version: string }>> {
  try {
    if (clientTermsArePending()) return failure("conflict", "The client terms are not available yet.", CLIENT_TERMS_PENDING_CODE);
    if (version !== currentClientTermsVersion())
      return failure("validation", "The terms version accepted is not the current one.", CLIENT_TERMS_VERSION_MISMATCH_CODE);
    return await recordClientTermsAcceptance(db, accountId, currentClientTermsVersion());
  } catch (error) {
    return internalFailure(error);
  }
}
