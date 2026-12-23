/**
 * Shared types, limits and small pure rules of the email intake
 * (docs/email-intake.md). Nothing here reads the database or a mailbox.
 */

import type { EmailIntakeRuleKind } from "@mike/contracts";
import { MAX_OFFICE_TEXT_BYTES } from "../../lib/documentTypes";

// ---- Limits -----------------------------------------------------------------

/** A mailbox is polled this often when it works, and this often when it does not. */
export const POLL_INTERVAL_MS = 2 * 60_000;
export const POLL_RETRY_INTERVAL_MS = 15 * 60_000;
/** Most new messages one poll records; the rest wait for the next poll. */
export const MAX_NEW_PER_POLL = 100;
/** A message bigger than this is recorded but never read. */
export const MAX_MESSAGE_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
/** One attachment may be as big as the message allows, never above the cap of the non-PDF types (lib/documentTypes.ts). */
export const MAX_ATTACHMENT_BYTES = Math.min(MAX_MESSAGE_BYTES, MAX_OFFICE_TEXT_BYTES);
/** The most of a message's text that is kept. */
export const MAX_BODY_CHARS = 50_000;
export const MAX_SUBJECT_CHARS = 300;
export const MAX_TITLE_CHARS = 160;
export const MAX_RULES_PER_ORG = 100;
export const MAX_INBOX_LISTED = 200;
/** The only folder read: the mailbox's inbox. */
export const MAILBOX_FOLDER = "INBOX";

// ---- Codes ------------------------------------------------------------------

export const INVALID_MAILBOX_CODE = "email_intake_invalid";
export const MAILBOX_AUTH_CODE = "email_intake_auth_failed";
export const MAILBOX_CONNECT_CODE = "email_intake_unreachable";
export const MAILBOX_TLS_CODE = "email_intake_tls_failed";
export const MAILBOX_FOLDER_CODE = "email_intake_folder_missing";
export const MAILBOX_BLOCKED_CODE = "email_intake_host_blocked";
export const MAILBOX_NOT_CONNECTED_CODE = "email_intake_not_connected";
export const MAILBOX_UNAVAILABLE_CODE = "email_intake_unavailable";
export const RULE_LIMIT_CODE = "email_intake_rule_limit";
export const RULE_EXISTS_CODE = "email_intake_rule_exists";
export const MATTER_NOT_ELIGIBLE_CODE = "email_intake_matter_not_eligible";
export const MESSAGE_NOT_PENDING_CODE = "email_intake_message_not_pending";
export const ORG_ADMIN_REQUIRED_CODE = "org_admin_required";
export const TEST_TOO_SOON_CODE = "email_intake_test_too_soon";
export const NOT_AUTHORIZED_CODE = "email_intake_personal_not_authorized";
export const PUPIL_NOT_ALLOWED_CODE = "email_intake_pupil_not_allowed";

/** Why a mailbox is not working, as stored (never the server's own words). */
export type MailboxErrorCode = "auth" | "connect" | "tls" | "folder" | "limit" | "other";
export type MessageFailureCode =
  | "matter_unavailable"
  | "access_denied"
  | "source_unavailable"
  | "too_large"
  | "unreadable"
  | "storage_full"
  | "parser_busy"
  | "queue_failed"
  // Historical: no delivery sends a message back for these any more (the request is made and
  // Donna does not read it); rows from before still wait «Por revisar» with them, so they stay readable.
  | "donna_model_missing"
  | "donna_key_missing"
  | "other";

// ---- Connection settings ------------------------------------------------------

export type MailboxSettings = {
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  password: string;
  /** The mail system whose Authentication-Results header is believed. */
  authservId: string;
};

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export type Parsed<T> = { ok: true; value: T } | { ok: false; detail: string };

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= max ? trimmed : null;
}

/**
 * The authserv-id believed by default: the IMAP host without its first label
 * (imap.firm.mx -> firm.mx). A provider that names itself otherwise (Gmail says
 * mx.google.com) needs the owner to type it; until then nothing is verified.
 */
