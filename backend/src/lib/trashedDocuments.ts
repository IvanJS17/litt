import { selectInBatches } from "./batchedQuery";
import { internalFailure, ok, type ServiceResult } from "./serviceResult";
import type { Db } from "./supabase";

/**
 * Which of these documents are in their matter's Papelera. A round's version text is read with
 * `loadVersionTextState`, a trusted read that does not ask whether the document may be read, so the
 * run (what is sent to Jev and the firm's AI) and the card (the names of what was not read) ask here.
 */
export async function trashedAmong(db: Db, documentIds: string[]): Promise<ServiceResult<Set<string>>> {
  try {
    const rows = await selectInBatches<{ id: string; trashed_at: string | null }>("triage documents", documentIds, (batch) =>
      db.from("documents").select("id, trashed_at").in("id", batch),
    );
    return ok(new Set(rows.filter((row) => row.trashed_at).map((row) => row.id)));
  } catch (caught) {
    return internalFailure(caught);
  }
}
