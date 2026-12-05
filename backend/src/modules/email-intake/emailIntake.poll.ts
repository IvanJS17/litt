/**
 * The polling job of the email intake. Every minute a sweep queues one job for
 * each mailbox that is due; the job reads the headers of the new messages of
 * the inbox (never a body) and records each message once, "to review", outside
 * every matter. A firm rule pre-selects the matter it suggests (for a sender the
 * mailbox's own mail system vouched for); a lawyer decides, unless the rule's
 * direct switch is on (owner or admin): then a verified sender's mail goes to
 * Donna as a request made by the rule's creator, if that person can still write
 * in the matter. No IDLE, no reply, nothing is marked, moved or deleted in the
 * mailbox.
 *
 * A personal mailbox (one authorized person's) is read the same way, but only a
 * message from a verified sender that one of that person's rules names is
 * recorded; every other message is never recorded or read: only the position
 * advances. A personal rule is never direct.
 *
 * Bounded by design: at most MAX_NEW_PER_POLL messages per poll, headers only,
 * one connection at a time per mailbox (the job is deduplicated by firm).
 */

import { createHash } from "node:crypto";
import { recordAudit } from "../../lib/audit";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import type { DbJob } from "../../lib/dbq/types";
import { reportError } from "../../lib/observability/report";
import { AppError } from "../../lib/appError";
import type { Db } from "../../lib/supabase";
import { checkIntakeTarget } from "../requests/requests.service";
import { stillAuthorized } from "./emailIntake.access";
import { enqueueDelivery, returnToReview } from "./emailIntake.inbox";
import { mailboxTable, ofMailbox, ofScope, type Scope } from "./emailIntake.scope";
import { BlockedHostError, imapMailbox } from "./emailIntake.imap";
import { clip, cleanText, isAutomaticMail, messageKey, senderAuthenticated } from "./emailIntake.headers";
import { openPassword } from "./emailIntake.secrets";
import {
  isUnverifiableHost,
  MailboxError,
  matchRule,
  MAX_NEW_PER_POLL,
  MAX_SUBJECT_CHARS,
  normalizeAddress,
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
  user_id?: string | null;
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  password_encrypted: string;
  password_iv: string;
  password_tag: string;
  authserv_id: string;
  uid_validity: number | string | null;
  last_uid: number | string | null;
  connected_by: string | null;
};

const asNumber = (value: number | string | null): number | null => (value === null ? null : Number(value));

export type PollDeps = { port?: MailboxPort; now?: () => Date };

/**
 * `suggested` counts the waiting messages a rule pre-selected a matter for,
 * `direct` the ones a direct rule sent to Donna, `skipped` the messages of a
 * personal mailbox that no rule named (counted, never recorded).
 */
export type PollSummary = { received: number; suggested: number; waiting: number; direct: number; duplicates: number; automatic: number; skipped: number };

async function markError(db: Db, scope: Scope, code: MailboxErrorCode, now: Date) {
  await ofMailbox(
    db.from(mailboxTable(scope)).update({ status: "error", last_error: code, last_polled_at: now.toISOString(), updated_at: now.toISOString() }),
    scope,
  );
}

/** A personal mailbox's message key: the same mail in two mailboxes is two messages. */
const personalKey = (userId: string, key: string) => createHash("sha256").update(`${userId}:${key}`).digest("hex");

/**
 * Whether the creator of a direct rule may still write in its matter. A creator
 * who left the firm or lost the matter means the mail waits «Por revisar».
 */
async function creatorCanWrite(db: Db, rule: RuleRow, orgId: string): Promise<boolean> {
  if (!rule.created_by) return false;
  const { data, error } = await db.from("matters").select("project_id").eq("id", rule.matter_id).maybeSingle();
  if (error) throw new AppError("email_intake.poll_read_failed", "[email-intake] matter read failed", { cause: error });
  const projectId = (data as { project_id: string | null } | null)?.project_id ?? null;
  if (!projectId) return false;
  const access = await checkIntakeTarget(db, { matterId: rule.matter_id, projectId, userId: rule.created_by });
  if (!access.ok) {
    if (access.kind === "error") throw access.error;
    return false;
  }
  return access.data.organizationId === orgId;
}

