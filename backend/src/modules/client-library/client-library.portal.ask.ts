/**
 * A client asks Donna through the portal (docs/client-accounts.md, C7-5): `POST /client/questions`. It is the SAME core as the lawyer's
 * test and the WhatsApp group (`answerClientQuestion`, door `portal`): the pieces, the monthly cap, the escalation and the record are
 * not written again here. What is the portal's own:
 *
 *   - who it acts for: the lawyer who created the client's account (`accounts.created_by`), as WhatsApp acts for whoever assigned the
 *     group. Before the core runs it asks, the way the WhatsApp door does, whether that person can still write in the matter
 *     (`checkIntakeTarget`). The portal has no W-3 to hand the message back to, and an escalation needs that same person's access, so
 *     when they cannot: no model, no request, nothing counts toward the cap; the question IS recorded (door `portal`, the account,
 *     `escalated`, `unavailable`, the question and what was sent) so the matter's team sees it under «Conversaciones con Donna», and the
 *     client is told, with a fixed phrase that does NOT say it was passed on, to contact the firm;
 *   - one question per send: the browser's `client_message_id`, scoped to the account, is the escalation's message id, so a retried
 *     send makes ONE request;
 *   - what leaves: only the text the record keeps as sent, and the pieces it rests on. Never a reason, a request, a person of the
 *     firm, a model or a provider's error.
 */

import crypto from "node:crypto";
import type { ClientPortalAnswer, ClientPortalCitation } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { checkIntakeTarget } from "../requests/requests.service";
import { answerClientQuestion, type AssistantDeps } from "./client-library.assistant";
import { EscalationRefusedError } from "./client-library.assistant.escalate";
import {
  boundedQuestion,
  CLIENT_QUESTION_REQUIRED_CODE,
  CLIENT_QUESTION_TOO_LONG_CODE,
  escalationClientReply,
  portalUnavailableReply,
  QUESTION_MAX_CHARS,
  recordedText,
  type AssistantCitation,
  type ClientAccountDoor,
  type ReplyLocale,
} from "./client-library.assistant.shared";
import { findRecordedSend } from "./client-library.portal.read";
import { CLIENT_MESSAGE_ID_INVALID_CODE, loadPortalContext, type PortalContext } from "./client-library.portal.shared";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const UNIQUE_VIOLATION = "23505";

const localeOf = (value: unknown): ReplyLocale => (value === "en-US" ? "en-US" : "es-MX");

export function citationOfPortal(one: AssistantCitation): ClientPortalCitation {
  return one.kind === "answer"
    ? { kind: "answer", piece_id: one.answerId, title: one.title, approved_at: one.approvedAt }
    : { kind: "document", piece_id: one.documentId, title: one.title, version_number: one.versionNumber };
}

/**
 * The question's record when the person Donna acts for can no longer reach the matter: the same insert-only row any result has, with no
 * request and no reservation (so it never counts toward the cap). Written before the client is told. THROWS when it cannot be written.
 */
async function recordUnavailable(db: Db, context: PortalContext, door: ClientAccountDoor, question: string, answerText: string, clientMessageId: string, now: Date): Promise<void> {
  const { error } = await db.from("client_assistant_events").insert({
    id: crypto.randomUUID(),
    matter_id: context.matterId,
    door,
    client_account_id: context.accountId,
    client_message_id: clientMessageId,
    asked_by_user_id: context.actorUserId,
    result: "escalated",
    reason: "unavailable",
    urgent: false,
    cited: [],
    request_id: null,
    question_sha256: crypto.createHash("sha256").update(question, "utf8").digest("hex"),
    question_chars: [...question].length,
    recorded_texts: true,
    question_text: recordedText(question),
    answer_text: recordedText(answerText),
    created_at: now.toISOString(),
  });
  if (error) throw new Error("Client assistant record failed", { cause: error });
}

/** The record of this send was refused as a second one: a send of the same message finished first (the account's unique message id). */
const isRepeatedSend = (error: unknown): boolean => {
  const cause = error instanceof Error ? error.cause : undefined;
  return typeof cause === "object" && cause !== null && (cause as { code?: unknown }).code === UNIQUE_VIOLATION;
};

