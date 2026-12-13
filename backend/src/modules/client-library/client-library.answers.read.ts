/**
 * Reading the lawyer's answers (docs/client-library.md, «The lawyer's answer»): what a request shows (the draft, the approved
 * answers and what became of each), the answers saved as «para el cliente» pieces of the library, and the same pieces as the
 * client's assistant reads them.
 *
 * The record is insert-only and the approved text is frozen, so what counts NOW is derived when it is read: a piece counts
 * while its answer was approved with `as_piece` and no `piece_removed` row follows, in a matter that is not archived.
 * Who may read a piece (rule 2): an answer is NOT derived from documents, so `keepReadableDerived` has nothing to check; what
 * stands in its place is the matter itself: the reader must be an active member of the matter (the same seat the library asks
 * for a read), checked every time the pieces are read.
 */

import type { ClientLibraryAnswer, ClientRequestAnswers, ClientRequestAnswer, ClientRequestAnswerDelivery } from "@mike/contracts";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember } from "../matters/matters.service";
import { authorizeLibrary, type LibraryAccess } from "./client-library.access";
import { CLIENT_ANSWER_NOT_CLIENT_REQUEST_CODE, type AnswerNotSentReason } from "./client-library.answers.shared";
import { namesOf } from "./client-library.names";
import { CLIENT_LIBRARY_NOT_RETAINER_CODE, type ClientLibraryActor } from "./client-library.shared";

const NOT_FOUND = "Not found";

export type AnswerRow = {
  id: string;
  matter_id: string;
  request_id: string;
  body: string;
  created_at: string;
  updated_at: string;
  approved_by: string | null;
  approved_at: string | null;
  text_sha256: string | null;
  title: string | null;
  as_piece: boolean;
};
export const ANSWER_COLUMNS = "id, matter_id, request_id, body, created_at, updated_at, approved_by, approved_at, text_sha256, title, as_piece";

type EventRow = { seq: number; answer_id: string; action: string; reason: string | null; wa_message_id: string | null; created_at: string };
type OutboxRow = { answer_id: string; status: string; sent_wa_message_id: string | null; updated_at: string };

/** The request a question of the client made, as the answer needs it. */
export type AnswerRequest = {
  id: string;
  matterId: string;
  question: string;
  waGroupJid: string | null;
  waMessageId: string | null;
  senderHash: string | null;
};

/** The request, when it is a question of the client handed over by the assistant in this matter; else a failure. */
export async function loadAnswerRequest(db: Db, matterId: string, requestId: unknown): Promise<ServiceResult<AnswerRequest>> {
  if (typeof requestId !== "string" || !isUuid(requestId)) return failure("not_found", NOT_FOUND);
  const { data, error } = await db
    .from("matter_requests")
    .select("id, matter_id, origin, client_question, client_wa_group_jid, client_wa_message_id, client_sender_hash")
    .eq("id", requestId)
    .eq("matter_id", matterId)
    .maybeSingle();
  if (error) return internalFailure(error);
  const row = data as {
    id: string;
    matter_id: string;
    origin: string | null;
    client_question: string | null;
    client_wa_group_jid: string | null;
    client_wa_message_id: string | null;
    client_sender_hash: string | null;
  } | null;
  if (!row) return failure("not_found", NOT_FOUND);
  if (row.origin !== "client_donna" || !row.client_question)
    return failure("conflict", "Only a question of the client has an answer for the client.", CLIENT_ANSWER_NOT_CLIENT_REQUEST_CODE);
  return ok({
    id: row.id,
    matterId: row.matter_id,
    question: row.client_question,
    waGroupJid: row.client_wa_group_jid,
    waMessageId: row.client_wa_message_id,
    senderHash: row.client_sender_hash,
  });
}

/** What became of an approved answer: derived from its record and from its row in the door's outbox. */
export function deliveryOf(
  answer: Pick<AnswerRow, "id" | "approved_at">,
  events: readonly EventRow[],
  outbox: OutboxRow | undefined,
  hasMessage: boolean,
): ClientRequestAnswerDelivery {
  const mine = events.filter((event) => event.answer_id === answer.id).sort((a, b) => Number(a.seq) - Number(b.seq));
  const sent = mine.find((event) => event.action === "sent");
  if (sent) return { state: "sent", at: sent.created_at };
  if (outbox && (outbox.status === "reserved" || outbox.status === "pending")) return { state: "queued" };
  const lastNotSent = [...mine].reverse().find((event) => event.action === "not_sent");
  // A later queue (a retry) is newer than an older refusal: the outbox row says what happened last.
  if (lastNotSent && !(outbox && Date.parse(outbox.updated_at) > Date.parse(lastNotSent.created_at) && outbox.status === "failed")) {
    if (lastNotSent.reason === "no_message") return { state: "no_whatsapp" };
    return { state: "not_sent", reason: (lastNotSent.reason ?? "send_failed") as AnswerNotSentReason, at: lastNotSent.created_at };
  }
  if (outbox && (outbox.status === "failed" || outbox.status === "released"))
    return { state: "not_sent", reason: "send_failed", at: outbox.updated_at };
  if (!hasMessage) return { state: "no_whatsapp" };
  // Approved, but nothing was recorded (the process stopped between the approval and the queue): the lawyer may send it again.
  return { state: "not_sent", reason: "send_failed", at: answer.approved_at ?? undefined };
}

