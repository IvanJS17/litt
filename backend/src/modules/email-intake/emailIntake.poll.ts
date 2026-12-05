/**
 * The polling job of the email intake. Every minute a sweep queues one job for
 * each mailbox that is due; the job reads the headers of the new messages of
 * the chosen folder (never a body), records each message once, and sends the
 * ones a firm rule recognizes to their matter. The rest wait in the unassigned
 * inbox. No IDLE, no reply, nothing is marked, moved or deleted in the mailbox.
 *
 * Bounded by design: at most MAX_NEW_PER_POLL messages per poll, headers only,
 * one connection at a time per mailbox (the job is deduplicated by firm).
 */

import { recordAudit } from "../../lib/audit";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import type { DbJob } from "../../lib/dbq/types";
import { reportError } from "../../lib/observability/report";
import { AppError } from "../../lib/appError";
import type { Db } from "../../lib/supabase";
import { BlockedHostError, imapMailbox } from "./emailIntake.imap";
import { clip, cleanText, isAutomaticMail, messageKey, senderAuthenticated } from "./emailIntake.headers";
import { enqueueDelivery } from "./emailIntake.inbox";
import { openPassword } from "./emailIntake.secrets";
import {
  MailboxError,
  matchRule,
  MAX_NEW_PER_POLL,
  MAX_RULE_DELIVERIES_PER_POLL,
  MAX_SUBJECT_CHARS,
  normalizeAddress,
  PENDING_RETENTION_DAYS,
  POLL_INTERVAL_MS,
  POLL_RETRY_INTERVAL_MS,
  type MailboxErrorCode,
  type MailboxPort,
  type RuleRow,
} from "./emailIntake.shared";

export const POLL_JOB = "email_intake.poll";
const UNIQUE_VIOLATION = "23505";

type MailboxRow = {
  org_id: string;
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  password_encrypted: string;
  password_iv: string;
  password_tag: string;
  folder: string;
  uid_validity: number | string | null;
  last_uid: number | string | null;
  connected_by: string | null;
};

const asNumber = (value: number | string | null): number | null => (value === null ? null : Number(value));

export type PollDeps = { port?: MailboxPort; now?: () => Date };

export type PollSummary = { received: number; routed: number; waiting: number; duplicates: number; automatic: number };

async function markError(db: Db, orgId: string, code: MailboxErrorCode, now: Date) {
  await db
    .from("email_intake_mailboxes")
    .update({ status: "error", last_error: code, last_polled_at: now.toISOString(), updated_at: now.toISOString() })
    .eq("org_id", orgId);
}

