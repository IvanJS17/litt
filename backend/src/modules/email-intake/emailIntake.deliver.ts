/**
 * Delivering one received email to a matter (docs/email-intake.md): a rule sent
 * it there, or a person did from the unassigned inbox.
 *
 * - The person the work is done for must still be able to write in the matter
 *   now. If not, or if anything cannot be done, the message goes back to the
 *   inbox with a reason; nothing is lost.
 * - The message is read from the mailbox at this moment, one at a time, never
 *   beyond MAX_MESSAGE_BYTES, and decoded in the isolated parser process.
 * - The text and the allowed attachments become documents of the matter (the
 *   storage limit is asked for each), linked to a draft request. Donna reads it
 *   as she reads one made by hand. Nothing is answered.
 * - The job may run twice: the request is made once (its id is kept on the
 *   message row as soon as it exists).
 */

import { recordAudit } from "../../lib/audit";
import type { DbJob } from "../../lib/dbq/types";
import { AppError } from "../../lib/appError";
import { loadVersionTextState } from "../../lib/documentTextCache";
import { ExtractionBusyError, ExtractionLimitError, withBackgroundExtraction } from "../../lib/extraction/isolated";
import { reportError } from "../../lib/observability/report";
import type { MailParseResult } from "../../lib/extraction/mailParse";
import type { Db } from "../../lib/supabase";
import { storeEmailIntakeDocument } from "../documents/documents.service";
import { checkIntakeTarget, createIntakeRequest, linkIntakeDocuments, startIntakeTriage } from "../requests/requests.service";
import { BlockedHostError, imapMailbox } from "./emailIntake.imap";
import { clip, cleanText } from "./emailIntake.headers";
import { openPassword } from "./emailIntake.secrets";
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
  routed_by: string | null;
  acted_by: string | null;
};