/** One poll of one firm's mailbox. A mailbox that does not work is marked, not retried in a loop. */
export async function handleEmailIntakePoll(db: Db, job: DbJob, deps: PollDeps = {}): Promise<Record<string, unknown>> {
  const orgId = typeof job.payload.orgId === "string" ? job.payload.orgId : null;
  if (!orgId) return { skipped: "no_org" };
  const userId = typeof job.payload.userId === "string" ? job.payload.userId : null;
  const scope: Scope = { orgId, userId };
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await ofMailbox(
    db
      .from(mailboxTable(scope))
      .select(`org_id, ${userId ? "user_id, " : "connected_by, "}host, port, security, username, password_encrypted, password_iv, password_tag, authserv_id, uid_validity, last_uid`),
    scope,
  ).maybeSingle();
  if (error) throw new AppError("email_intake.poll_read_failed", "[email-intake] mailbox read failed", { cause: error });
  const mailbox = data as unknown as MailboxRow | null;
  if (!mailbox) return { skipped: "not_connected" };
  if (userId && !(await stillAuthorized(db, orgId, userId))) {
    // A person who left the firm, was revoked or became a pupil keeps no credential here.
    await ofMailbox(db.from(mailboxTable(scope)).delete(), scope);
    await ofScope(db.from("email_intake_messages").delete(), scope).in("status", ["pending", "delivering"]);
    await db.from("email_intake_authorizations").delete().eq("org_id", orgId).eq("user_id", userId);
    return { skipped: "not_authorized" };
  }
  const password = openPassword(mailbox);
  if (!password) {
    await markError(db, scope, "other", now);
    return { skipped: "credential_unreadable" };
  }

  let result;
  try {
    result = await (deps.port ?? imapMailbox).poll(
      { host: mailbox.host, port: mailbox.port, security: mailbox.security, username: mailbox.username, password },
      { uidValidity: asNumber(mailbox.uid_validity), lastUid: asNumber(mailbox.last_uid), limit: MAX_NEW_PER_POLL },
    );
  } catch (thrown) {
    const code: MailboxErrorCode = thrown instanceof BlockedHostError ? "connect" : thrown instanceof MailboxError ? thrown.code : "other";
    await markError(db, scope, code, now);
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
    // First poll of the inbox: mail already in it is never read.
    await ofMailbox(db.from(mailboxTable(scope)).update(advance), scope);
    return { baseline: result.baseline };
  }

  const { data: ruleData, error: ruleError } = await ofScope(db.from("email_intake_rules").select("id, kind, pattern, matter_id, created_by, direct"), scope);
  if (ruleError) throw new AppError("email_intake.poll_read_failed", "[email-intake] rules read failed", { cause: ruleError });
  const rules = (ruleData ?? []) as RuleRow[];

  const summary: PollSummary = { received: 0, suggested: 0, waiting: 0, direct: 0, duplicates: 0, automatic: 0, skipped: 0 };
  for (const message of result.messages) {
    if (isAutomaticMail(message.headers)) {
      summary.automatic += 1;
      continue;
    }
    const from = normalizeAddress(message.from);
    // Failed closed by host, not by the stored value: a mailbox connected before the
    // sentinel existed (or given an explicit override) still has an M365 host with no
    // authserv-id of its own, so nothing stored for it is ever passed to the check.
    const trustedAuthservId = isUnverifiableHost(mailbox.host) ? null : mailbox.authserv_id;
    const verified = from !== null && senderAuthenticated(message.headers, from, trustedAuthservId);
    // A rule applies only to a sender the mailbox's own mail system vouched for.
    const rule = verified ? matchRule(rules, from) : null;
    // A personal mailbox records only what one of its owner's rules names; the rest is not stored at all (not even its headers).
    if (userId && !rule) {
      summary.skipped += 1;
      continue;
    }
    // A direct rule (the firm's mailbox only) sends the mail to Donna as the rule's creator, if that person can still write in the matter.
    const direct = !userId && rule?.direct === true && (await creatorCanWrite(db, rule, orgId));
    const key = messageKey(message.messageId, result.uidValidity, message.uid);
    const { data: inserted, error: insertError } = await db
      .from("email_intake_messages")
      .insert({
        org_id: orgId,
        mailbox_user_id: userId,
        message_key: userId ? personalKey(userId, key) : key,
        uid: message.uid,
        uid_validity: result.uidValidity,
        received_at: message.receivedAt.toISOString(),
        from_address: from,
        subject: message.subject ? clip(cleanText(message.subject).trim(), MAX_SUBJECT_CHARS) || null : null,
        sender_verified: verified,
        size_bytes: message.size,
        attachment_names: message.attachmentNames,
        status: direct ? "delivering" : "pending",
        suggested_matter_id: rule?.matter_id ?? null,
        suggested_rule_id: rule?.id ?? null,
        ...(direct ? { matter_id: rule!.matter_id, accepted_by: rule!.created_by, delivered_by_rule: true } : { delivered_by_rule: false }),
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
    if (rule) summary.suggested += 1;
    const messageId = (inserted as { id: string } | null)?.id;
    if (direct && messageId) {
      try {
        await enqueueDelivery(db, messageId);
        summary.direct += 1;
        await recordAudit(db, {
          userId: rule!.created_by!,
          orgId,
          action: "email_intake.message_routed_by_rule",
          surface: "organization",
          detail: { org_id: orgId, message_id: messageId, rule_id: rule!.id, matter_id: rule!.matter_id, acting_user_id: rule!.created_by },
        });
        continue;
      } catch (queueError) {
        // No job exists for it: the message waits «Por revisar», not "being delivered".
        await returnToReview(db, messageId, "queue_failed");
        reportError(new AppError("email_intake.queue_failed", "[email-intake] delivery could not be queued", { cause: queueError }), { tags: { operation: "email_intake.poll" } });
      }
    }
    summary.waiting += 1;
  }

  await ofMailbox(db.from(mailboxTable(scope)).update(advance), scope);
  const auditUser = userId ?? mailbox.connected_by;
  if (summary.received > 0 && auditUser)
    await recordAudit(db, {
      userId: auditUser,
      orgId,
      action: "email_intake.polled",
      surface: "organization",
      detail: { org_id: orgId, ...(userId ? { personal: true } : {}), ...summary },
    });
  return { ...summary };
}

/** Queues one poll for every mailbox that is due, the firms' and the personal ones. Called every minute; the jobs are deduplicated by mailbox. */
export async function enqueueDueEmailIntakePolls(db: Db, now: Date = new Date()): Promise<number> {
  let queued = 0;
  for (const personal of [false, true]) {
    const { data, error } = await db
      .from(personal ? "email_intake_personal_mailboxes" : "email_intake_mailboxes")
      .select(personal ? "org_id, user_id, status, last_polled_at" : "org_id, status, last_polled_at")
      .limit(5000);
    if (error) throw new AppError("email_intake.sweep_failed", "[email-intake] sweep read failed", { cause: error });
    for (const row of (data ?? []) as unknown as { org_id: string; user_id?: string; status: string; last_polled_at: string | null }[]) {
      const every = row.status === "error" ? POLL_RETRY_INTERVAL_MS : POLL_INTERVAL_MS;
      if (row.last_polled_at && now.getTime() - new Date(row.last_polled_at).getTime() < every) continue;
      const suffix = personal ? `:${row.user_id}` : "";
      await enqueueDbJob(db, {
        kind: POLL_JOB,
        payload: personal ? { orgId: row.org_id, userId: row.user_id } : { orgId: row.org_id },
        dedupeKey: `${POLL_JOB}:${row.org_id}${suffix}`,
        maxAttempts: 1,
      });
      queued += 1;
    }
  }
  return queued;
}
