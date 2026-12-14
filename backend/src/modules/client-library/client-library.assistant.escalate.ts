/**
 * What happens when the client's assistant hands a question to the lawyer (docs/client-library.md, "Escalation").
 *
 * An answer from the library creates nothing. Only an escalation does, and only from the client's own door: ONE request
 * of the retainer, through the same path the email and WhatsApp intakes use (`createIntakeRequest`), so it is a request
 * like any other: it belongs to the matter, shows in its list, and counts toward the cap and the report. It carries the
 * client's question (internal content: the assistant never reads requests), why it was handed over, and whether it
 * looked urgent. The lawyer's test door («Probar como cliente») creates nothing and only says what would happen.
 *
 * A retried message creates no second request: the request is keyed by the door and the message.
 *
 * The client is always told the SAME fixed phrase, whatever the reason and however urgent the question looked (urgency is only a
 * flag on the request): «No tengo una respuesta aprobada para eso. Lo turno al abogado.» It never says when. What the client gets
 * afterwards is the answer a lawyer writes in the request and APPROVES (client-library.answers.*). To make that possible the
 * request keeps the id of the WhatsApp group and of the message of the client (ids only, never a number).
 */

import crypto from "node:crypto";
import { createIntakeRequest } from "../requests/requests.service";
import type { Db } from "../../lib/supabase";
import { loadAssistantScope } from "./client-library.assistant.scope";
import {
  escalationClientReply,
  QUESTION_MAX_CHARS,
  type AssistantDoor,
  type EscalationReason,
  type ReplyLocale,
} from "./client-library.assistant.shared";

/**
 * The request for the lawyers was refused for a reason of the matter, not of the system: the person the work is done for can no longer
 * write in it (or it stopped being a private retainer) between the door's check and this write. A door that has a way to tell the client
 * (the portal) catches this and answers «unavailable»; a failure of the system is not this error.
 */
export class EscalationRefusedError extends Error {
  constructor(readonly refusal: string) {
    super("Client escalation request refused");
    this.name = "EscalationRefusedError";
  }
}

export type EscalationSender = { userId: string; userEmail?: string | null };

export type EscalateClientQuestionInput = {
  db: Db;
  projectId: string;
  question: string;
  reason: EscalationReason;
  urgent: boolean;
  door: AssistantDoor;
  /** The member the work is done for (the request is made in their name and they must still be able to write in the matter). */
  sender: EscalationSender;
  /** The client's message, as its door names it. Required for the client's own door: it is what makes a retry harmless. */
  messageId?: string;
  /** The W-3 hash of the person who asked (WhatsApp door); kept on the request so its detail can say who. */
  senderHash?: string;
  /** The WhatsApp group the message came from (its id), kept with the message id so a lawyer's approved answer can quote it. */
  groupJid?: string;
  locale?: ReplyLocale;
  now?: Date;
};

export type EscalationOutcome = {
  /** The request created, or the one a retried message had already created; null when the door creates none. */
  requestId: string | null;
  /** True when this call made the request. */
  created: boolean;
  /** The one fixed phrase the client gets. */
  reply: string;
};

const TITLE_QUESTION_CHARS = 90;
export const ESCALATION_TITLE_PREFIX = "Pregunta del cliente · ";

/** One request per door and message: the same message asked twice finds the request it made. At most 100 characters. */
export function escalationIntakeKey(door: AssistantDoor, messageId: string): string {
  return `client_donna:${door}:${crypto.createHash("sha256").update(messageId, "utf8").digest("hex")}`;
}

/** A request's title is one line: the first words of the question. */
function titleOf(question: string): string {
  const oneLine = [...question.replace(/\s+/g, " ").trim()];
  const cut = oneLine.slice(0, TITLE_QUESTION_CHARS).join("");
  return `${ESCALATION_TITLE_PREFIX}${cut}${oneLine.length > TITLE_QUESTION_CHARS ? "…" : ""}`;
}

export async function escalateClientQuestion(input: EscalateClientQuestionInput): Promise<EscalationOutcome> {
  const reply = escalationClientReply(input.locale);
  // The lawyer's test creates nothing: the client would be told the phrase and a request would be made.
  if (input.door === "prueba") return { requestId: null, created: false, reply };

  const messageId = typeof input.messageId === "string" ? input.messageId : "";
  if (messageId === "") throw new Error("Client escalation needs the message it answers");
  const scope = await loadAssistantScope(input.db, input.projectId);
  if (!scope) throw new Error("Client escalation has no retainer matter");
  const text = [...input.question.trim()].slice(0, QUESTION_MAX_CHARS).join("");
  if (text === "") throw new Error("Client escalation has no question");

  const made = await createIntakeRequest(input.db, {
    matterId: scope.matterId,
    projectId: input.projectId,
    userId: input.sender.userId,
    userEmail: input.sender.userEmail ?? null,
    title: titleOf(text),
    receivedOn: (input.now ?? new Date()).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" }),
    via: "client_donna",
    intakeKey: escalationIntakeKey(input.door, messageId),
    clientQuestion: {
      text,
      reason: input.reason,
      urgent: input.urgent,
      ...(input.senderHash ? { senderHash: input.senderHash } : {}),
      // The ids go together or not at all (a column check says so); a longer id than the column holds is not kept.
      ...(input.door === "whatsapp" && input.groupJid && input.groupJid.length <= 128 && messageId.length <= 128
        ? { waGroupJid: input.groupJid, waMessageId: messageId }
        : {}),
    },
  });
  // A request that cannot be made is not hidden behind the phrase: the client must not be told the lawyer has it.
  if (!made.ok) {
    if (made.kind !== "error") throw new EscalationRefusedError(made.kind);
    throw new Error("Client escalation request failed", { cause: made });
  }
  return { requestId: made.data.requestId, created: made.data.existing !== true, reply };
}
