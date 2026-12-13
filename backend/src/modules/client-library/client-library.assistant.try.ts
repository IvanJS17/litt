/**
 * «Probar como cliente»: a lawyer of a retainer matter asks the client's assistant a question and sees what the
 * client would get. Who may: the owner or editor seat of an open retainer matter, a person who is not in training
 * (the same access as marking a piece). Nothing is sent and no request is created; the question and its result are
 * one insert-only row (`client_assistant_events`).
 */

import type { ClientAssistantResult } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeLibrary } from "./client-library.access";
import { answerClientQuestion, type AssistantDeps } from "./client-library.assistant";
import {
  CLIENT_QUESTION_REQUIRED_CODE,
  CLIENT_QUESTION_TOO_LONG_CODE,
  escalationClientReply,
  QUESTION_MAX_CHARS,
  type AssistantResult,
} from "./client-library.assistant.shared";
import { isRecord, type ClientLibraryActor } from "./client-library.shared";

const toWire = (result: AssistantResult): ClientAssistantResult =>
  result.kind === "answered"
    ? {
        kind: "answered",
        text: result.text,
        urgent: result.urgent,
        citations: result.citations.map((one) =>
          one.kind === "answer"
            ? { kind: "answer" as const, answer_id: one.answerId, title: one.title, approved_at: one.approvedAt }
            : { document_id: one.documentId, version_id: one.versionId, title: one.title, version_number: one.versionNumber },
        ),
      }
    : {
        kind: "escalated",
        reason: result.reason,
        urgent: result.urgent,
        ...(result.keyIssue ? { key_issue: result.keyIssue } : {}),
        // What the client would be told. «Probar como cliente» only shows it: no request is made.
        client_reply: escalationClientReply(),
      };

export async function tryClientAssistant(
  db: Db,
  actor: ClientLibraryActor & { body: unknown },
  deps: AssistantDeps = {},
): Promise<ServiceResult<ClientAssistantResult>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const question = isRecord(actor.body) ? actor.body.question : undefined;
    if (typeof question !== "string" || question.trim() === "")
      return failure("validation", "Write the question to ask.", CLIENT_QUESTION_REQUIRED_CODE);
    if ([...question.trim()].length > QUESTION_MAX_CHARS)
      return failure("validation", `The question is longer than ${QUESTION_MAX_CHARS} characters.`, CLIENT_QUESTION_TOO_LONG_CODE);
    const result = await answerClientQuestion(
      {
        db,
        projectId: access.data.projectId,
        question,
        door: "prueba",
        askedBy: { userId: actor.userId, userEmail: actor.userEmail ?? null },
      },
      deps,
    );
    return ok(toWire(result));
  } catch (error) {
    return internalFailure(error);
  }
}