export function defaultAuthservId(host: string): string {
  const labels = host.toLowerCase().split(".");
  return labels.length > 2 ? labels.slice(1).join(".") : labels.join(".");
}

/**
 * Providers that name themselves in Authentication-Results, by the IMAP hosts
 * they serve (exact host, never a suffix). Gmail and Google Workspace stamp
 * `mx.google.com`; Zoho stamps `mx.zohomail.com`. Microsoft 365 is absent on
 * purpose: Exchange Online's Authentication-Results header carries no
 * authserv-id (Microsoft Learn, "Anti-spam message headers"), so there is
 * nothing to believe. It is not simply left out of this list, because that
 * alone would let `defaultAuthservId` invent `office365.com` from the IMAP
 * host and believe a header the sender wrote; see `UNVERIFIABLE_HOSTS` below.
 */
const KNOWN_PROVIDERS: { hosts: string[]; authservId: string }[] = [
  { hosts: ["imap.gmail.com", "imap.googlemail.com"], authservId: "mx.google.com" },
  { hosts: ["imap.zoho.com", "imappro.zoho.com"], authservId: "mx.zohomail.com" },
];

/** The authserv-id of a known provider's IMAP host, or null when the host is not one. */
export function knownAuthservId(host: string): string | null {
  const name = host.trim().toLowerCase();
  return KNOWN_PROVIDERS.find((provider) => provider.hosts.includes(name))?.authservId ?? null;
}

/**
 * A trusted authserv-id that names a mail system able to add it. Stored for a
 * mailbox whose provider's Authentication-Results carries no authserv-id of
 * its own (Microsoft 365), so there is no name to default to and none is
 * invented. `senderAuthenticated` checks for this exact value before it reads
 * any header, not by matching it against the header's own text: a sender who
 * copies this very string into a header they write still gets `false`,
 * because that comparison never happens for this value.
 */
export const UNVERIFIABLE_AUTHSERV_ID = "unverifiable.invalid";

/**
 * IMAP hosts of providers whose Authentication-Results header carries no
 * authserv-id (exact host, never a suffix): the worldwide Exchange Online
 * hosts and the regional ones Microsoft documents for Germany and the US
 * government cloud. A host outside this exact list falls back to
 * `defaultAuthservId`, which is correct for a non-Microsoft provider but
 * would invent an id for an unlisted Microsoft 365 regional endpoint; add it
 * here rather than relying on a suffix match.
 */
const UNVERIFIABLE_HOSTS = ["outlook.office365.com", "outlook.office.com", "outlook.office.de", "outlook.office365.us"];

/** Whether `host` is a provider with no authserv-id of its own to default to. */
export function isUnverifiableHost(host: string): boolean {
  return UNVERIFIABLE_HOSTS.includes(host.trim().toLowerCase());
}

/** The settings a person types: host, port, security, user, app password and the trusted authserv-id. */
export function parseMailboxSettings(body: unknown): Parsed<MailboxSettings> {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return { ok: false, detail: "A request body is required." };
  const record = body as Record<string, unknown>;
  const host = text(record.host, 253)?.toLowerCase() ?? null;
  if (!host || !HOST.test(host)) return { ok: false, detail: "host must be a server name." };
  const port = record.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535)
    return { ok: false, detail: "port must be a whole number from 1 to 65535." };
  const security = record.security ?? "tls";
  if (security !== "tls" && security !== "starttls")
    return { ok: false, detail: "security must be tls or starttls: a mailbox is never read without encryption." };
  const username = text(record.username, 320);
  if (!username) return { ok: false, detail: "username is required." };
  // A password is kept exactly as typed: spaces inside an app password are part of it.
  const password = typeof record.password === "string" && record.password.length >= 1 && record.password.length <= 512 ? record.password : null;
  if (!password) return { ok: false, detail: "password is required." };
  const authservId =
    record.authserv_id == null || record.authserv_id === ""
      ? (knownAuthservId(host) ?? (isUnverifiableHost(host) ? UNVERIFIABLE_AUTHSERV_ID : defaultAuthservId(host)))
      : (text(record.authserv_id, 253)?.toLowerCase() ?? null);
  if (!authservId || !HOST.test(authservId)) return { ok: false, detail: "authserv_id must be a server name." };
  return { ok: true, value: { host, port, security, username, password, authservId } };
}

