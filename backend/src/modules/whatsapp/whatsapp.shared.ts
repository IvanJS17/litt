/**
 * Shared types, limits, codes and the feature flag of the WhatsApp link
 * (docs/whatsapp.md). Nothing here reads the database or a socket.
 */

import type { WhatsappClosedReason, WhatsappSessionStatus } from "@mike/contracts";
import { MAX_DOCUMENT_UPLOAD_BYTES } from "../../lib/documentTypes";
import type { LocalFile } from "../../lib/localFile";

/**
 * The WhatsApp link is off unless the operator turns it on. With it off the
 * worker process does not start, the API answers that the server does not offer
 * it, and nothing else in LiTT changes.
 */
export function whatsappEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WHATSAPP_ENABLED === "true";
}

// ---- Limits -----------------------------------------------------------------

/** A pairing code is shown this long (WhatsApp rotates it on its own, about every 20 s). */
export const QR_TTL_MS = 60_000;
/** A socket that has never been paired is reopened this many times when its code lapses, then it stops. */
export const MAX_QR_ROUNDS = 3;
/** The lease on a firm's live socket: renewed every tick, lost if its holder stops for this long. */
export const LEASE_TTL_SECONDS = 30;
/** How often the worker looks at the sessions. */
export const TICK_INTERVAL_MS = 3_000;
/** The first and the longest wait before reconnecting a dropped connection. */
export const RECONNECT_BASE_MS = 2_000;
export const RECONNECT_MAX_MS = 5 * 60_000;
/** How often a connected session reports that it is alive, and how often its groups are read again. */
export const SEEN_INTERVAL_MS = 60_000;
export const GROUP_RESYNC_MS = 30 * 60_000;
/** A read of the groups that failed is tried again after 2 minutes, then 4, 8, and never later than 10 (a rate limit passes in minutes). */
export const GROUP_RETRY_MIN_MS = 2 * 60_000;
export const GROUP_RETRY_MAX_MS = 10 * 60_000;
/** However often people ask for the list, WhatsApp is asked at most this often. */
export const GROUP_REQUEST_MIN_MS = 30_000;
/** After this long without a lease renewal the service is shown as not responding. */
export const WORKER_STALE_MS = 2 * 60_000;
/** The most firms one worker process keeps connected (each live socket is some memory). */
export const DEFAULT_MAX_SESSIONS = 10;
/** The door's replies: a send is tried this many times (waiting a little more each time) and then recorded as failed. */
export const DOOR_SEND_ATTEMPTS = 3;
export const DOOR_SEND_BACKOFF_MS = 2_000;
/** A reply still waiting this long (its process died) is given up on and its text cleared. */
export const DOOR_REPLY_STALE_MS = 10 * 60_000;
/** How long the worker remembers which groups are assigned, so a message costs no query. */
export const ASSIGNMENT_CACHE_MS = 5_000;
/** The most groups listed or kept for one firm. */
export const MAX_GROUPS_PER_ORG = 500;
export const MAX_SUBJECT_CHARS = 200;

// ---- Messages of an assigned group (docs/whatsapp.md) ----------------------------

/** A batch closes when its group has been quiet this long, or holds this many messages. */
export const BATCH_QUIET_MS = 10 * 60_000;
export const BATCH_MAX_MESSAGES = 30;
/** How often the worker looks for batches that can close. */
export const BATCH_TICK_MS = 30_000;
/** How often the worker looks for answers a lawyer approved that wait to be sent to a group. */
export const ANSWER_TICK_MS = 3_000;
/** A batch written to the matter whose hand-over to Donna did not finish is finished by another pass after this long. */
export const BATCH_WRITTEN_STALE_MS = 5 * 60_000;
/**
 * The longest a message's text and the sender's name stay on the record whatever happens (a batch that cannot be written
 * because the person lost access, the storage is full, the database fails): after this they are cleared and the message
 * is marked expired. 24 hours: the 10 quiet minutes of a batch plus a working day for someone to fix the cause; the
 * conversation is not recoverable from the record afterwards, which is why it is reported.
 */
export const MESSAGE_RETENTION_MS = 24 * 3_600_000;
/** A batch taken by a process that died is taken again after this long. */
export const BATCH_CLAIM_STALE_MS = 15 * 60_000;
/** The most text kept of one message, the most sender-name characters, the most open requests a classifier is shown. */
export const MAX_MESSAGE_CHARS = 4_000;
export const MAX_SENDER_CHARS = 60;
export const MAX_OPEN_REQUESTS_SHOWN = 15;
/** The text of one batch that goes to the classifier (the end of it, where the latest words are). */
export const MAX_CLASSIFY_CHARS = 6_000;
/** A file of a group is stored only up to this size (the library is asked for no more). */
export const MAX_FILE_BYTES = MAX_DOCUMENT_UPLOAD_BYTES;
/** Most files one group may store per day. */
export const MAX_FILES_PER_GROUP_DAY = 40;

