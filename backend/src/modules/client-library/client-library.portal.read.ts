/**
 * What a signed-in client reads of their own portal (docs/client-accounts.md, C7-5): their own questions, and the pieces Donna answers
 * from with the text of each.
 *
 * Their own history: only the rows of the doors of a client account (`portal`, and `mcp` for their own Claude or ChatGPT) that name THIS account. Never another person's question of the same client, never
 * WhatsApp's, never the lawyer's test (O31 (2)). The pieces an answer cited are shown only while the member the portal acts for can
 * still open them (rule 2, `keepReadableDerived`): a citation is computed from documents when it is read, not remembered.
 *
 * The pieces: exactly the ones `answerClientQuestion` may cite now (`chooseCountingPieces`: current, marked, the same bytes, readable by
 * the member the portal acts for), and the text of a piece is the very text the model is given (`readMarkedText`). A piece of another
 * matter, unmarked, replaced, unreadable, or one with no text ready is `not_found`, like one that does not exist. No file is offered.
 */

import type { ClientPortalAnswer, ClientPortalCitation, ClientPortalPiece, ClientPortalPieces, ClientPortalPieceText, ClientPortalQuestion, ClientPortalQuestions, ClientPortalRequests } from "@mike/contracts";
import { keepReadableDerived } from "../../lib/access";
import { selectInBatches } from "../../lib/batchedQuery";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { listClientDoorRequests } from "../requests/requests.service";
import { chooseCountingPieces, readMarkedText, type ChosenPiece } from "./client-library.assistant.pieces";
import { loadAssistantScope } from "./client-library.assistant.scope";
import { CLIENT_ACCOUNT_DOORS, ESCALATION_CLIENT_REPLIES, PORTAL_UNAVAILABLE_REPLIES } from "./client-library.assistant.shared";
import {
  CLIENT_QUESTIONS_BAD_PAGE_CODE,
  loadPortalContext,
  PORTAL_HISTORY_PAGE_SIZE,
  type PortalContext,
} from "./client-library.portal.shared";
import { isRecord } from "./client-library.shared";

const NOT_FOUND = "Not found";

type EventRow = {
  id: string;
  seq: number | string;
  result: "answered" | "escalated";
  reason: string | null;
  request_id: string | null;
  cited: unknown;
  question_text: string | null;
  answer_text: string | null;
  created_at: string;
};
const EVENT_COLUMNS = "id, seq, result, reason, request_id, cited, question_text, answer_text, created_at";

type StoredCite = { document_id?: unknown; version_id?: unknown; version_number?: unknown; answer_id?: unknown };

/** A portal hand-over with no request is the «Donna can't answer now» of a person who could not be acted for. Nothing else has that shape. */
const resultOf = (row: EventRow): ClientPortalQuestion["answer"]["result"] =>
  row.result === "answered" ? "answered" : row.reason === "unavailable" && row.request_id === null ? "unavailable" : "escalated";

/** The page cursor of a query string: absent, or a positive whole number. */
function pageCursor(before: unknown): { ok: true; before: number | null } | { ok: false } {
  if (before === undefined || before === null || before === "") return { ok: true, before: null };
  const value = typeof before === "number" ? before : typeof before === "string" && /^[0-9]{1,15}$/.test(before) ? Number(before) : NaN;
  return Number.isSafeInteger(value) && value > 0 ? { ok: true, before: value } : { ok: false };
}

/**
 * What each record cited, as the client may see it now: a citation computed from a document is shown only while the member the portal
 * acts for can still open it (rule 2); an answer's title and date are the library's, or null when it is gone. One list per row, in order.
 */
