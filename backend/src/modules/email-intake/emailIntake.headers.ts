// Portions of this file are ported from MikeGC (open-legal-products/mikegc,
// https://github.com/open-legal-products/mikegc), commit
// a2a520710e7fd3412fd50c10db500acd8645fd41 (backend/src/modules/intake/intake.mail.ts
// and intake.inboundPayload.ts), licensed under the GNU Affero General Public
// License v3.0 only. Modified for LiTT by Iván Juárez Soria on 2026-12-04.
// LiTT is distributed under AGPL-3.0-only.

import { createHash } from "node:crypto";
import { UNVERIFIABLE_AUTHSERV_ID } from "./emailIntake.shared";

/**
 * What the intake reads from a message's headers without reading its body:
 * whether it is automatic mail, whether the receiving mail system vouched for
 * the sender, and the one key that says two copies are the same message.
 * Header text comes from a remote server, so it is bounded before it is parsed.
 */

export type MailHeader = { name: string; value: string };

/** The most of a message's header block that is read. */
export const MAX_HEADER_BYTES = 16 * 1024;

/** The raw header block of a message as a list of unfolded headers. */
export function parseHeaderBlock(raw: Buffer | string): MailHeader[] {
  const text = (typeof raw === "string" ? raw : raw.subarray(0, MAX_HEADER_BYTES).toString("utf8")).slice(0, MAX_HEADER_BYTES);
  const headers: MailHeader[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length > 0) {
      headers[headers.length - 1]!.value += ` ${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers.push({ name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() });
  }
  return headers;
}

export function headerValue(headers: MailHeader[], name: string): string | null {
  const found = headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found ? found.value.trim() : null;
}

export function headerValues(headers: MailHeader[], name: string): string[] {
  return headers.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value.trim());
}

/** Out-of-office answers, other automatic replies and bulk or list mail. */
export function isAutomaticMail(headers: MailHeader[]): boolean {
  const autoSubmitted = headerValue(headers, "Auto-Submitted")?.toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  const xAutoSubmitted = headerValue(headers, "X-Auto-Submitted")?.toLowerCase();
  if (xAutoSubmitted && xAutoSubmitted !== "no") return true;
  if (headerValue(headers, "X-Autoreply") !== null) return true;
  if (headerValue(headers, "X-Autorespond") !== null) return true;
  if (headerValue(headers, "List-Id") !== null) return true;
  const precedence = headerValue(headers, "Precedence")?.toLowerCase();
  return ["bulk", "auto_reply", "list", "junk"].includes(precedence ?? "");
}

/** Two domains in the same organization: one is the other or a subdomain of it. */
function aligned(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = a.toLowerCase().replace(/^@/, "").replace(/\.$/, "");
  const y = b.toLowerCase().replace(/^@/, "").replace(/\.$/, "");
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/** The authserv-id an Authentication-Results header names: its first token, before the first `;` (RFC 8601). */
function authservIdOf(value: string): string | null {
  const head = value.split(";")[0]!.trim().toLowerCase();
  // Without an id the header starts with a method (`spf=pass`): it names nobody.
  if (!head || head.includes("=")) return null;
  return head.split(/\s+/)[0] ?? null;
}

/** The header names the believed mail system: the same name, or a name under it (mx.firm.mx under firm.mx). */
function sameSystem(named: string, believed: string): boolean {
  const x = named.replace(/\.$/, "");
  const y = believed.toLowerCase().replace(/\.$/, "");
  return x === y || x.endsWith(`.${y}`);
}

/**
 * Whether the mailbox's own mail system authenticated the sender. Only an
 * Authentication-Results header whose authserv-id is the one configured for the
 * mailbox is read, and only the topmost such header (the one that system added
 * last). A header that names another system, or none, is the sender's to write
 * and is never believed: no trusted id, or none found, means not verified.
 * A mailbox whose provider has no authserv-id of its own (Microsoft 365)
 * stores `UNVERIFIABLE_AUTHSERV_ID`, checked here before any header is read:
 * a sender who copies that exact string into a header they write still gets
 * `false`, because no header is ever compared against it.
 * The result is the gate for direct delivery (a direct rule applies only to a
 * verified sender) and also shows as a hint to the person who reviews.
 */
export function senderAuthenticated(headers: MailHeader[], fromEmail: string | null, trustedAuthservId: string | null): boolean {
  const fromDomain = fromEmail?.split("@").pop() ?? null;
  if (!fromDomain || !trustedAuthservId || trustedAuthservId === UNVERIFIABLE_AUTHSERV_ID) return false;
  const results = headerValues(headers, "Authentication-Results").find((value) => {
    const named = authservIdOf(value);
    return named !== null && sameSystem(named, trustedAuthservId);
  });
  if (!results) return false;
  const methods = results.split(";").slice(1).map((m) => m.trim().toLowerCase());
  const property = (clause: string, name: string) => {
    for (const token of clause.split(/\s+/)) if (token.startsWith(`${name}=`) && token.length > name.length + 1) return token.slice(name.length + 1);
    return null;
  };
  for (const clause of methods) {
    const result = clause.match(/^([a-z]+)=([a-z]+)/);
    if (!result || result[2] !== "pass") continue;
    const method = result[1];
    if (method === "dmarc") {
      const from = property(clause, "header.from");
      if (!from || aligned(from, fromDomain)) return true;
    }
    if (method === "spf") {
      const mailFrom = property(clause, "smtp.mailfrom")?.split("@").pop();
      if (aligned(mailFrom, fromDomain)) return true;
    }
    if (method === "dkim") {
      const d = property(clause, "header.d") ?? property(clause, "header.i")?.split("@").pop();
      if (aligned(d, fromDomain)) return true;
    }
  }
  return false;
}

/** A Message-ID as it is stored: without its brackets, hashed when long. */
export function normalizeMessageId(value: string | null | undefined): string | null {
  const id = value?.trim().replace(/^<|>$/g, "");
  if (!id) return null;
  return id.length <= 300 ? id : `sha256:${createHash("sha256").update(id).digest("hex")}`;
}

/**
 * The key that records a message once: the hash of its Message-ID, or of its
 * place in the folder when it has none (the same UID of the same UIDVALIDITY
 * is the same message).
 */
export function messageKey(messageId: string | null | undefined, uidValidity: number, uid: number): string {
  const id = normalizeMessageId(messageId);
  return createHash("sha256")
    .update(id ? `id:${id}` : `uid:${uidValidity}:${uid}`)
    .digest("hex");
}

/** Postgres text cannot hold NUL, and a lone surrogate is not valid UTF-8. */
export function cleanText(value: string): string {
  return value
    .replace(/\u0000/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

/** At most `max` UTF-16 units, never splitting a surrogate pair. */
export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const end = /[\uD800-\uDBFF]/.test(value.charAt(max - 1)) ? max - 1 : max;
  return value.slice(0, end);
}
