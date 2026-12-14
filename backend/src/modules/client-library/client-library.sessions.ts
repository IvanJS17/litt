/**
 * The session of a signed-in client (docs/client-accounts.md, C7-4), fully separate from a firm user's session: an opaque
 * random token in a cookie, only its SHA-256 stored (client_sessions), an absolute life of 7 days and an idle limit of 12
 * hours. Ending a session is an insert-only revocation; the only column of a session that ever changes is last_seen_at.
 * Whether the account may be used is asked of `isClientAccountUsable` on EVERY request, so removing the person, the end of
 * their authorization, an archived matter or the firm's switch off end access at the next request.
 */

import { createHash, randomBytes } from "node:crypto";
import type { ClientSelf } from "@mike/contracts";
import { claimTotpStep } from "./client-library.totp";
import { dummyClientPasswordHash, verifyClientPassword, verifyTotp } from "../../lib/clientCredentials";
import { hasAcceptedCurrentClientTerms } from "../../lib/clientTerms";
import { decryptString } from "../../lib/mcp/client";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import {
  accountsByEmail,
  isClientAccountUsable,
  normalizeClientEmail,
  organizationOfAccount,
  personNameOfAccount,
} from "./client-library.accounts";

export const CLIENT_SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;
export const CLIENT_SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
/** last_seen_at is written at most this often, so a busy page does not write on every request. */
const TOUCH_EVERY_MS = 60 * 1000;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** A secret nobody holds, so the second factor costs the same whether or not the email names an account. */
const DUMMY_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
/** How many accounts one email may sign in to at most; every sign-in does this many checks, so time says nothing about how many exist. */
export const CLIENT_SIGNIN_CANDIDATES = 5;

export type StartedClientSession = { token: string; expiresAt: Date };

const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/** Starts a session for an account. The token leaves only in the cookie; only its hash is stored. THROWS on a failed write. */
export async function startClientSession(db: Db, accountId: string, now: Date = new Date()): Promise<StartedClientSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + CLIENT_SESSION_ABSOLUTE_MS);
  const { error } = await db.from("client_sessions").insert({
    account_id: accountId,
    token_hash: hashToken(token),
    created_at: now.toISOString(),
    last_seen_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
  });
  if (error) throw new Error("Client session write failed", { cause: error });
  return { token, expiresAt };
}

type CredentialRow = { account_id: string; password_hash: string; secret_encrypted: string; secret_iv: string; secret_tag: string };

/** The credentials in force (the newest row) of each account that has some. THROWS on a failed read. */
async function currentCredentials(db: Db, accountIds: readonly string[]): Promise<Map<string, CredentialRow>> {
  const out = new Map<string, CredentialRow>();
  if (accountIds.length === 0) return out;
  const { data, error } = await db
    .from("client_account_credentials")
    .select("seq, account_id, password_hash, secret_encrypted, secret_iv, secret_tag")
    .in("account_id", [...accountIds])
    .order("seq", { ascending: false });
  if (error) throw new Error("Client credentials read failed", { cause: error });
  for (const row of (data as CredentialRow[] | null) ?? []) if (!out.has(row.account_id)) out.set(row.account_id, row);
  return out;
}

/**
 * The checks one sign-in does, always exactly CLIENT_SIGNIN_CANDIDATES of them: the accounts that hold credentials (at most that many)
 * and, for each place left, a null that is checked against a hash and a secret nobody holds. The work, and so the time, says nothing
 * about how many accounts an email has. Pure.
 */
export function slotsFor<T>(holders: readonly T[]): (T | null)[] {
  const slots: (T | null)[] = [...holders.slice(0, CLIENT_SIGNIN_CANDIDATES)];
  while (slots.length < CLIENT_SIGNIN_CANDIDATES) slots.push(null);
  return slots;
}

/**
 * Checks email, password and the code of the second factor. Null for ANY wrong field (and for an account that is not usable),
 * so nothing says whether the email exists or which factor failed; the work done is the same either way. A person who has
 * accounts in more than one matter signs in to the one whose password and code match. THROWS on a failed read.
 */
