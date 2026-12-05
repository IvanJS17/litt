/**
 * The firm's intake inbox, «Por revisar»: every message the mailbox received,
 * outside the client matters. An owner or admin reads who wrote, what about,
 * when and the names of the attachments (never the body: it is not read before
 * a person decides). A rule may have pre-selected a matter; the person accepts
 * the message there or in another matter, or discards it. Accepting queues the
 * delivery job and records who accepted; only then is a request made. Nothing
 * is sent back to the sender.
 *
 * A rule with its direct switch on (owner or admin) skips this inbox for a
 * verified sender (emailIntake.poll.ts); what matches no direct rule comes here.
 * A person's own mailbox has its own «Por revisar», read only by that person.
 */

import type { EmailIntakeInbox, EmailIntakeInboxMessage } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { checkIntakeTarget } from "../requests/requests.service";
import { orgManager, type Actor } from "./emailIntake.access";
import { ofScope, type Scope } from "./emailIntake.scope";
import { mattersOf } from "./emailIntake.settings";
import { MATTER_NOT_ELIGIBLE_CODE, MESSAGE_NOT_PENDING_CODE, MAX_INBOX_LISTED, INVALID_MAILBOX_CODE, type MessageFailureCode } from "./emailIntake.shared";

export const DELIVER_JOB = "email_intake.deliver";
const NOT_FOUND = "Not found";

export function enqueueDelivery(db: Db, messageId: string) {
  return enqueueDbJob(db, {
    kind: DELIVER_JOB,
    payload: { messageId },
    dedupeKey: `${DELIVER_JOB}:${messageId}`,
    maxAttempts: 3,
  });
}

/** A message that was being delivered goes back to review, with the reason. */
export async function returnToReview(db: Db, messageId: string, code: MessageFailureCode): Promise<void> {
  await db
    .from("email_intake_messages")
    .update({ status: "pending", matter_id: null, accepted_by: null, delivered_by_rule: false, failure_code: code, updated_at: new Date().toISOString() })
    .eq("id", messageId)
    .eq("status", "delivering");
}

export async function listInbox(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakeInbox>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return readInbox(db, { orgId: who.data.orgId, userId: null }, actor.userId);
}

/** The «Por revisar» messages of one scope, as `readerId` may see their suggestions. */
export async function readInbox(db: Db, scope: Scope, readerId: string): Promise<ServiceResult<EmailIntakeInbox>> {
  const { data, error } = await ofScope(
    db.from("email_intake_messages").select("id, from_address, subject, received_at, sender_verified, failure_code, attachment_names, suggested_matter_id"),
    scope,
  )
    .eq("status", "pending")
    .order("received_at", { ascending: false })
    .limit(MAX_INBOX_LISTED);
  if (error) return internalFailure(error);
  const { count, error: countError } = await ofScope(db.from("email_intake_messages").select("id", { count: "exact", head: true }), scope).eq("status", "delivering");
  if (countError) return internalFailure(countError);
  // A suggestion is shown only to a reader who can write in that matter.
  const matters = await mattersOf(db, scope.orgId, readerId);
  if (!matters.ok) return matters;
  const readable = new Map(matters.data.map((matter) => [matter.matter_id, matter]));
  const messages = ((data ?? []) as Record<string, unknown>[]).map(
    (row): EmailIntakeInboxMessage => ({
      id: String(row.id),
      attachment_names: Array.isArray(row.attachment_names) ? (row.attachment_names as unknown[]).filter((name): name is string => typeof name === "string") : [],
      suggested: (typeof row.suggested_matter_id === "string" ? readable.get(row.suggested_matter_id) : null) ?? null,
      from_address: (row.from_address as string | null) ?? null,
      subject: (row.subject as string | null) ?? null,
      received_at: String(row.received_at),
      sender_verified: row.sender_verified === true,
      failure_code: (row.failure_code as MessageFailureCode | null) ?? null,
    }),
  );
  return ok({ messages, delivering: count ?? 0 });
}

