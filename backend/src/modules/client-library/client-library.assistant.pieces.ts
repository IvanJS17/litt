/**
 * The pieces that count for the client's assistant NOW, and the text it reads of each (docs/client-library.md). One place for it, so
 * the assistant (`answerClientQuestion`) and the client's own list of pieces (C7-5, `client-library.portal.read.ts`) cannot disagree:
 * what the client is shown as the pieces Donna answers from is exactly what Donna may cite.
 *
 *   - documents: `readLivePieces` (current version, the bytes the mark was given for, not in the Papelera, not archived), kept only
 *     when the one who acts can still open the document (`keepReadableDerived`, rule 2);
 *   - the lawyer's answers saved as pieces (`readAnswerPieces`);
 *   - newest first, never more than `MAX_PIECES`.
 */

import { keepReadableDerived } from "../../lib/access";
import { loadVersionTextState } from "../../lib/documentTextCache";
import type { Db } from "../../lib/supabase";
import { readAnswerPieces, type AnswerPiece } from "./client-library.answers.read";
import { readLivePieces, type LivePiece } from "./client-library.read";
import { MAX_PIECES } from "./client-library.assistant.shared";

export type ChosenPiece =
  | { kind: "document"; live: LivePiece; at: number }
  | { kind: "answer"; answer: AnswerPiece; at: number };

/** Who the work is done for: their access gates every piece. */
export type PieceReader = { userId: string; userEmail?: string | null };

/** The pieces that count now and the reader can open now, newest first, within the maximum. Throws on a failed read. */
export async function chooseCountingPieces(
  db: Db,
  scope: { archived: boolean; matterId: string; projectId: string },
  reader: PieceReader,
): Promise<ChosenPiece[]> {
  const live = await readLivePieces(db, scope, reader);
  const counting = live.filter((one) => one.piece.state === "current" && one.markedRevision !== null);
  const readable = await keepReadableDerived(
    db,
    { userId: reader.userId, userEmail: reader.userEmail ?? null },
    counting,
    (one) => [one.piece.document_id],
  );
  // The lawyer's answers saved as pieces join the documents, newest first, within the same maximum.
  const answerPieces = await readAnswerPieces(db, scope, reader);
  return [
    ...readable.map((one): ChosenPiece => ({ kind: "document", live: one, at: Date.parse(one.piece.marked_at) })),
    ...answerPieces.map((answer): ChosenPiece => ({ kind: "answer", answer, at: Date.parse(answer.approvedAt) })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_PIECES);
}

/**
 * The ready text of the very bytes that were marked, or null when it is not ready, is not those bytes any more, or is blank.
 * This is what the model is given for a document piece.
 */
export async function readMarkedText(db: Db, live: LivePiece): Promise<string | null> {
  const state = await loadVersionTextState(db, live.piece.document_id, live.piece.current_version_id);
  const text = state?.text ?? null;
  if (!state || state.revision !== live.markedRevision || text === null || text.trim() === "") return null;
  return text;
}