async function citationsOfRows(db: Db, context: PortalContext, rows: EventRow[]): Promise<ClientPortalCitation[][]> {
  const cites = rows.map((row) => (Array.isArray(row.cited) ? ((row.cited as unknown[]).filter(isRecord) as StoredCite[]) : []));
  const documentCites = cites.flat().filter((one) => typeof one.document_id === "string" && typeof one.version_id === "string");
  const readable = new Set(
    (await keepReadableDerived(db, { userId: context.actorUserId, userEmail: null }, documentCites, (one) => [one.document_id as string])).map(
      (one) => one.document_id as string,
    ),
  );
  const versionIds = [...new Set(documentCites.filter((one) => readable.has(one.document_id as string)).map((one) => one.version_id as string))];
  const titles = new Map(
    (
      await selectInBatches<{ id: string; filename: string | null }>("portal cited versions", versionIds, (batch) =>
        db.from("document_versions").select("id, filename").in("id", batch),
      )
    ).map((version) => [version.id, version.filename]),
  );
  const answerIds = [...new Set(cites.flat().flatMap((one) => (typeof one.answer_id === "string" ? [one.answer_id] : [])))];
  const answers = new Map(
    (
      await selectInBatches<{ id: string; title: string | null; approved_at: string | null }>("portal cited answers", answerIds, (batch) =>
        db.from("client_answers").select("id, title, approved_at").eq("matter_id", context.matterId).in("id", batch),
      )
    ).map((answer) => [answer.id, answer]),
  );
  return cites.map((list) => {
    const citations: ClientPortalCitation[] = [];
    for (const one of list) {
      if (typeof one.answer_id === "string") {
        const answer = answers.get(one.answer_id);
        citations.push({ kind: "answer", piece_id: one.answer_id, title: answer?.title ?? null, approved_at: answer?.approved_at ?? null });
      } else if (typeof one.document_id === "string" && typeof one.version_id === "string" && readable.has(one.document_id)) {
        citations.push({
          kind: "document",
          piece_id: one.document_id,
          title: titles.get(one.version_id) ?? null,
          version_number: typeof one.version_number === "number" ? one.version_number : null,
        });
      }
    }
    return citations;
  });
}

const answerOf = (row: EventRow, citations: ClientPortalCitation[]): ClientPortalAnswer => {
  const result = resultOf(row);
  // The text the record kept as sent. A portal row always has it; the fixed phrase stands in for a hole that can not exist.
  const fallback = result === "unavailable" ? PORTAL_UNAVAILABLE_REPLIES["es-MX"] : ESCALATION_CLIENT_REPLIES["es-MX"];
  return { result, text: row.answer_text ?? fallback, citations };
};

/**
 * What this account was already told for this send, from its own record (the browser's `client_message_id` is unique per account): the
 * same result, text and pieces, so a repeated send asks no model and takes no place of the cap. Null when there is no record. THROWS on a failed read.
 */
export async function findRecordedSend(db: Db, context: PortalContext, clientMessageId: string): Promise<ClientPortalAnswer | null> {
  const { data, error } = await db
    .from("client_assistant_events")
    .select(EVENT_COLUMNS)
    .eq("matter_id", context.matterId)
    .in("door", [...CLIENT_ACCOUNT_DOORS])
    .eq("client_account_id", context.accountId)
    .eq("client_message_id", clientMessageId)
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as EventRow[])[0];
  if (!row) return null;
  return answerOf(row, (await citationsOfRows(db, context, [row]))[0]);
}

/** One page of the person's own questions, newest first, 20 at a time. */
export async function listPortalQuestions(
  db: Db,
  input: { accountId: string; before?: unknown; now?: Date },
): Promise<ServiceResult<ClientPortalQuestions>> {
  try {
    const page = pageCursor(input.before);
    if (!page.ok) return failure("validation", "The page is not valid.", CLIENT_QUESTIONS_BAD_PAGE_CODE);
    const context = await loadPortalContext(db, input.accountId, input.now ?? new Date());
    if (!context) return failure("not_found", NOT_FOUND);

    // The account AND the matter AND the door: the person's own questions and nothing else.
    let query = db
      .from("client_assistant_events")
      .select(EVENT_COLUMNS)
      .eq("matter_id", context.matterId)
      .in("door", [...CLIENT_ACCOUNT_DOORS])
      .eq("client_account_id", context.accountId);
    if (page.before !== null) query = query.lt("seq", page.before);
    const { data, error } = await query.order("seq", { ascending: false }).limit(PORTAL_HISTORY_PAGE_SIZE + 1);
    if (error) return internalFailure(error);
    const found = (data ?? []) as EventRow[];
    const rows = found.slice(0, PORTAL_HISTORY_PAGE_SIZE);
    const nextBefore = found.length > PORTAL_HISTORY_PAGE_SIZE && rows.length > 0 ? Number(rows[rows.length - 1].seq) : null;
    if (rows.length === 0) return ok({ questions: [], next_before: null });

    const citationLists = await citationsOfRows(db, context, rows);
    const questions = rows.map((row, index): ClientPortalQuestion => {
      const citations = citationLists[index];
      return { id: row.id, seq: Number(row.seq), at: row.created_at, question: row.question_text ?? "", answer: answerOf(row, citations) };
    });
    return ok({ questions, next_before: nextBefore });
  } catch (error) {
    return internalFailure(error);
  }
}