/** Sends one waiting message to a matter the person can write in. Delivery runs in the background. */
export async function assignMessage(
  db: Db,
  actor: Actor & { messageId: unknown; body: unknown },
): Promise<ServiceResult<{ queued: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return acceptMessage(db, { orgId: who.data.orgId, userId: null }, actor);
}

/** Accepts one waiting message of a scope into a matter the person writes in. */
export async function acceptMessage(
  db: Db,
  scope: Scope,
  actor: Actor & { messageId: unknown; body: unknown },
): Promise<ServiceResult<{ queued: true }>> {
  if (typeof actor.messageId !== "string" || !isUuid(actor.messageId)) return failure("not_found", NOT_FOUND);
  const body = actor.body as Record<string, unknown> | null;
  const matterId = body?.matter_id;
  const projectId = body?.project_id;
  if (typeof matterId !== "string" || !isUuid(matterId) || typeof projectId !== "string" || !isUuid(projectId))
    return failure("validation", "matter_id and project_id are required.", INVALID_MAILBOX_CODE);
  try {
    const target = await checkIntakeTarget(db, { matterId, projectId, userId: actor.userId, userEmail: actor.userEmail });
    if (!target.ok || target.data.organizationId !== scope.orgId)
      return failure("unprocessable", "That matter cannot receive email requests.", MATTER_NOT_ELIGIBLE_CODE);
    const { data, error } = await ofScope(db
      .from("email_intake_messages")
      .update({
        status: "delivering",
        matter_id: matterId,
        accepted_by: actor.userId,
        failure_code: null,
        updated_at: new Date().toISOString(),
      }), scope)
      .eq("id", actor.messageId)
      .eq("status", "pending")
      .select("id");
    if (error) return internalFailure(error);
    if (!data || data.length === 0) {
      const { data: exists, error: existsError } = await ofScope(db.from("email_intake_messages").select("id"), scope)
        .eq("id", actor.messageId)
        .maybeSingle();
      if (existsError) return internalFailure(existsError);
      return exists
        ? failure("conflict", "That message is no longer waiting for review.", MESSAGE_NOT_PENDING_CODE)
        : failure("not_found", NOT_FOUND);
    }
    try {
      await enqueueDelivery(db, actor.messageId);
    } catch (queueError) {
      // No job exists for it: the message is back to review with its own reason, not left "being delivered".
      await returnToReview(db, actor.messageId, "queue_failed");
      return internalFailure(queueError);
    }
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: "email_intake.message_accepted",
      surface: "organization",
      projectId,
      detail: { org_id: scope.orgId, message_id: actor.messageId, matter_id: matterId, accepted_by: actor.userId },
    });
    return ok({ queued: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Discards a waiting message: its row (sender, subject, attachment names) is
 * deleted, and the deletion is recorded in the insert-only audit with ids only.
 * The mailbox itself is not touched.
 */
export async function discardMessage(db: Db, actor: Actor & { messageId: unknown }): Promise<ServiceResult<{ discarded: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return dropMessage(db, { orgId: who.data.orgId, userId: null }, actor);
}

export async function dropMessage(db: Db, scope: Scope, actor: Actor & { messageId: unknown }): Promise<ServiceResult<{ discarded: true }>> {
  if (typeof actor.messageId !== "string" || !isUuid(actor.messageId)) return failure("not_found", NOT_FOUND);
  try {
    const { data, error } = await ofScope(db.from("email_intake_messages").delete(), scope)
      .eq("id", actor.messageId)
      .eq("status", "pending")
      .select("id");
    if (error) return internalFailure(error);
    if (!data || data.length === 0) return failure("not_found", NOT_FOUND);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: "email_intake.message_discarded",
      surface: "organization",
      detail: { org_id: scope.orgId, message_id: actor.messageId },
    });
    return ok({ discarded: true });
  } catch (error) {
    return internalFailure(error);
  }
}