// ---- Codes ------------------------------------------------------------------

export const WHATSAPP_UNAVAILABLE_CODE = "whatsapp_unavailable";
export const WHATSAPP_ALREADY_LINKED_CODE = "whatsapp_already_linked";
export const WHATSAPP_UNLINKING_CODE = "whatsapp_unlinking";
export const WHATSAPP_GROUP_NOT_FOUND_CODE = "whatsapp_group_not_found";
export const WHATSAPP_MATTER_NOT_ELIGIBLE_CODE = "whatsapp_matter_not_eligible";
export const ORG_ADMIN_REQUIRED_CODE = "org_admin_required";

// ---- What the socket reports ---------------------------------------------------

export type WaConnectionUpdate =
  | { kind: "qr"; qr: string }
  | { kind: "open"; accountJid: string | null }
  | { kind: "close"; statusCode: number | null };

/** A group as the number sees it: only what assignment needs. */
export type WaGroupInfo = { jid: string; subject: string; participantCount: number };

/**
 * A message as the socket reports it. `chatJid` is all the boundary may read to
 * decide; `raw` is the library's own object and goes nowhere unless the group
 * is assigned (`whatsapp.ingest.ts`).
 */
export type WaIncoming = {
  /**
   * What only the library's transport can do for the group door (docs/whatsapp.md, «Donna responde en este grupo»): the
   * linked account's own ids, turning a LID into the phone-number id, and answering in the group quoting this message.
   * Never set for a message the boundary drops.
   */
  door?: WaDoorTools;
  chatJid: string;
  fromMe: boolean;
  raw: unknown;
  /**
   * Downloads the file of a document message, only when asked and never more than `maxBytes` (null when it
   * cannot be had or is larger). Only the library's transport sets it.
   */
  download?: (maxBytes: number) => Promise<Buffer | LocalFile | null>;
};

export type WaDoorTools = {
  /** The linked account's own ids (`<digits>@s.whatsapp.net` and `<digits>@lid`), without the device part. */
  ownIds: string[];
  /** The phone-number id WhatsApp knows for a LID id; null when it does not know it. */
  resolvePn(lid: string): Promise<string | null>;
  /** Sends text to the group, quoting the message. Returns the id of the sent message; throws when it could not be sent. */
  reply(text: string): Promise<string | null>;
};

export type WaHandlers = {
  onConnection: (update: WaConnectionUpdate) => void;
  onMessage: (message: WaIncoming) => void;
  /** Groups the number was added to, or whose name changed. */
  onGroups: (groups: WaGroupInfo[]) => void;
  /** The number left or was removed from a group. */
  onGroupRemoved: (jid: string) => void;
};

export interface WaSocket {
  /** Every group the number is in (read again now and then). */
  fetchGroups(): Promise<WaGroupInfo[]>;
  /** Unlinks the device at WhatsApp, then ends the connection. */
  logout(): Promise<void>;
  /** Ends the connection and stops sending anything, leaving the device linked. */
  close(): Promise<void>;
  /**
   * Sends text to a group, quoting a message of it by its id (and showing `quoted.text` as the quote). It is how an answer a lawyer
   * approved reaches the client's group: text only, nobody is tagged. Returns the id of the sent message; throws when it could not be sent.
   */
  sendQuotedText(groupJid: string, text: string, quoted: { id: string; text: string }): Promise<string | null>;
}

/**
 * The one door to the WhatsApp library (`whatsapp.baileys.ts` implements it, a
 * fake implements it in tests). `auth` is the plain text of the saved session
 * (null for a number not yet paired); `persist` is called with the new text each
 * time the library changes it, and the caller stores it encrypted.
 */
export interface WaTransport {
  open(options: { auth: string | null; persist: (auth: string) => Promise<void>; handlers: WaHandlers }): Promise<WaSocket>;
}

export type SessionRow = {
  org_id: string;
  status: WhatsappSessionStatus;
  closed_reason: WhatsappClosedReason | null;
  last_error: "qr_expired" | "connection" | null;
  wanted: boolean;
  creds_encrypted: string | null;
  creds_iv: string | null;
  creds_tag: string | null;
  qr_encrypted: string | null;
  qr_iv: string | null;
  qr_tag: string | null;
  qr_expires_at: string | null;
  account_tail: string | null;
  linked_by: string;
  linked_at: string | null;
  last_seen_at: string | null;
  closed_at: string | null;
  lease_holder: string | null;
  lease_expires_at: string | null;
  updated_at?: string | null;
  /** Set by the page when a person wants the group list read again; the worker serves it. */
  groups_requested_at?: string | null;
  /** Set by the worker when the server cannot keep what a group sends. */
  intake_problem?: "storage" | null;
};

/** What a group JID looks like for each kind of chat. */
export function isGroupJid(jid: string): boolean {
  return jid.endsWith("@g.us");
}
