/**
 * The lawyer's answer to a «Consulta del cliente», written inside the request (docs/client-library.md, «The lawyer's answer»).
 *
 *   - `saveClientAnswerDraft`: the text is a DRAFT. It reaches nobody: no group, no assistant. One open draft per request.
 *   - `approveClientAnswer`: a lawyer confirms the exact text. The row is then frozen (text, hash, who, when, and whether it is
 *     also a piece of the library) and never changes again; a new answer is a new row. Only now is it queued for the client's
 *     group (client-library.answers.send.ts). Approving asks the second factor at the route, because it changes what the
 *     client can reach.
 *   - `retryClientAnswerSend`: queues an approved answer that was not sent, once more (the key is the answer's own, so it is
 *     never queued twice).
 *   - `removeClientAnswerPiece`: takes the answer out of the library (one insert-only row); what was sent stays sent.
 *
 * Who may write and approve: the same people who may mark a piece (`authorizeLibrary`, write): an owner or editor seat of an
 * open retainer matter who is not in training. Every call asks the server again.
 */

import type { ClientLibraryAnswerRemoveResult, ClientRequestAnswers } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeLibrary, type LibraryAccess } from "./client-library.access";
import { answersViewAfterWrite, loadAnswerRequest, ANSWER_COLUMNS, type AnswerRequest, type AnswerRow } from "./client-library.answers.read";
import { queueApprovedAnswer, recordAnswerEvent } from "./client-library.answers.send";
import {
  answerTextHash,
  answerTitleOf,
  checkAnswerText,
  CLIENT_ANSWER_ALREADY_APPROVED_CODE,
} from "./client-library.answers.shared";
import { loadAssistantScope } from "./client-library.assistant.scope";
import { isRecord, type ClientLibraryActor } from "./client-library.shared";

const NOT_FOUND = "Not found";
const UNIQUE_VIOLATION = "23505";

type WriteActor = ClientLibraryActor & { requestId: unknown };

/** The caller's write access to the library and the request they answer, or why not. */
async function writableRequest(db: Db, actor: WriteActor): Promise<ServiceResult<{ access: LibraryAccess; request: AnswerRequest }>> {
  const access = await authorizeLibrary(db, actor, { write: true });
  if (!access.ok) return access;
  const request = await loadAnswerRequest(db, access.data.matterId, actor.requestId);
  if (!request.ok) return request;
  return ok({ access: access.data, request: request.data });
}

async function loadAnswer(db: Db, requestId: string, answerId: unknown): Promise<AnswerRow | null> {
  if (typeof answerId !== "string" || !isUuid(answerId)) return null;
  const { data, error } = await db.from("client_answers").select(ANSWER_COLUMNS).eq("id", answerId).eq("request_id", requestId).maybeSingle();
  if (error) throw new Error("Client answer read failed", { cause: error });
  return (data as AnswerRow | null) ?? null;
}

const alreadyApproved = () =>
  failure("conflict", "This answer was already approved and can no longer change.", CLIENT_ANSWER_ALREADY_APPROVED_CODE);

