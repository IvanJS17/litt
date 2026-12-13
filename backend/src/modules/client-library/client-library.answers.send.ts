/**
 * Getting an approved answer to the client's group (docs/client-library.md, «The lawyer's answer»; docs/whatsapp.md).
 *
 * The API never loads the WhatsApp library. Approving only QUEUES the answer: one row in the door's own outbox
 * (`whatsapp_donna_replies`, key `answer:<id>`), taken under the same per-group lock and counted in the same hourly bound as any
 * reply of the door. The WhatsApp worker then sends it through the door's `deliver` path, which asks again, right before the reply
 * is kept and right before every send, whether the matter is still open, the switch still on, the group still the matter's and the
 * asker still authorized (`answerSendBlocker` below is that one question, asked here too so the lawyer learns at once why an
 * answer would not go).
 *
 * An approved answer is the LAWYER's, not the assistant's: it is not counted in the assistant's monthly cap and it needs no model.
 * It does count in the group's hourly bound, because that bound protects the number.
 */

import { envInt } from "../../lib/runtimeConfig";
import type { Db } from "../../lib/supabase";
import { isAuthorizedClientSender } from "./client-library.people.read";
import { isWhatsappDoorOn } from "./client-library.whatsapp";
import type { AnswerNotSentReason } from "./client-library.answers.shared";

/** The most replies the door sends to one group in an hour: the same default, and the same setting, as the door's own replies. */
export const DEFAULT_GROUP_REPLIES_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

export type SendTarget = {
  matterId: string;
  projectId: string;
  orgId: string;
  groupJid: string;
  /** The W-3 hash of the person who asked; null when the question carries none. */
  senderHash: string | null;
};

type Authorized = (db: Db, projectId: string, senderHash: string, now: Date) => Promise<boolean>;

/**
 * Why a reply to this group may NOT be sent now, or null when it still may: the matter open (a private retainer, not archived or
 * closed), the switch on, the group still assigned to the matter, and the person who asked still authorized (not removed, not
 * expired). A check that cannot be made says no. Never throws.
 */
export async function answerSendBlocker(
  db: Db,
  target: SendTarget,
  now: Date,
  authorized: Authorized = isAuthorizedClientSender,
): Promise<AnswerNotSentReason | null> {
  try {
    const { data, error } = await db.from("matters").select("id, is_retainer, visibility, status").eq("id", target.matterId).maybeSingle();
    if (error) throw error;
    const matter = data as { is_retainer: boolean | null; visibility: string | null; status: string | null } | null;
    if (!matter || matter.is_retainer !== true || matter.visibility !== "private" || matter.status !== "open") return "matter_not_open";
    if (!(await isWhatsappDoorOn(db, target.matterId))) return "switch_off";
    const { data: group, error: groupError } = await db
      .from("whatsapp_groups")
      .select("project_id")
      .eq("org_id", target.orgId)
      .eq("group_jid", target.groupJid)
      .maybeSingle();
    if (groupError) throw groupError;
    if ((group as { project_id: string | null } | null)?.project_id !== target.projectId) return "group_unassigned";
    if (!target.senderHash) return "sender_unknown";
    if (!(await authorized(db, target.projectId, target.senderHash, now))) return "sender_not_authorized";
    return null;
  } catch {
    return "check_failed";
  }
}

export type AnswerEventInput = {
  matterId: string;
  requestId: string;
  answerId: string;
  action: "draft_saved" | "approved" | "sent" | "not_sent" | "piece_removed";
  actorUserId?: string | null;
  textSha256?: string;
  asPiece?: boolean;
  reason?: AnswerNotSentReason;
  waMessageId?: string;
  now?: Date;
};

const UNIQUE_VIOLATION = "23505";

/** One insert-only row of an answer's record. Returns false when the database already holds the one-per-answer row (a repeat). */
export async function recordAnswerEvent(db: Db, input: AnswerEventInput): Promise<boolean> {
  const { error } = await db.from("client_answer_events").insert({
    matter_id: input.matterId,
    request_id: input.requestId,
    answer_id: input.answerId,
    action: input.action,
    actor_user_id: input.actorUserId ?? null,
    text_sha256: input.textSha256 ?? null,
    as_piece: input.asPiece ?? null,
    reason: input.reason ?? null,
    wa_message_id: input.waMessageId ?? null,
    created_at: (input.now ?? new Date()).toISOString(),
  });
  if (error && (error as { code?: string }).code === UNIQUE_VIOLATION) return false;
  if (error) throw new Error("Client answer record failed", { cause: error });
  return true;
}

export type QueueInput = {
  answerId: string;
  matterId: string;
  projectId: string;
  orgId: string;
  request: { id: string; waGroupJid: string | null; waMessageId: string | null; senderHash: string | null };
  now: Date;
};

export type QueueOutcome = "queued" | "already" | { notSent: AnswerNotSentReason };

/**
 * Queues one approved answer for the group its question came from, once (the key is the answer's own). Nothing is queued, and
 * the reason is recorded, when the question has no WhatsApp message to answer, a check fails, or the group's hourly bound is
 * used. A queued answer is recorded as sent or not sent by the worker.
 */
export async function queueApprovedAnswer(db: Db, input: QueueInput): Promise<QueueOutcome> {
  const { request } = input;
  const base = { matterId: input.matterId, requestId: request.id, answerId: input.answerId, now: input.now };
  if (!request.waGroupJid || !request.waMessageId) {
    await recordAnswerEvent(db, { ...base, action: "not_sent", reason: "no_message" });
    return { notSent: "no_message" };
  }
  const blocked = await answerSendBlocker(
    db,
    { matterId: input.matterId, projectId: input.projectId, orgId: input.orgId, groupJid: request.waGroupJid, senderHash: request.senderHash },
    input.now,
  );
  if (blocked) {
    await recordAnswerEvent(db, { ...base, action: "not_sent", reason: blocked });
    return { notSent: blocked };
  }
  const { data, error } = await db.rpc("enqueue_client_answer_reply", {
    p_org_id: input.orgId,
    p_group_jid: request.waGroupJid,
    p_project_id: input.projectId,
    p_answer_id: input.answerId,
    p_since: new Date(input.now.getTime() - HOUR_MS).toISOString(),
    p_limit: envInt("WHATSAPP_DOOR_REPLIES_PER_HOUR", DEFAULT_GROUP_REPLIES_PER_HOUR),
    p_now: input.now.toISOString(),
  });
  if (error) throw new Error("Client answer queue failed", { cause: error });
  if (data === "bound") {
    await recordAnswerEvent(db, { ...base, action: "not_sent", reason: "hourly_bound" });
    return { notSent: "hourly_bound" };
  }
  return data === "queued" ? "queued" : "already";
}