/** One poll of one firm's mailbox. A mailbox that does not work is marked, not retried in a loop. */
export async function handleEmailIntakePoll(db: Db, job: DbJob, deps: PollDeps = {}): Promise<Record<string, unknown>> {
  const orgId = typeof job.payload.orgId === "string" ? job.payload.orgId : null;
  if (!orgId) return { skipped: "no_org" };
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await db
    .from("email_intake_mailboxes")
    .select("org_id, host, port, security, username, password_encrypted, password_iv, password_tag, folder, uid_validity, last_uid, connected_by")
    .eq("org_id", orgId)
    .maybeSingle();
  if (error) throw new AppError("email_intake.poll_read_failed", "[email-intake] mailbox read failed", { cause: error });
  const mailbox = data as MailboxRow | null;
  if (!mailbox) return { skipped: "not_connected" };
  const password = openPassword(mailbox);
  if (!password) {
    await markError(db, orgId, "other", now);
    return { skipped: "credential_unreadable" };
  }

  let result;
  try {
    result = await (deps.port ?? imapMailbox).poll(
      { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password },
      mailbox.folder,
      { uidValidity: asNumber(mailbox.uid_validity), lastUid: asNumber(mailbox.last_uid), limit: MAX_NEW_PER_POLL },
    );
  } catch (thrown) {
    const code: MailboxErrorCode = thrown instanceof BlockedHostError ? "connect" : thrown instanceof MailboxError ? thrown.code : "other";
    await markError(db, orgId, code, now);
    if (code === "other") reportError(new AppError("email_intake.poll_failed", "[email-intake] poll failed", { cause: thrown }), { tags: { operation: "email_intake.poll" } });
    return { failed: code };
  }

  const advance = {
    uid_validity: result.uidValidity,
    last_uid: result.baseline ?? result.highestUid,
    status: "active",
    last_error: null,
    last_polled_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
  if (result.baseline !== null) {
    // First poll of this folder: mail already in it is never read.
    await db.from("email_intake_mailboxes").update(advance).eq("org_id", orgId);
    return { baseline: result.baseline };
  }

  const { data: ruleData, error: ruleError } = await db
    .from("email_intake_rules")
    .select("id, kind, pattern, matter_id, created_by")
    .eq("org_id", orgId);
  if (ruleError) throw new AppError("email_intake.poll_read_failed", "[email-intake] rules read failed", { cause: ruleError });
  const rules = (ruleData ?? []) as RuleRow[];

  const summary: PollSummary = { received: 0, routed: 0, waiting: 0, duplicates: 0, automatic: 0 };
  const queued: string[] = [];
  for (const message of result.messages) {
    if (isAutomaticMail(message.headers)) {
      summary.automatic += 1;
      continue;
    }
    const from = normalizeAddress(message.from);
    const verified = from !== null && senderAuthenticated(message.headers, from);
    // A rule only speaks for a sender the receiving mail system vouched for: a forged From must not reach a client's matter.
    const rule = verified && summary.routed < MAX_RULE_DELIVERIES_PER_POLL ? matchRule(rules, from) : null;
    const { data: inserted, error: insertError } = await db
      .from("email_intake_messages")
      .insert({
        org_id: orgId,
        message_key: messageKey(message.messageId, result.uidValidity, message.uid),
        uid: message.uid,
        uid_validity: result.uidValidity,
        received_at: message.receivedAt.toISOString(),
        from_address: from,
        subject: message.subject ? clip(cleanText(message.subject).trim(), MAX_SUBJECT_CHARS) || null : null,
        sender_verified: verified,
        size_bytes: message.size,
        status: rule ? "delivering" : "pending",
        matter_id: rule?.matter_id ?? null,
        routed_by: rule ? "rule" : null,
        rule_id: rule?.id ?? null,
        acted_by: rule?.created_by ?? null,
      })
      .select("id")
      .single();
    if (insertError) {
      if ((insertError as { code?: string }).code === UNIQUE_VIOLATION) {
        summary.duplicates += 1;
        continue;
      }
      // The position is not advanced past a message that could not be recorded.
      throw new AppError("email_intake.record_failed", "[email-intake] message insert failed", { cause: insertError });
    }
    summary.received += 1;
    if (rule) {
      summary.routed += 1;
      queued.push((inserted as { id: string }).id);
    } else summary.waiting += 1;
  }

  await db.from("email_intake_mailboxes").update(advance).eq("org_id", orgId);
  for (const id of queued) await enqueueDelivery(db, id);
  if (summary.received > 0 && mailbox.connected_by)
    await recordAudit(db, {
      userId: mailbox.connected_by,
      orgId,
      action: "email_intake.polled",
      surface: "organization",
      detail: { org_id: orgId, ...summary },
    });
  return { ...summary };
}

/** Queues one poll for every mailbox that is due. Called every minute; the jobs are deduplicated by firm. */
export async function enqueueDueEmailIntakePolls(db: Db, now: Date = new Date()): Promise<number> {
  const { data, error } = await db.from("email_intake_mailboxes").select("org_id, status, last_polled_at").limit(5000);
  if (error) throw new AppError("email_intake.sweep_failed", "[email-intake] sweep read failed", { cause: error });
  let queued = 0;
  for (const row of (data ?? []) as { org_id: string; status: string; last_polled_at: string | null }[]) {
    const every = row.status === "error" ? POLL_RETRY_INTERVAL_MS : POLL_INTERVAL_MS;
    if (row.last_polled_at && now.getTime() - new Date(row.last_polled_at).getTime() < every) continue;
    await enqueueDbJob(db, { kind: POLL_JOB, payload: { orgId: row.org_id }, dedupeKey: `${POLL_JOB}:${row.org_id}`, maxAttempts: 1 });
    queued += 1;
  }
  return queued;
}

/**
 * Deletes what nobody accepted: messages that waited in the inbox, or were
 * discarded, for more than PENDING_RETENTION_DAYS. A delivered message keeps its
 * row (the record that it was delivered, with no sender or subject).
 */
export async function purgeExpiredIntake(db: Db, now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - PENDING_RETENTION_DAYS * 24 * 60 * 60_000).toISOString();
  const { error } = await db
    .from("email_intake_messages")
    .delete()
    .in("status", ["pending", "discarded"])
    .lt("received_at", cutoff);
  if (error) throw new AppError("email_intake.purge_failed", "[email-intake] purge failed", { cause: error });
}
