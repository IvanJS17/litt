/**
 * Delivering one received email to a matter (docs/email-intake.md): a lawyer
 * accepted it from the «Por revisar» inbox. No request exists before that.
 *
 * - The person the request is made for (the lawyer who accepted it, or the
 *   creator of the direct rule that sent it) must still be able to write in the
 *   matter now. If not, or if anything cannot be done, the message goes back to
 *   review with a reason; nothing is lost.
 * - The message is read from the mailbox at this moment, one at a time, never
 *   beyond MAX_MESSAGE_BYTES, and decoded in the isolated parser process.
 * - The text and the allowed attachments become documents of the matter (the
 *   storage limit is asked for each), linked to a draft request. Donna reads it
 *   as she reads one made by hand. Nothing is answered.
 * - The job may run twice: the request is made once (its id is kept on the
 *   message row as soon as it exists), and the stored documents are counted on
 *   the row (`items_done`) so a retry continues after them instead of storing
 *   the text and the attachments again.
 */

import { recordAudit } from "../../lib/audit";
import { DbJobDeferredError, type DbJob } from "../../lib/dbq/types";
import { AppError } from "../../lib/appError";
import { loadVersionTextState } from "../../lib/documentTextCache";
import { ExtractionBusyError, ExtractionLimitError, withBackgroundExtraction } from "../../lib/extraction/isolated";
import { isLargeFile, tryClaimLargeFile, wholeArrayBuffer, withLargeClaim } from "../../lib/extraction/largeFile";
import { reportError } from "../../lib/observability/report";
import type { MailParseResult } from "../../lib/extraction/mailParse";
import type { Db } from "../../lib/supabase";
import { storeEmailIntakeDocument } from "../documents/documents.service";
import { checkChannelRoute, checkIntakeTarget, createIntakeRequest, linkIntakeDocuments, startIntakeTriage } from "../requests/requests.service";
import { BlockedHostError, imapMailbox } from "./emailIntake.imap";
import { clip, cleanText } from "./emailIntake.headers";
import { returnToReview } from "./emailIntake.inbox";
import { openPassword } from "./emailIntake.secrets";
import { mailboxTable, ofMailbox } from "./emailIntake.scope";
import {
  MailboxError,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_BODY_CHARS,
  MAX_MESSAGE_BYTES,
  MAX_TITLE_CHARS,
  type MailboxPort,
  type MessageFailureCode,
} from "./emailIntake.shared";

const STORAGE_FULL = "storage_quota_exceeded";
/** How long Donna waits for the email's text to be indexed before she reads the request. */
const TEXT_WAIT = { attempts: 10, everyMs: 3_000 };
/** Slots wait this long for the isolated parser. */
const PARSER_WAIT_MS = 60_000;

export type DeliverDeps = {
  port?: MailboxPort;
  parse?: (source: Buffer) => Promise<MailParseResult>;
  sleep?: (ms: number) => Promise<void>;
  textWait?: { attempts: number; everyMs: number };
  triage?: typeof startIntakeTriage;
  /** Whether Donna's channel work can run for the firm (its model, its key). */
  channelGate?: typeof checkChannelRoute;
};

type MessageRow = {
  id: string;
  org_id: string;
  uid: number | string;
  uid_validity: number | string;
  received_at: string;
  from_address: string | null;
  subject: string | null;
  status: string;
  matter_id: string | null;
  request_id: string | null;
  accepted_by: string | null;
  mailbox_user_id: string | null;
  delivered_by_rule: boolean | null;
  items_done: number | null;
  attachments_kept: number | null;
  /** The message's size as the mailbox told it at the poll. */
  size_bytes?: number | null;
};

async function parseIsolated(source: Buffer): Promise<MailParseResult> {
  const bytes = wholeArrayBuffer(source);
  return withBackgroundExtraction({ waitMs: PARSER_WAIT_MS }, (extract) =>
    extract("mailParse", bytes, {
      args: { maxAttachments: MAX_ATTACHMENTS, maxAttachmentBytes: MAX_ATTACHMENT_BYTES, maxChars: MAX_BODY_CHARS },
    }),
  );
}