async function viewOf(db: Db, access: LibraryAccess, request: AnswerRequest): Promise<ClientRequestAnswers> {
  const rows = await selectAllByKey<AnswerRow>("client answers", () =>
    db.from("client_answers").select(ANSWER_COLUMNS).eq("request_id", request.id),
  );
  const ids = rows.map((row) => row.id);
  const events = ids.length
    ? await selectAllByKey<EventRow>("client answer events", () =>
        db.from("client_answer_events").select("seq, answer_id, action, reason, wa_message_id, created_at").eq("request_id", request.id),
      )
    : [];
  const outbox = ids.length
    ? await selectInBatches<OutboxRow>("client answer outbox", ids, (batch) =>
        db.from("whatsapp_donna_replies").select("answer_id, status, sent_wa_message_id, updated_at").in("answer_id", batch),
      )
    : [];
  const canWrite = access.canWrite && !access.archived;
  const approved = rows.filter((row) => row.approved_at !== null).sort((a, b) => Date.parse(b.approved_at!) - Date.parse(a.approved_at!));
  const names = await namesOf(db, approved.map((row) => row.approved_by));
  const hasMessage = request.waGroupJid !== null && request.waMessageId !== null;
  const removed = new Set(events.filter((event) => event.action === "piece_removed").map((event) => event.answer_id));
  const draft = canWrite ? rows.find((row) => row.approved_at === null) : undefined;
  return {
    request_id: request.id,
    can_write: canWrite,
    // False when the question has no WhatsApp message to answer: approving then sends nothing, and the page says so.
    will_send: hasMessage,
    draft: draft ? { id: draft.id, body: draft.body, updated_at: draft.updated_at } : null,
    answers: approved.map(
      (row): ClientRequestAnswer => ({
        id: row.id,
        body: row.body,
        approved_at: row.approved_at!,
        approved_by: row.approved_by,
        approved_by_name: row.approved_by ? (names.get(row.approved_by) ?? null) : null,
        as_piece: row.as_piece,
        piece_removed: removed.has(row.id),
        delivery: deliveryOf(row, events, outbox.find((entry) => entry.answer_id === row.id), hasMessage),
      }),
    ),
  };
}

/** The answers of a request as a member who may open the library sees them. Only the lawyers who may write see a draft. */
export async function getClientRequestAnswers(
  db: Db,
  actor: ClientLibraryActor & { requestId: unknown },
): Promise<ServiceResult<ClientRequestAnswers>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: false });
    if (!access.ok) return access;
    if (!access.data.isRetainer) return failure("conflict", "The matter is not a retainer.", CLIENT_LIBRARY_NOT_RETAINER_CODE);
    const request = await loadAnswerRequest(db, access.data.matterId, actor.requestId);
    if (!request.ok) return request;
    return ok(await viewOf(db, access.data, request.data));
  } catch (error) {
    return internalFailure(error);
  }
}

/** The view of one request's answers for the writer who just changed it (the access was already checked). */
export const answersViewAfterWrite = viewOf;

// ─── The answers as pieces of the library ──────────────────────────────────

/** An answer saved as a piece: what the assistant may read and cite. The text is the frozen text the lawyer approved. */
export type AnswerPiece = {
  answerId: string;
  requestId: string;
  title: string;
  text: string;
  approvedAt: string;
  approvedBy: string | null;
};

/**
 * The answers saved as pieces that count now (approved with `as_piece`, never removed), newest approval first, for a reader who
 * is an active member of the matter. A reader who is not, an archived matter, or a read that fails gives none: never more.
 * Throws on a failed read, so the caller that fails closed does.
 */
export async function readAnswerPieces(
  db: Db,
  access: { archived: boolean; matterId: string; projectId: string },
  reader: { userId: string; userEmail?: string | null },
): Promise<AnswerPiece[]> {
  if (access.archived) return [];
  const seat = await authorizeMatterMember(db, {
    userId: reader.userId,
    userEmail: reader.userEmail,
    projectId: access.projectId,
    matterId: access.matterId,
    write: false,
  });
  if (!seat.ok) {
    if (seat.kind === "error") throw new Error("Client answer pieces read failed", { cause: seat.error });
    return [];
  }
  const rows = await selectAllByKey<AnswerRow>("client answer pieces", () =>
    db.from("client_answers").select(ANSWER_COLUMNS).eq("matter_id", access.matterId).eq("as_piece", true),
  );
  const approved = rows.filter((row) => row.approved_at !== null && row.title !== null);
  if (approved.length === 0) return [];
  const removed = new Set(
    (
      await selectAllByKey<{ answer_id: string }>("client answer removals", () =>
        db.from("client_answer_events").select("answer_id").eq("matter_id", access.matterId).eq("action", "piece_removed"),
      )
    ).map((row) => row.answer_id),
  );
  return approved
    .filter((row) => !removed.has(row.id))
    .sort((a, b) => Date.parse(b.approved_at!) - Date.parse(a.approved_at!))
    .map((row) => ({
      answerId: row.id,
      requestId: row.request_id,
      title: row.title!,
      text: row.body,
      approvedAt: row.approved_at!,
      approvedBy: row.approved_by,
    }));
}

/** The pieces of this kind a reader of the library sees, with who approved them. */
export async function readLibraryAnswers(
  db: Db,
  access: Pick<LibraryAccess, "archived" | "matterId" | "projectId">,
  reader: { userId: string; userEmail?: string | null },
): Promise<ClientLibraryAnswer[]> {
  const pieces = await readAnswerPieces(db, access, reader);
  const names = await namesOf(db, pieces.map((piece) => piece.approvedBy));
  return pieces.map((piece) => ({
    answer_id: piece.answerId,
    request_id: piece.requestId,
    title: piece.title,
    approved_by: piece.approvedBy,
    approved_by_name: piece.approvedBy ? (names.get(piece.approvedBy) ?? null) : null,
    approved_at: piece.approvedAt,
  }));
}