/** One page of the state of the requests of the account's retainer that came in through a door of the client (C7-5b); nothing else of a request. */
export async function listPortalRequests(db: Db, input: { accountId: string; before?: unknown; now?: Date }): Promise<ServiceResult<ClientPortalRequests>> {
  try {
    const context = await loadPortalContext(db, input.accountId, input.now ?? new Date());
    if (!context) return failure("not_found", NOT_FOUND);
    return await listClientDoorRequests(db, { matterId: context.matterId, before: input.before });
  } catch (error) {
    return internalFailure(error);
  }
}

const pieceOf = (one: ChosenPiece): ClientPortalPiece =>
  one.kind === "answer"
    ? { piece_id: one.answer.answerId, kind: "answer", title: one.answer.title, version_number: null, marked_at: one.answer.approvedAt }
    : {
        piece_id: one.live.piece.document_id,
        kind: "document",
        title: one.live.piece.filename,
        version_number: one.live.piece.marked_version_number,
        marked_at: one.live.piece.marked_at,
      };

/** The pieces that count now for the matter, as the member the portal acts for can open them. THROWS on a failed read. */
async function countingPieces(db: Db, context: PortalContext): Promise<ChosenPiece[]> {
  const scope = await loadAssistantScope(db, context.projectId);
  if (!scope || scope.archived) return [];
  return chooseCountingPieces(db, { archived: false, matterId: scope.matterId, projectId: context.projectId }, { userId: context.actorUserId });
}

/** The pieces Donna may cite now: title, marked version and date of the mark. */
export async function listPortalPieces(db: Db, input: { accountId: string; now?: Date }): Promise<ServiceResult<ClientPortalPieces>> {
  try {
    const context = await loadPortalContext(db, input.accountId, input.now ?? new Date());
    if (!context) return failure("not_found", NOT_FOUND);
    return ok({ pieces: (await countingPieces(db, context)).map(pieceOf) });
  } catch (error) {
    return internalFailure(error);
  }
}

/** The text of one piece (a document's marked version, or a lawyer's answer), or `not_found` for any piece that does not count now. */
export async function getPortalPieceText(db: Db, input: { accountId: string; pieceId: unknown; now?: Date }): Promise<ServiceResult<ClientPortalPieceText>> {
  try {
    if (typeof input.pieceId !== "string" || !isUuid(input.pieceId)) return failure("not_found", NOT_FOUND);
    const context = await loadPortalContext(db, input.accountId, input.now ?? new Date());
    if (!context) return failure("not_found", NOT_FOUND);
    const found = (await countingPieces(db, context)).find((one) =>
      one.kind === "answer" ? one.answer.answerId === input.pieceId : one.live.piece.document_id === input.pieceId,
    );
    if (!found) return failure("not_found", NOT_FOUND);
    const text = found.kind === "answer" ? (found.answer.text.trim() === "" ? null : found.answer.text) : await readMarkedText(db, found.live);
    if (text === null) return failure("not_found", NOT_FOUND);
    return ok({ ...pieceOf(found), text });
  } catch (error) {
    return internalFailure(error);
  }
}
