/**
 * Sending the answers a lawyer approved (docs/whatsapp.md, «The lawyer's answer to the group»). Runs in the WhatsApp worker, the
 * only process that holds the connection: the API only queues an approved answer, as one `reserved` row of the door's outbox
 * (`whatsapp_donna_replies`, key `answer:<id>`, taken under the group's lock and counted in its hourly bound).
 *
 * Each pass takes the waiting rows of the firms this process is connected for and hands every one to the door's own `deliver`
 * (`DonnaDoor.deliverApproved`): the matter still open, the switch still on, the group still the matter's and the person who asked
 * still authorized are asked again right before the reply is kept and right before every send, a failed send is tried a bounded
 * number of times, and the outcome is written on the row. The text is the frozen text of the approved answer, sent verbatim
 * as text, quoting the client's message. No model is asked. What happened (sent with its WhatsApp id, or not sent and why) is
 * one insert-only row of the answer's record.
 *
 * A row is taken once: `deliver` moves it from `reserved` to `pending` in one conditional update, so two passes cannot both send it,
 * and a process that dies after taking it leaves a row nobody takes again (the sweep gives up on it; the lawyer sends again).
 */

import { AppError } from "../../lib/appError";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { recordAnswerEvent, type AnswerNotSentReason } from "../client-library/client-library.service";
import type { DonnaDoor } from "./whatsapp.door";

/** How many waiting answers one pass takes. */
const PASS_LIMIT = 20;

export type AnswerSockets = {
  /** Whether this process holds a connected socket for the firm now. */
  canSend(orgId: string): boolean;
  /** Sends text to the group quoting the message with that id (its text as the quote). Returns the id of the sent message. */
  send(orgId: string, groupJid: string, text: string, quoted: { id: string; text: string }): Promise<string | null>;
};

export type AnswerOutboxDeps = { db: Db; door: DonnaDoor; sockets: AnswerSockets; now?: () => Date };

type Waiting = { id: string; org_id: string; group_jid: string; project_id: string; wa_message_id: string; answer_id: string };
type AnswerRow = { id: string; matter_id: string; request_id: string; body: string; approved_by: string | null; approved_at: string | null };
type RequestRow = { client_question: string | null; client_wa_group_jid: string | null; client_wa_message_id: string | null; client_sender_hash: string | null };

const NOT_SENT: readonly AnswerNotSentReason[] = ["matter_not_open", "switch_off", "group_unassigned", "sender_not_authorized", "sender_unknown", "check_failed"];

export function createAnswerOutbox(deps: AnswerOutboxDeps) {
  const now = deps.now ?? (() => new Date());

  async function one(row: Waiting): Promise<boolean> {
    const { data: answerData, error: answerError } = await deps.db
      .from("client_answers")
      .select("id, matter_id, request_id, body, approved_by, approved_at")
      .eq("id", row.answer_id)
      .maybeSingle();
    if (answerError) throw answerError;
    const answer = answerData as AnswerRow | null;
    // Only an approved answer is ever sent; a row without one (it cannot happen through the API) waits for the sweep.
    if (!answer || answer.approved_at === null || !answer.approved_by) return false;
    const { data: requestData, error: requestError } = await deps.db
      .from("matter_requests")
      .select("client_question, client_wa_group_jid, client_wa_message_id, client_sender_hash")
      .eq("id", answer.request_id)
      .eq("matter_id", answer.matter_id)
      .maybeSingle();
    if (requestError) throw requestError;
    const request = requestData as RequestRow | null;
    const quotedId = request?.client_wa_message_id ?? null;
    // The group and the message are the question's own: the row must name that very group.
    if (!request || !quotedId || request.client_wa_group_jid !== row.group_jid) return false;

    const outcome = await deps.door.deliverApproved(
      {
        orgId: row.org_id,
        groupJid: row.group_jid,
        projectId: row.project_id,
        matterId: answer.matter_id,
        askedBy: answer.approved_by,
        senderHash: request.client_sender_hash ?? "",
        waMessageId: row.wa_message_id,
      },
      { reply: (text) => deps.sockets.send(row.org_id, row.group_jid, text, { id: quotedId, text: request.client_question ?? "" }) },
      answer.body,
    );
    const base = { matterId: answer.matter_id, requestId: answer.request_id, answerId: answer.id, now: now() };
    if (outcome.status === "sent") await recordAnswerEvent(deps.db, { ...base, action: "sent", waMessageId: outcome.sentId.slice(0, 128) });
    else if (outcome.status === "blocked") {
      const reason = (NOT_SENT as readonly string[]).includes(outcome.reason) ? (outcome.reason as AnswerNotSentReason) : "check_failed";
      await recordAnswerEvent(deps.db, { ...base, action: "not_sent", reason });
    } else if (outcome.status === "failed") await recordAnswerEvent(deps.db, { ...base, action: "not_sent", reason: "send_failed" });
    return outcome.status !== "lost";
  }

  return {
    /** One pass. Returns how many answers were handled. Never throws. */
    async tick(): Promise<number> {
      let handled = 0;
      try {
        const { data, error } = await deps.db
          .from("whatsapp_donna_replies")
          .select("id, org_id, group_jid, project_id, wa_message_id, answer_id")
          .eq("status", "reserved")
          .not("answer_id", "is", null)
          .order("created_at", { ascending: true })
          .limit(PASS_LIMIT);
        if (error) throw error;
        for (const row of (data ?? []) as Waiting[]) {
          if (!deps.sockets.canSend(row.org_id)) continue;
          try {
            if (await one(row)) handled += 1;
          } catch (error) {
            reportError(new AppError("whatsapp.answer_failed", "[whatsapp] an approved answer could not be handled", { cause: error }), { tags: { operation: "whatsapp.answers" } });
          }
        }
      } catch (error) {
        reportError(new AppError("whatsapp.answers_pass_failed", "[whatsapp] the approved answers could not be read", { cause: error }), { tags: { operation: "whatsapp.answers" } });
      }
      return handled;
    },
  };
}