/** The text of the email as the Markdown note stored in the matter. */
export function emailNote(input: { subject: string; from: string | null; receivedAt: string; text: string }): string {
  const lines = [`# ${input.subject.replace(/\s+/g, " ").trim()}`, ""];
  if (input.from) lines.push(`**De:** ${input.from}`);
  lines.push(`**Fecha:** ${input.receivedAt.slice(0, 10)}`, "", input.text);
  return `${lines.join("\n")}\n`;
}

async function sendBack(db: Db, row: MessageRow, code: MessageFailureCode): Promise<Record<string, unknown>> {
  await returnToReview(db, row.id, code);
  return { returned: code };
}

/**
 * The job ran out of tries (a busy parser, a mailbox that stayed down, a database
 * that failed): the message is not left "being delivered" for ever; it goes back to the inbox.
 */
export async function markEmailIntakeDeliverFailed(db: Db, job: DbJob): Promise<void> {
  const messageId = typeof job.payload.messageId === "string" ? job.payload.messageId : null;
  if (!messageId) return;
  await returnToReview(db, messageId, "other");
}

export async function handleEmailIntakeDeliver(db: Db, job: DbJob, deps: DeliverDeps = {}): Promise<Record<string, unknown>> {
  const messageId = typeof job.payload.messageId === "string" ? job.payload.messageId : null;
  if (!messageId) return { skipped: "no_message" };
  const { data, error } = await db
    .from("email_intake_messages")
    .select("id, org_id, uid, uid_validity, received_at, from_address, subject, status, matter_id, request_id, accepted_by, mailbox_user_id, delivered_by_rule, items_done, attachments_kept, size_bytes")
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new AppError("email_intake.deliver_read_failed", "[email-intake] message read failed", { cause: error });
  const row = data as MessageRow | null;
  if (!row || row.status !== "delivering" || !row.matter_id || !row.accepted_by) return { skipped: "not_delivering" };

  // The person the work is done for, and the matter, are checked now.
  const { data: matter, error: matterError } = await db.from("matters").select("project_id").eq("id", row.matter_id).maybeSingle();
  if (matterError) throw new AppError("email_intake.deliver_read_failed", "[email-intake] matter read failed", { cause: matterError });
  const projectId = (matter as { project_id: string | null } | null)?.project_id ?? null;
  if (!projectId) return sendBack(db, row, "matter_unavailable");
  const target = { matterId: row.matter_id, projectId, userId: row.accepted_by };
  const access = await checkIntakeTarget(db, target);
  if (!access.ok) {
    if (access.kind === "error") throw access.error;
    return sendBack(db, row, access.kind === "forbidden" ? "access_denied" : "matter_unavailable");
  }
  if (access.data.organizationId !== row.org_id) return sendBack(db, row, "matter_unavailable");

  // Mail a direct rule sent has no person behind it: Donna reads it only with the firm's
  // «Modelo de Donna» on the firm's key. Without them the request is made all the same, as the
  // rule says, and Donna does not read it: nothing goes to any model (asked again on a retry).
  const channel = row.delivered_by_rule === true;
  let donnaNotRun: string | null = null;
  if (channel) {
    const gate = await (deps.channelGate ?? checkChannelRoute)(db, { orgId: row.org_id, userId: row.accepted_by, projectId });
    if (!gate.ok) donnaNotRun = gate.code;
  }

  // One large file at a time (lib/extraction/largeFile.ts): a large message is deferred before it is downloaded.
  const release = isLargeFile(row.size_bytes) ? tryClaimLargeFile() : undefined;
  if (release === null) throw new DbJobDeferredError(new Date(Date.now() + 30_000).toISOString(), "email_intake_large_busy");
  return withLargeClaim(release, (letGo) => readAndDeliver(db, job, deps, { row, target, projectId, organizationId: access.data.organizationId, donnaNotRun, letGo }));
}