/** Saves the text as the request's open draft (one per request). Nothing leaves LiTT. */
export async function saveClientAnswerDraft(
  db: Db,
  actor: WriteActor & { body: unknown },
  now: Date = new Date(),
): Promise<ServiceResult<ClientRequestAnswers>> {
  try {
    const target = await writableRequest(db, actor);
    if (!target.ok) return target;
    const { access, request } = target.data;
    const checked = checkAnswerText(isRecord(actor.body) ? actor.body.body : undefined);
    if (!checked.ok) return failure("validation", checked.detail, checked.code);

    const { data: open, error: openError } = await db
      .from("client_answers")
      .select(ANSWER_COLUMNS)
      .eq("request_id", request.id)
      .is("approved_at", null)
      .maybeSingle();
    if (openError) return internalFailure(openError);
    let draft = open as AnswerRow | null;
    if (draft?.body === checked.text) return ok(await answersViewAfterWrite(db, access, request));

    if (draft) {
      const { data, error } = await db
        .from("client_answers")
        .update({ body: checked.text, updated_by: actor.userId, updated_at: now.toISOString() })
        .eq("id", draft.id)
        .is("approved_at", null)
        .select("id");
      if (error) return internalFailure(error);
      // Approved by someone else while this was typed: the text is frozen and this one is not saved.
      if (((data ?? []) as unknown[]).length === 0) return alreadyApproved();
    } else {
      const { data, error } = await db
        .from("client_answers")
        .insert({
          matter_id: access.matterId,
          request_id: request.id,
          body: checked.text,
          created_by: actor.userId,
          updated_by: actor.userId,
          created_at: now.toISOString(),
          updated_at: now.toISOString(),
        })
        .select("id")
        .single();
      if (error && (error as { code?: string }).code === UNIQUE_VIOLATION) return failure("conflict", "Another draft was saved first. Read the request again.", "client_answer_draft_exists");
      if (error || !data) return internalFailure(error);
      draft = { id: (data as { id: string }).id } as AnswerRow;
    }
    await recordAnswerEvent(db, {
      matterId: access.matterId,
      requestId: request.id,
      answerId: draft.id,
      action: "draft_saved",
      actorUserId: actor.userId,
      textSha256: answerTextHash(checked.text),
      now,
    });
    return ok(await answersViewAfterWrite(db, access, request));
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Approves the exact text, freezes it, and queues it for the client's group. Approving what is already approved with the same
 * text changes nothing and only tries the queue again (the queue is keyed by the answer, so it never holds two). `saveAsPiece`
 * also makes it a «para el cliente» piece (default: no).
 */
export async function approveClientAnswer(
  db: Db,
  actor: WriteActor & { answerId: unknown; body: unknown },
  now: Date = new Date(),
): Promise<ServiceResult<ClientRequestAnswers>> {
  try {
    const target = await writableRequest(db, actor);
    if (!target.ok) return target;
    const { access, request } = target.data;
    const body = isRecord(actor.body) ? actor.body : {};
    const checked = checkAnswerText(body.body);
    if (!checked.ok) return failure("validation", checked.detail, checked.code);
    if (body.save_as_piece !== undefined && typeof body.save_as_piece !== "boolean")
      return failure("validation", "save_as_piece must be true or false.");
    const asPiece = body.save_as_piece === true;
    const hash = answerTextHash(checked.text);

    const answer = await loadAnswer(db, request.id, actor.answerId);
    if (!answer) return failure("not_found", NOT_FOUND);
    if (answer.approved_at !== null) {
      // The very text, approved already: a repeat of the same click. Anything else can never be approved over it.
      if (answer.text_sha256 !== hash) return alreadyApproved();
    } else {
      const { data, error } = await db
        .from("client_answers")
        .update({
          body: checked.text,
          updated_by: actor.userId,
          updated_at: now.toISOString(),
          approved_by: actor.userId,
          approved_at: now.toISOString(),
          text_sha256: hash,
          title: answerTitleOf(request.question) || "—",
          as_piece: asPiece,
        })
        .eq("id", answer.id)
        .is("approved_at", null)
        .select("id");
      if (error) return internalFailure(error);
      if (((data ?? []) as unknown[]).length === 0) return alreadyApproved();
      await recordAnswerEvent(db, {
        matterId: access.matterId,
        requestId: request.id,
        answerId: answer.id,
        action: "approved",
        actorUserId: actor.userId,
        textSha256: hash,
        asPiece,
        now,
      });
    }
    await queueFor(db, access, request, answer.id, now);
    return ok(await answersViewAfterWrite(db, access, request));
  } catch (error) {
    return internalFailure(error);
  }
}

async function queueFor(db: Db, access: LibraryAccess, request: AnswerRequest, answerId: string, now: Date) {
  const scope = await loadAssistantScope(db, access.projectId);
  if (!scope) throw new Error("Client answer has no retainer matter");
  return queueApprovedAnswer(db, { answerId, matterId: access.matterId, projectId: access.projectId, orgId: scope.orgId, request: toQueueRequest(request), now });
}

const toQueueRequest = (request: AnswerRequest) => ({
  id: request.id,
  waGroupJid: request.waGroupJid,
  waMessageId: request.waMessageId,
  senderHash: request.senderHash,
});

/** Queues an approved answer that was not sent, again. An answer that is queued or sent changes nothing. */
export async function retryClientAnswerSend(
  db: Db,
  actor: WriteActor & { answerId: unknown },
  now: Date = new Date(),
): Promise<ServiceResult<ClientRequestAnswers>> {
  try {
    const target = await writableRequest(db, actor);
    if (!target.ok) return target;
    const { access, request } = target.data;
    const answer = await loadAnswer(db, request.id, actor.answerId);
    if (!answer || answer.approved_at === null) return failure("not_found", NOT_FOUND);
    await queueFor(db, access, request, answer.id, now);
    return ok(await answersViewAfterWrite(db, access, request));
  } catch (error) {
    return internalFailure(error);
  }
}

/** Removes an answer from the library (it stops being cited at once). One insert-only row; the answer itself and what was sent stay. */
export async function removeClientAnswerPiece(
  db: Db,
  actor: ClientLibraryActor & { answerId: unknown },
  now: Date = new Date(),
): Promise<ServiceResult<ClientLibraryAnswerRemoveResult>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const { answerId } = actor;
    if (typeof answerId !== "string" || !isUuid(answerId)) return failure("not_found", NOT_FOUND);
    const { data, error } = await db
      .from("client_answers")
      .select("id, matter_id, request_id, approved_at, as_piece")
      .eq("id", answerId)
      .eq("matter_id", access.data.matterId)
      .maybeSingle();
    if (error) return internalFailure(error);
    const row = data as { id: string; request_id: string; approved_at: string | null; as_piece: boolean } | null;
    if (!row || row.approved_at === null || row.as_piece !== true) return failure("not_found", NOT_FOUND);
    // Taken out already: nothing new is recorded (and the database refuses a second removal row of the same answer).
    const { data: earlier, error: earlierError } = await db
      .from("client_answer_events")
      .select("id")
      .eq("answer_id", row.id)
      .eq("action", "piece_removed")
      .limit(1);
    if (earlierError) return internalFailure(earlierError);
    if (((earlier ?? []) as unknown[]).length > 0) return ok({ answer_id: row.id, removed: true, changed: false });
    const changed = await recordAnswerEvent(db, {
      matterId: access.data.matterId,
      requestId: row.request_id,
      answerId: row.id,
      action: "piece_removed",
      actorUserId: actor.userId,
      now,
    });
    return ok({ answer_id: row.id, removed: true, changed });
  } catch (error) {
    return internalFailure(error);
  }
}
