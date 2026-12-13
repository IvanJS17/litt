/**
 * Vocabulary of the lawyer's answer to a «Consulta del cliente» (docs/client-library.md, «The lawyer's answer»). Pure: nothing
 * here reads a database or sends anything.
 *
 * An answer is the text a lawyer wrote in the request. It is a draft until a lawyer approves it; approving freezes the text and
 * states its hash, and only then can anything go to the client's group. The text is sent exactly as written, as text only.
 */

import crypto from "node:crypto";
import { DOOR_REPLY_MAX_CHARS } from "./client-library.assistant.shared";

/** The most characters of an answer: what one reply to the group can hold. Counted in code points, like the database does. */
export const CLIENT_ANSWER_MAX_CHARS = DOOR_REPLY_MAX_CHARS;
/** The most characters of the title of an answer (the client's question, shortened). */
export const CLIENT_ANSWER_TITLE_MAX_CHARS = 200;

export const CLIENT_ANSWER_TEXT_REQUIRED_CODE = "client_answer_text_required";
export const CLIENT_ANSWER_TEXT_TOO_LONG_CODE = "client_answer_text_too_long";
/** The request is not a question of the client handed over by the assistant (409). */
export const CLIENT_ANSWER_NOT_CLIENT_REQUEST_CODE = "client_answer_not_client_request";
/** The answer was approved already with other text; it can never change (409). */
export const CLIENT_ANSWER_ALREADY_APPROVED_CODE = "client_answer_already_approved";

/** Why an approved answer was not sent to the group. The lawyer is shown it. */
export type AnswerNotSentReason =
  | "no_message"
  | "matter_not_open"
  | "switch_off"
  | "group_unassigned"
  | "sender_not_authorized"
  | "sender_unknown"
  | "hourly_bound"
  | "send_failed"
  | "check_failed";

export type AnswerEventAction = "draft_saved" | "approved" | "sent" | "not_sent" | "piece_removed";

/** The hash of an answer's text, as the database checks it when the answer is approved. */
export function answerTextHash(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** The title of an answer: the client's question as one line, cut to the maximum. */
export function answerTitleOf(question: string): string {
  const points = [...question.replace(/\s+/g, " ").trim()];
  const cut = points.slice(0, CLIENT_ANSWER_TITLE_MAX_CHARS - 1).join("").trim();
  return points.length > CLIENT_ANSWER_TITLE_MAX_CHARS - 1 ? `${cut}…` : cut;
}

/** The text of an answer as given: kept exactly, only checked (not empty, not longer than one reply to the group). */
export function checkAnswerText(value: unknown): { ok: true; text: string } | { ok: false; code: string; detail: string } {
  if (typeof value !== "string" || value.trim() === "")
    return { ok: false, code: CLIENT_ANSWER_TEXT_REQUIRED_CODE, detail: "Write the answer for the client." };
  // Bounded before it is counted: the check costs in proportion to the limit, not to what was sent.
  if (value.length > 2 * CLIENT_ANSWER_MAX_CHARS || [...value].length > CLIENT_ANSWER_MAX_CHARS)
    return { ok: false, code: CLIENT_ANSWER_TEXT_TOO_LONG_CODE, detail: `The answer is longer than ${CLIENT_ANSWER_MAX_CHARS} characters.` };
  return { ok: true, text: value };
}