type Delivery = {
  row: MessageRow;
  target: { matterId: string; projectId: string; userId: string };
  projectId: string;
  organizationId: string;
  donnaNotRun: string | null;
  /** Gives the large-file claim back once the message's bytes are no longer needed. */
  letGo: () => void;
};

/** Reads the message from the mailbox and writes it to the matter. */
async function readAndDeliver(db: Db, job: DbJob, deps: DeliverDeps, delivery: Delivery): Promise<Record<string, unknown>> {
  const { row, target, projectId, donnaNotRun, letGo } = delivery;
  // Read the message from the mailbox.
  const scope = { orgId: row.org_id, userId: row.mailbox_user_id };
  const { data: mailboxData, error: mailboxError } = await ofMailbox(
    db.from(mailboxTable(scope)).select("host, port, security, username, password_encrypted, password_iv, password_tag"),
    scope,
  ).maybeSingle();
  if (mailboxError) throw new AppError("email_intake.deliver_read_failed", "[email-intake] mailbox read failed", { cause: mailboxError });
  const mailbox = mailboxData as
    | { host: string; port: number; security: "tls" | "starttls"; username: string; password_encrypted: string; password_iv: string; password_tag: string }
    | null;
  const password = mailbox ? openPassword(mailbox) : null;
  if (!mailbox || !password) return sendBack(db, row, "source_unavailable");
  let fetched: Awaited<ReturnType<MailboxPort["fetchSource"]>> | undefined;
  try {
    fetched = await (deps.port ?? imapMailbox).fetchSource(
      { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password },
      { uid: Number(row.uid), uidValidity: Number(row.uid_validity) },
      MAX_MESSAGE_BYTES,
    );
  } catch (thrown) {
    // A server that could not be reached is tried again; after the last try the message goes back.
    const transient = thrown instanceof MailboxError && (thrown.code === "connect" || thrown.code === "other");
    if (transient && job.attempts < job.max_attempts) throw thrown;
    if (thrown instanceof BlockedHostError || thrown instanceof MailboxError) return sendBack(db, row, "source_unavailable");
    throw thrown;
  }
  if (!fetched) return sendBack(db, row, "source_unavailable");
  if ("tooLarge" in fetched) return sendBack(db, row, "too_large");

  let parsed: MailParseResult;
  try {
    parsed = await (deps.parse ?? parseIsolated)(fetched.source);
  } catch (thrown) {
    // A busy parser is tried again; after the last try the message goes back with its own reason.
    if (thrown instanceof ExtractionBusyError) {
      if (job.attempts < job.max_attempts) throw thrown;
      return sendBack(db, row, "parser_busy");
    }
    if (thrown instanceof ExtractionLimitError) return sendBack(db, row, "too_large");
    reportError(new AppError("email_intake.parse_failed", "[email-intake] message could not be read", { cause: thrown }), {
      tags: { operation: "email_intake.deliver" },
    });
    return sendBack(db, row, "unreadable");
  }

  const subject = clip(cleanText(parsed.subject ?? row.subject ?? "").trim(), MAX_TITLE_CHARS) || "(sin asunto)";
  let requestId = row.request_id;
  let organizationId = delivery.organizationId;
  if (!requestId) {
    const created = await createIntakeRequest(db, { ...target, title: subject, receivedOn: row.received_at.slice(0, 10) });
    if (!created.ok) {
      if (created.kind === "error") throw created.error;
      return sendBack(db, row, created.kind === "forbidden" ? "access_denied" : "matter_unavailable");
    }
    requestId = created.data.requestId;
    organizationId = created.data.organizationId;
    // Kept at once: a second run of this job reuses the request.
    await db.from("email_intake_messages").update({ request_id: requestId, updated_at: new Date().toISOString() }).eq("id", row.id);
  }

  const taken = new Set<string>();
  // A retry continues after the documents an earlier run stored and linked.
  const done = Number(row.items_done ?? 0);
  let kept = Number(row.attachments_kept ?? 0);
  let leftOut = parsed.leftOut.type + parsed.leftOut.size + parsed.leftOut.count + Math.max(0, done - 1 - kept);
  let bodyVersion: { documentId: string; versionId: string } | null = null;
  let position = 0;
  /** Stores and links the next item (the text, then each attachment) unless an earlier run already did. */
  const store = async (filename: string, bytes: Buffer, fileType: string) => {
    const index = position;
    position += 1;
    if (index < done) return null;
    const stored = await storeEmailIntakeDocument(db, { projectId, orgId: organizationId, userId: row.accepted_by!, filename, bytes, fileType, alsoTaken: taken });
    if (!stored.ok) return stored;
    taken.add(stored.data.filename.toLowerCase());
    const linked = await linkIntakeDocuments(db, { ...target, requestId: requestId!, documents: [{ documentId: stored.data.document_id, versionId: stored.data.version_id }] });
    if (!linked.ok) return linked;
    return stored;
  };
  const mark = async (items: number) =>
    void (await db.from("email_intake_messages").update({ items_done: items, attachments_kept: kept, updated_at: new Date().toISOString() }).eq("id", row.id));

  const note = emailNote({
    subject,
    from: row.from_address,
    receivedAt: row.received_at,
    text: clip(cleanText(parsed.text), MAX_BODY_CHARS) || "(sin texto)",
  });
  const noteStem = subject.replace(/[^\p{L}\p{M}\p{N} -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100).trim() || "Correo";
  const body = await store(`Correo - ${noteStem}.md`, Buffer.from(note, "utf8"), "md");
  if (body && !body.ok) {
    if (body.kind === "error") throw body.error;
    return sendBack(db, row, body.code === STORAGE_FULL ? "storage_full" : "other");
  }
  if (body) {
    bodyVersion = { documentId: body.data.document_id, versionId: body.data.version_id };
    await mark(1);
  }

  for (const attachment of parsed.attachments) {
    const stored = await store(attachment.filename, Buffer.from(attachment.bytes), attachment.fileType);
    if (stored === null) continue;
    if (stored.ok) kept += 1;
    else if (stored.kind === "error") throw stored.error;
    else leftOut += 1;
    await mark(position);
  }
  // Every byte of the message is stored: the next large file may be read while this one waits for Donna's text.
  fetched = undefined;
  parsed.attachments.length = 0;
  letGo();

  // Donna reads the request once the email's text is indexed (or after a short wait, with what there is).
  const wait = deps.textWait ?? TEXT_WAIT;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; bodyVersion && attempt < wait.attempts; attempt += 1) {
    const state = await loadVersionTextState(db, bodyVersion.documentId, bodyVersion.versionId);
    if (state?.text) break;
    await sleep(wait.everyMs);
  }
  if (!donnaNotRun) (deps.triage ?? startIntakeTriage)(db, { ...target, requestId, organizationId });

  await db
    .from("email_intake_messages")
    .update({
      status: "delivered",
      from_address: null,
      subject: null,
      attachment_names: null,
      failure_code: null,
      attachments_kept: kept,
      attachments_left_out: leftOut,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  await recordAudit(db, {
    userId: target.userId,
    orgId: row.org_id,
    action: "email_intake.message_delivered",
    surface: "organization",
    projectId,
    detail: {
      org_id: row.org_id,
      message_id: row.id,
      matter_id: row.matter_id,
      request_id: requestId,
      accepted_by: row.accepted_by,
      by_rule: row.delivered_by_rule === true,
      ...(donnaNotRun ? { donna_not_run: donnaNotRun } : {}),
      ...(row.mailbox_user_id ? { personal: true } : {}),
      attachments_kept: kept,
      attachments_left_out: leftOut,
    },
  });
  return { delivered: true, request_id: requestId, attachments_kept: kept, attachments_left_out: leftOut, ...(donnaNotRun ? { donna_not_run: donnaNotRun } : {}) };
}