export async function askDonnaAsClient(
  db: Db,
  input: { accountId: string; question: unknown; clientMessageId: unknown; locale?: unknown; now?: Date; /** The door the question came through: the portal (default) or the client's own MCP (C7-6). The same core either way. */ door?: ClientAccountDoor },
  deps: AssistantDeps = {},
): Promise<ServiceResult<ClientPortalAnswer>> {
  try {
    const now = input.now ?? new Date();
    const door: ClientAccountDoor = input.door ?? "portal";
    if (typeof input.clientMessageId !== "string" || !UUID_V4.test(input.clientMessageId))
      return failure("validation", "client_message_id must be a UUID.", CLIENT_MESSAGE_ID_INVALID_CODE);
    if (typeof input.question !== "string" || input.question.trim() === "")
      return failure("validation", "Write the question to ask.", CLIENT_QUESTION_REQUIRED_CODE);
    if ([...input.question.trim()].length > QUESTION_MAX_CHARS)
      return failure("validation", `The question is longer than ${QUESTION_MAX_CHARS} characters.`, CLIENT_QUESTION_TOO_LONG_CODE);
    const locale = localeOf(input.locale);
    const question = boundedQuestion(input.question);

    const context = await loadPortalContext(db, input.accountId, now);
    if (!context) return failure("not_found", "Not found");

    // A send that already has its record (the browser's message id is the account's own) is answered from it: the same text and pieces,
    // no model, no place of the cap, no second record.
    const clientMessageId = input.clientMessageId.toLowerCase();
    const recorded = await findRecordedSend(db, context, clientMessageId);
    if (recorded) return ok(recorded);

    const unavailable = async (): Promise<ServiceResult<ClientPortalAnswer>> => {
      const text = portalUnavailableReply(locale);
      try {
        await recordUnavailable(db, context, door, question, text, clientMessageId, now);
      } catch (error) {
        // Two identical sends racing in this path: the one that finished first wrote the record, and it is the one told (never a 500).
        if (!isRepeatedSend(error)) throw error;
        const raced = await findRecordedSend(db, context, clientMessageId);
        if (!raced) throw error;
        return ok(raced);
      }
      return ok({ result: "unavailable", text, citations: [] });
    };

    const access = await checkIntakeTarget(db, { matterId: context.matterId, projectId: context.projectId, userId: context.actorUserId });
    if (!access.ok) {
      if (access.kind === "error") throw access.error;
      return unavailable();
    }

    let result: Awaited<ReturnType<typeof answerClientQuestion>>;
    try {
      result = await answerClientQuestion(
        {
          db,
          projectId: context.projectId,
          question,
          door,
          askedBy: { userId: context.actorUserId },
          // One request per send, scoped to the account: the same browser message id of another person never meets this one.
          messageId: `${context.accountId}:${clientMessageId}`,
          clientAccountId: context.accountId,
          clientMessageId,
          locale,
          now,
        },
        deps,
      );
    } catch (error) {
      // The person Donna acts for lost the matter's write between the check above and the request for the lawyers: the same way out as a
      // person who cannot reach it at the check (a record and the fixed phrase), never a 500.
      if (error instanceof EscalationRefusedError) return unavailable();
      // A send of the same message that finished first wrote the record: it is the one told.
      if (isRepeatedSend(error)) {
        const raced = await findRecordedSend(db, context, clientMessageId);
        if (raced) return ok(raced);
      }
      throw error;
    }
    if (result.kind === "answered") return ok({ result: "answered", text: result.text, citations: result.citations.map(citationOfPortal) });
    // The matter went away between the checks: nothing was recorded on it and nothing was handed over, so nothing is claimed.
    if (!result.eventId) return ok({ result: "unavailable", text: portalUnavailableReply(locale), citations: [] });
    return ok({ result: "escalated", text: escalationClientReply(locale), citations: [] });
  } catch (error) {
    return internalFailure(error);
  }
}