export async function verifyClientCredentials(
  db: Db,
  input: { email: unknown; password: unknown; totpCode: unknown; now?: Date },
): Promise<{ accountId: string; organizationId: string } | null> {
  const now = input.now ?? new Date();
  const email = normalizeClientEmail(input.email);
  const accounts = email ? await accountsByEmail(db, email, CLIENT_SIGNIN_CANDIDATES) : [];
  const credentials = await currentCredentials(db, accounts.map((account) => account.id));
  const holders = accounts.filter((account) => credentials.has(account.id));
  const dummy = await dummyClientPasswordHash();
  let winner: { accountId: string; organizationId: string } | null = null;
  // The same work for any email: always CLIENT_SIGNIN_CANDIDATES checks, the missing ones against a hash and a secret nobody holds.
  for (const account of slotsFor(holders)) {
    const row = account ? credentials.get(account.id)! : null;
    const passwordOk = await verifyClientPassword(input.password, row?.password_hash ?? dummy);
    const secret = row ? decryptString(row.secret_encrypted, row.secret_iv, row.secret_tag) : null;
    const codeStep = verifyTotp(secret ?? DUMMY_TOTP_SECRET, input.totpCode, now.getTime());
    if (!account || !row || !passwordOk || codeStep === null || !secret || winner) continue;
    const usable = await isClientAccountUsable(db, account.id, now);
    // A code works once: the step is claimed only when everything else is right, so a wrong password burns no code.
    if (usable.usable && (await claimTotpStep(db, account.id, codeStep))) winner = { accountId: account.id, organizationId: usable.organizationId };
  }
  return winner;
}

export type ResolvedClientSession = {
  sessionId: string;
  accountId: string;
  organizationId: string;
  /** Whether the account accepted the CURRENT client terms. */
  termsAccepted: boolean;
};

async function recordRevocation(db: Db, sessionId: string, accountId: string, reason: "signed_out" | "account_unusable"): Promise<void> {
  const { error } = await db.from("client_session_revocations").insert({ session_id: sessionId, account_id: accountId, reason });
  if (error && (error as { code?: string }).code !== "23505") throw new Error("Client session revocation write failed", { cause: error });
}

/**
 * The live session a cookie token names, or null: no such session, revoked, past its 7 days, idle for 12 hours, or the
 * account is not usable now (then the session is revoked too, so it does not come back if the person is added again or the
 * switch is turned on). Moves last_seen_at forward. THROWS on a failed read, so the caller fails closed.
 */
export async function resolveClientSession(db: Db, token: unknown, now: Date = new Date()): Promise<ResolvedClientSession | null> {
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  const { data, error } = await db
    .from("client_sessions")
    .select("id, account_id, expires_at, last_seen_at")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (error) throw new Error("Client session read failed", { cause: error });
  const session = data as { id: string; account_id: string; expires_at: string; last_seen_at: string } | null;
  if (!session) return null;
  const revoked = await db.from("client_session_revocations").select("id").eq("session_id", session.id).limit(1);
  if (revoked.error) throw new Error("Client session revocation read failed", { cause: revoked.error });
  if (((revoked.data as unknown[] | null) ?? []).length > 0) return null;
  const nowMs = now.getTime();
  const lastSeen = new Date(session.last_seen_at).getTime();
  if (nowMs >= new Date(session.expires_at).getTime() || nowMs - lastSeen >= CLIENT_SESSION_IDLE_MS) return null;

  const usable = await isClientAccountUsable(db, session.account_id, now);
  if (!usable.usable) {
    await recordRevocation(db, session.id, session.account_id, "account_unusable");
    return null;
  }
  if (nowMs - lastSeen >= TOUCH_EVERY_MS) {
    // A failed touch is not a failed request: the next one tries again.
    await db.from("client_sessions").update({ last_seen_at: now.toISOString() }).eq("id", session.id);
  }
  return { sessionId: session.id, accountId: session.account_id, organizationId: usable.organizationId, termsAccepted: await hasAccountAcceptedCurrentTerms(db, session.account_id) };
}

/** Whether the account accepted the CURRENT client terms (asked of the database every time). THROWS on a failed read. */
export async function hasAccountAcceptedCurrentTerms(db: Db, accountId: string): Promise<boolean> {
  const accepted = await db.from("client_terms_acceptances").select("version").eq("account_id", accountId);
  if (accepted.error) throw new Error("Client terms acceptance read failed", { cause: accepted.error });
  return hasAcceptedCurrentClientTerms(((accepted.data as { version: string }[] | null) ?? []).map((row) => row.version));
}

/** Signs a session out: one insert-only revocation. Signing out twice is not an error. */
export async function endClientSession(db: Db, sessionId: string, accountId: string): Promise<ServiceResult<{ signed_out: true }>> {
  try {
    await recordRevocation(db, sessionId, accountId, "signed_out");
    return ok({ signed_out: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/** What the client's landing shows: the firm's name and the person's name. Nothing of the matter. */
export async function getClientSelf(db: Db, accountId: string, now: Date = new Date()): Promise<ServiceResult<ClientSelf>> {
  try {
    const firm = await organizationOfAccount(db, accountId);
    const name = await personNameOfAccount(db, accountId, now);
    if (!firm || !name) return failure("not_found", "Not found");
    return ok({ firm_name: firm.firmName, name });
  } catch (error) {
    return internalFailure(error);
  }
}