async function parseIsolated(source: Buffer): Promise<MailParseResult> {
  const bytes = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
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
  await db
    .from("email_intake_messages")
    .update({
      status: "pending",
      matter_id: null,
      routed_by: null,
      rule_id: null,
      acted_by: null,
      failure_code: code,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .eq("status", "delivering");
  return { returned: code };
}

/**
 * The job ran out of tries (a busy parser, a mailbox that stayed down, a database
 * that failed): the message is not left "being delivered" for ever; it goes back to the inbox.
 */
export async function markEmailIntakeDeliverFailed(db: Db, job: DbJob): Promise<void> {
  const messageId = typeof job.payload.messageId === "string" ? job.payload.messageId : null;
  if (!messageId) return;
  await db
    .from("email_intake_messages")
    .update({
      status: "pending",
      matter_id: null,
      routed_by: null,
      rule_id: null,
      acted_by: null,
      failure_code: "other",
      updated_at: new Date().toISOString(),
    })
    .eq("id", messageId)
    .eq("status", "delivering");
}

export async function handleEmailIntakeDeliver(db: Db, job: DbJob, deps: DeliverDeps = {}): Promise<Record<string, unknown>> {
  const messageId = typeof job.payload.messageId === "string" ? job.payload.messageId : null;
  if (!messageId) return { skipped: "no_message" };
  const { data, error } = await db
    .from("email_intake_messages")
    .select("id, org_id, uid, uid_validity, received_at, from_address, subject, status, matter_id, request_id, routed_by, acted_by")
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new AppError("email_intake.deliver_read_failed", "[email-intake] message read failed", { cause: error });
  const row = data as MessageRow | null;
  if (!row || row.status !== "delivering" || !row.matter_id || !row.acted_by) return { skipped: "not_delivering" };

  // The person the work is done for, and the matter, are checked now.
  const { data: matter, error: matterError } = await db.from("matters").select("project_id").eq("id", row.matter_id).maybeSingle();
  if (matterError) throw new AppError("email_intake.deliver_read_failed", "[email-intake] matter read failed", { cause: matterError });
  const projectId = (matter as { project_id: string | null } | null)?.project_id ?? null;
  if (!projectId) return sendBack(db, row, "matter_unavailable");
  const target = { matterId: row.matter_id, projectId, userId: row.acted_by };
  const access = await checkIntakeTarget(db, target);
  if (!access.ok) {
    if (access.kind === "error") throw access.error;
    return sendBack(db, row, access.kind === "forbidden" ? "access_denied" : "matter_unavailable");
  }
  if (access.data.organizationId !== row.org_id) return sendBack(db, row, "matter_unavailable");

  // Read the message from the mailbox.
  const { data: mailboxData, error: mailboxError } = await db
    .from("email_intake_mailboxes")
    .select("host, port, security, username, password_encrypted, password_iv, password_tag, folder, uid_validity")
    .eq("org_id", row.org_id)
    .maybeSingle();
  if (mailboxError) throw new AppError("email_intake.deliver_read_failed", "[email-intake] mailbox read failed", { cause: mailboxError });
  const mailbox = mailboxData as
    | { host: string; port: number; security: "tls" | "starttls"; username: string; password_encrypted: string; password_iv: string; password_tag: string; folder: string }
    | null;
  const password = mailbox ? openPassword(mailbox) : null;
  if (!mailbox || !password) return sendBack(db, row, "source_unavailable");
  let fetched;
  try {
    fetched = await (deps.port ?? imapMailbox).fetchSource(
      { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password },
      mailbox.folder,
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
    if (thrown instanceof ExtractionBusyError) throw thrown;
    if (thrown instanceof ExtractionLimitError) return sendBack(db, row, "too_large");
    reportError(new AppError("email_intake.parse_failed", "[email-intake] message could not be read", { cause: thrown }), {
      tags: { operation: "email_intake.deliver" },
    });
    return sendBack(db, row, "unreadable");
  }

  const subject = clip(cleanText(parsed.subject ?? row.subject ?? "").trim(), MAX_TITLE_CHARS) || "(sin asunto)";
  let requestId = row.request_id;
  let organizationId = access.data.organizationId;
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
  let kept = 0;
  let leftOut = parsed.leftOut.type + parsed.leftOut.size + parsed.leftOut.count;
  let bodyVersion: { documentId: string; versionId: string } | null = null;
  const store = async (filename: string, bytes: Buffer, fileType: string) => {
    const stored = await storeEmailIntakeDocument(db, { projectId, orgId: organizationId, userId: row.acted_by!, filename, bytes, fileType, alsoTaken: taken });
    if (!stored.ok) return stored;
    taken.add(stored.data.filename.toLowerCase());
    const linked = await linkIntakeDocuments(db, { ...target, requestId: requestId!, documents: [{ documentId: stored.data.document_id, versionId: stored.data.version_id }] });
    if (!linked.ok) return linked;
    return stored;
  };

  const note = emailNote({
    subject,
    from: row.from_address,
    receivedAt: row.received_at,
    text: clip(cleanText(parsed.text), MAX_BODY_CHARS) || "(sin texto)",
  });
  const noteStem = subject.replace(/[^\p{L}\p{M}\p{N} -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100).trim() || "Correo";
  const body = await store(`Correo - ${noteStem}.md`, Buffer.from(note, "utf8"), "md");
  if (!body.ok) {
    if (body.kind === "error") throw body.error;
    return sendBack(db, row, body.code === STORAGE_FULL ? "storage_full" : "other");
  }
  bodyVersion = { documentId: body.data.document_id, versionId: body.data.version_id };

  for (const attachment of parsed.attachments) {
    const stored = await store(attachment.filename, Buffer.from(attachment.bytes), attachment.fileType);
    if (stored.ok) kept += 1;
    else if (stored.kind === "error") throw stored.error;
    else leftOut += 1;
  }

  // Donna reads the request once the email's text is indexed (or after a short wait, with what there is).
  const wait = deps.textWait ?? TEXT_WAIT;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < wait.attempts; attempt += 1) {
    const state = await loadVersionTextState(db, bodyVersion.documentId, bodyVersion.versionId);
    if (state?.text) break;
    await sleep(wait.everyMs);
  }
  (deps.triage ?? startIntakeTriage)(db, { ...target, requestId, organizationId });

  await db
    .from("email_intake_messages")
    .update({
      status: "delivered",
      from_address: null,
      subject: null,
      failure_code: null,
      attachments_kept: kept,
      attachments_left_out: leftOut,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  await recordAudit(db, {
    userId: row.acted_by,
    orgId: row.org_id,
    action: "email_intake.message_delivered",
    surface: "organization",
    projectId,
    detail: {
      org_id: row.org_id,
      message_id: row.id,
      matter_id: row.matter_id,
      request_id: requestId,
      routed_by: row.routed_by,
      attachments_kept: kept,
      attachments_left_out: leftOut,
    },
  });
  return { delivered: true, request_id: requestId, attachments_kept: kept, attachments_left_out: leftOut };
}