// ---- Routing rules --------------------------------------------------------------

const ADDRESS = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9.-]{1,253}$/;
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** An address as it is compared: lowercase, without a display name. */
export function normalizeAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address.length <= 320 && ADDRESS.test(address) ? address : null;
}

/** The pattern of a rule: a whole address for `sender`, a domain (no `@`) for `domain`. */
export function normalizePattern(kind: EmailIntakeRuleKind, value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (kind === "sender") return normalizeAddress(value);
  const domain = value.trim().toLowerCase().replace(/^@/, "");
  return domain.length <= 253 && DOMAIN.test(domain) ? domain : null;
}

export type RuleRow = { id: string; kind: EmailIntakeRuleKind; pattern: string; matter_id: string; created_by?: string | null; direct?: boolean };

/**
 * The rule that sends this sender's mail to a matter. A rule for the exact
 * address wins over a rule for its domain; a domain rule covers its
 * subdomains, the most specific domain first. No rule, no matter: the message
 * waits in the unassigned inbox.
 */
export function matchRule(rules: RuleRow[], sender: string | null): RuleRow | null {
  const address = sender ? normalizeAddress(sender) : null;
  if (!address) return null;
  const exact = rules.find((rule) => rule.kind === "sender" && rule.pattern === address);
  if (exact) return exact;
  const domain = address.split("@")[1]!;
  const candidates = rules
    .filter((rule) => rule.kind === "domain" && (domain === rule.pattern || domain.endsWith(`.${rule.pattern}`)))
    .sort((a, b) => b.pattern.length - a.pattern.length);
  return candidates[0] ?? null;
}

// ---- What the mailbox gives back -------------------------------------------------

/** One new message as the poll sees it: headers only, never the body. */
export type NewMessage = {
  uid: number;
  messageId: string | null;
  from: string | null;
  subject: string | null;
  receivedAt: Date;
  size: number | null;
  /** The names of the attachments, from the message's structure. */
  attachmentNames: string[];
  headers: { name: string; value: string }[];
};

export type PollResult = {
  uidValidity: number;
  /** Set on the first poll of the inbox: where "new" starts. Nothing is read. */
  baseline: number | null;
  messages: NewMessage[];
  /** The highest UID looked at; the next poll starts after it. */
  highestUid: number;
};

export type MailboxCredentials = Omit<MailboxSettings, "authservId">;

/** The boundary to the mail server: the real one speaks IMAP, a test brings its own. */
export interface MailboxPort {
  /** Connects and opens the inbox read-only: used by "test connection". */
  probe(credentials: MailboxCredentials): Promise<void>;
  /** The new messages of the inbox after `lastUid`, or the starting point on the first poll. */
  poll(
    credentials: MailboxCredentials,
    state: { uidValidity: number | null; lastUid: number | null; limit: number },
  ): Promise<PollResult>;
  /** One message's full source, or null when it is gone or bigger than `maxBytes`. */
  fetchSource(
    credentials: MailboxCredentials,
    message: { uid: number; uidValidity: number },
    maxBytes: number,
  ): Promise<{ source: Buffer } | { tooLarge: true } | null>;
}

/** A failure of the mailbox with a code a person can act on. */
export class MailboxError extends Error {
  constructor(readonly code: MailboxErrorCode, options?: ErrorOptions) {
    super(`mailbox_${code}`, options);
    this.name = "MailboxError";
  }
}
