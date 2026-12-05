/**
 * The unassigned inbox: what the mailbox received that no rule sent to a
 * matter. An owner or admin reads who wrote and what about (never the body: it
 * is not read before a person decides), then sends the message to a matter, or
 * discards it. Sending it to a matter queues the delivery job; nothing is sent
 * back to the sender.
 */

import type { EmailIntakeInbox, EmailIntakeInboxMessage } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { checkIntakeTarget } from "../requests/requests.service";
import { orgManager, type Actor } from "./emailIntake.access";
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

export async function listInbox(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakeInbox>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  const { data, error } = await db
    .from("email_intake_messages")
    .select("id, from_address, subject, received_at, sender_verified, failure_code")
    .eq("org_id", who.data.orgId)
    .eq("status", "pending")
    .order("received_at", { ascending: false })
    .limit(MAX_INBOX_LISTED);
  if (error) return internalFailure(error);
  const { count, error: countError } = await db
    .from("email_intake_messages")
    .select("id", { count: "exact", head: true })
    .eq("org_id", who.data.orgId)
    .eq("status", "delivering");
  if (countError) return internalFailure(countError);
  const messages = ((data ?? []) as Record<string, unknown>[]).map(
    (row): EmailIntakeInboxMessage => ({
      id: String(row.id),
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
  if (typeof actor.messageId !== "string" || !isUuid(actor.messageId)) return failure("not_found", NOT_FOUND);
  const body = actor.body as Record<string, unknown> | null;
  const matterId = body?.matter_id;
  const projectId = body?.project_id;
  if (typeof matterId !== "string" || !isUuid(matterId) || typeof projectId !== "string" || !isUuid(projectId))
    return failure("validation", "matter_id and project_id are required.", INVALID_MAILBOX_CODE);
  try {
    const target = await checkIntakeTarget(db, { matterId, projectId, userId: actor.userId, userEmail: actor.userEmail });
    if (!target.ok || target.data.organizationId !== who.data.orgId)
      return failure("unprocessable", "That matter cannot receive email requests.", MATTER_NOT_ELIGIBLE_CODE);
    const { data, error } = await db
      .from("email_intake_messages")
      .update({
        status: "delivering",
        matter_id: matterId,
        routed_by: "person",
        rule_id: null,
        acted_by: actor.userId,
        failure_code: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", actor.messageId)
      .eq("org_id", who.data.orgId)
      .eq("status", "pending")
      .select("id");
    if (error) return internalFailure(error);
    if (!data || data.length === 0) {
      const { data: exists, error: existsError } = await db
        .from("email_intake_messages")
        .select("id")
        .eq("id", actor.messageId)
        .eq("org_id", who.data.orgId)
        .maybeSingle();
      if (existsError) return internalFailure(existsError);
      return exists
        ? failure("conflict", "That message is no longer waiting for review.", MESSAGE_NOT_PENDING_CODE)
        : failure("not_found", NOT_FOUND);
    }
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "email_intake.message_assigned",
      surface: "organization",
      projectId,
      detail: { org_id: who.data.orgId, message_id: actor.messageId, matter_id: matterId },
    });
    await enqueueDelivery(db, actor.messageId);
    return ok({ queued: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Discards a waiting message: its sender and subject are deleted; the mailbox itself is not touched. */
export async function discardMessage(db: Db, actor: Actor & { messageId: unknown }): Promise<ServiceResult<{ discarded: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (typeof actor.messageId !== "string" || !isUuid(actor.messageId)) return failure("not_found", NOT_FOUND);
  try {
    const { data, error } = await db
      .from("email_intake_messages")
      .update({ status: "discarded", from_address: null, subject: null, acted_by: actor.userId, updated_at: new Date().toISOString() })
      .eq("id", actor.messageId)
      .eq("org_id", who.data.orgId)
      .eq("status", "pending")
      .select("id");
    if (error) return internalFailure(error);
    if (!data || data.length === 0) return failure("not_found", NOT_FOUND);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "email_intake.message_discarded",
      surface: "organization",
      detail: { org_id: who.data.orgId, message_id: actor.messageId },
    });
    return ok({ discarded: true });
  } catch (error) {
    return internalFailure(error);
  }
}
