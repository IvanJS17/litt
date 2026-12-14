// The credentials of a client's account (docs/client-accounts.md). Pure and bounded; nothing here logs a secret.
//
// Password: node:crypto scrypt (N=2^15, r=8, p=1, 64-byte key, 16-byte random salt), stored as the encoded value
// `scrypt$N$r$p$salt$hash` (base64url) so the parameters can be raised later and old hashes still verify. The
// password is NFKC-normalized before hashing. Verification is asynchronous (the event loop is not blocked) and
// compares in constant time.
//
// Second factor: TOTP of RFC 6238 (HMAC-SHA-1, 6 digits, 30 s step), a 160-bit random secret in base32, verified at
// the current step and one step before and after (±30 s). Every candidate step is compared in constant time.

import { createHmac, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

export const SCRYPT_N = 32768;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
const KEY_BYTES = 64;
const SALT_BYTES = 16;
const SCRYPT_MAXMEM = 128 * 1024 * 1024;
/** Parameters a stored hash may name: bounded so a corrupt row cannot ask for unbounded work. */
const MAX_N = 1 << 20;

export const CLIENT_PASSWORD_MIN_CHARS = 12;
export const CLIENT_PASSWORD_MAX_CHARS = 128;

export type PasswordProblem = "not_text" | "too_short" | "too_long" | "same_as_email";

/** The policy: 12 to 128 characters, not the email. No composition rules. */
export function checkClientPassword(password: unknown, email: string | null): PasswordProblem | null {
  if (typeof password !== "string") return "not_text";
  const normalized = password.normalize("NFKC");
  const length = [...normalized].length;
  if (length < CLIENT_PASSWORD_MIN_CHARS) return "too_short";
  if (length > CLIENT_PASSWORD_MAX_CHARS) return "too_long";
  if (email && normalized.trim().toLowerCase() === email.trim().toLowerCase()) return "same_as_email";
  return null;
}

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  const options: ScryptOptions = { N: n, r, p, maxmem: SCRYPT_MAXMEM };
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, KEY_BYTES, options, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

export async function hashClientPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

/** True only for the password the hash was made from. Never throws: a malformed hash is a mismatch. */
export async function verifyClientPassword(password: unknown, encoded: string): Promise<boolean> {
  if (typeof password !== "string" || password.length > 1024) return false;
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![n, r, p].every((value) => Number.isInteger(value) && value > 0) || n > MAX_N || (n & (n - 1)) !== 0 || r > 32 || p > 4) return false;
  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length < 8 || expected.length !== KEY_BYTES) return false;
    const given = await derive(password, salt, n, r, p);
    return timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;
/** A hash nobody knows the password of, so a sign-in for an email that names nothing costs the same as one that does. */
export function dummyClientPasswordHash(): Promise<string> {
  dummyHash ??= hashClientPassword(randomBytes(24).toString("base64url"));
  return dummyHash;
}

// --- TOTP (RFC 6238) -------------------------------------------------------------------------------------------------

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
/** Steps accepted before and after the current one. */
export const TOTP_WINDOW_STEPS = 1;
const SECRET_BYTES = 20;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer | null {
  let end = text.length;
  while (end > 0 && text[end - 1] === "=") end -= 1;
  const clean = text.slice(0, end).toUpperCase();
  if (!/^[A-Z2-7]+$/.test(clean)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret, base32. */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

/** The code of one time step (HOTP of RFC 4226 over the step counter). */
export function totpCodeForStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  if (!key || key.length === 0) throw new Error("Invalid TOTP secret");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary =
    ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export function totpStepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

/** The six digits as typed (spaces allowed between them), or null when the text is not a code. */
export function normalizeTotpCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.replace(/\s+/g, "");
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/**
 * The time step whose code `code` is, at `nowMs` or one step either side, or null. The step is what makes a code usable once
 * (the caller records it: client_account_totp_uses). Every step is compared; none ends the loop early. */
export function verifyTotp(secretBase32: string, code: unknown, nowMs: number = Date.now()): number | null {
  const normalized = normalizeTotpCode(code);
  if (!normalized) return null;
  // A secret that is not base32 matches nothing: the caller answers its one refusal, never an error.
  const key = base32Decode(secretBase32);
  if (!key || key.length === 0) return null;
  const current = totpStepAt(nowMs);
  const given = Buffer.from(normalized, "utf8");
  let matched: number | null = null;
  for (let offset = -TOTP_WINDOW_STEPS; offset <= TOTP_WINDOW_STEPS; offset += 1) {
    const step = current + offset;
    if (step < 0) continue;
    const expected = Buffer.from(totpCodeForStep(secretBase32, step), "utf8");
    if (timingSafeEqual(given, expected)) matched = step;
  }
  return matched;
}

/** The otpauth URI an authenticator app reads (the QR code carries it). The label is the firm, never the person. */
export function totpUri(secretBase32: string, firmName: string): string {
  const label = encodeURIComponent(`LiTT (${firmName})`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=LiTT&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}
