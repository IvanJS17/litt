import { createHmac } from "node:crypto";

/**
 * How LiTT tells WhatsApp senders apart without keeping their number (docs/whatsapp.md, W-3), and how a
 * number a lawyer types is turned into the same hashes, so the assistant can match a sender to the people a
 * lawyer authorized (docs/client-library.md). One place: the stored message and the authorized list can
 * never hash two different ways.
 */

/** The id a sender of one's own account is hashed under. */
export const WHATSAPP_OWN_SENDER = "me";

/**
 * The keyed hash of a sender: HMAC-SHA-256 of `<firm id>:<sender id>` with the server's secret, cut to 32 hex
 * characters. `senderId` is the WhatsApp id exactly as the library delivers it (`<digits>@s.whatsapp.net`).
 * Keyed with the server's secret so a stolen copy of a table cannot be reversed by trying phone numbers.
 */
export function hashWhatsappSender(orgId: string, senderId: string): string {
  return createHmac("sha256", process.env.USER_API_KEYS_ENCRYPTION_SECRET ?? "")
    .update(`${orgId}:${senderId}`)
    .digest("hex")
    .slice(0, 32);
}

const WHATSAPP_USER_SERVER = "@s.whatsapp.net";
const MEXICO = "52";

/**
 * A WhatsApp number as the digits of its international form (no `+`), or null when it is not a number.
 *
 *   - `+52 55 1234 5678`, `0052 55…`, `525512345678`, `(55) 1234-5678` and `55 1234 5678` are the same Mexican
 *     number; so are `+52 1 55 1234 5678` and `521 55…` (the old mobile form WhatsApp still uses for some
 *     accounts), `044 55…` and `045 55…` (the old dialing prefixes).
 *   - Ten digits with nothing else are a Mexican number. Any other country is typed with `+` or `00`.
 *   - Letters, a `+` that is not first, or fewer than 8 or more than 15 digits are not a number.
 */
export function normalizeWhatsappNumber(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 40) return null;
  const typed = input.trim();
  if (!/^\+?[\d\s().-]+$/.test(typed)) return null;
  let digits = typed.replace(/\D/g, "");
  let international = typed.startsWith("+");
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }
  if (!international) {
    if (/^04[45]\d{10}$/.test(digits)) digits = digits.slice(3);
    if (digits.length === 10) digits = MEXICO + digits;
    else if (!(digits.length === 12 && digits.startsWith(MEXICO)) && !(digits.length === 13 && digits.startsWith(`${MEXICO}1`))) return null;
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return null;
  if (digits.startsWith(MEXICO)) {
    let local = digits.slice(2);
    if (local.length === 11 && local.startsWith("1")) local = local.slice(1);
    if (local.length !== 10) return null;
    return MEXICO + local;
  }
  return digits;
}

/**
 * The sender ids WhatsApp may deliver for a normalized number. A Mexican mobile arrives as `52<10>` or, for
 * accounts that kept the old form, `521<10>`: both are the same person, so both are listed.
 */
export function whatsappSenderIdsOf(number: string): string[] {
  const ids = [`${number}${WHATSAPP_USER_SERVER}`];
  if (number.startsWith(MEXICO) && number.length === 12) ids.push(`${MEXICO}1${number.slice(2)}${WHATSAPP_USER_SERVER}`);
  return ids;
}

/** What is kept of a number a lawyer typed: the hashes of its sender ids and the last four digits for display. Null when it is not a number. */
export function whatsappNumberKeys(orgId: string, input: unknown): { hashes: string[]; last4: string } | null {
  const number = normalizeWhatsappNumber(input);
  if (!number) return null;
  return { hashes: whatsappSenderIdsOf(number).map((id) => hashWhatsappSender(orgId, id)), last4: number.slice(-4) };
}
