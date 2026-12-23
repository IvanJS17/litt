// What a queued job over a document's own bytes (text, rendition) asks when it
// runs: these jobs act for no person, so there is no membership to check again,
// only whether the document is still there to be worked on.
import { DbJobDeferredError, type Db } from "../../lib/dbq/types";

const DOCUMENT_IN_PAPELERA = "document_in_papelera";

/** True for the deferral below: the job waits for its document; it did not fail. */
export function isJobSetAside(error: unknown): error is DbJobDeferredError {
    return error instanceof DbJobDeferredError && error.code === DOCUMENT_IN_PAPELERA;
}

/** How soon a job looks again at a document that is in the Papelera. */
const PAPELERA_RECHECK_MS = 10 * 60_000;

/**
 * False when the document was deleted for good: the job has nothing to do. One in a matter's Papelera is not read
 * until it is restored, so the job is put off (no attempt is used), as the reading of a picture or voice note is
 * (modules/media/media.read.ts).
 */
export async function documentStillWorkable(db: Db, documentId: string): Promise<boolean> {
    const { data, error } = await db.from("documents").select("trashed_at").eq("id", documentId).maybeSingle();
    if (error) throw error;
    if (!data) return false;
    if ((data as { trashed_at: string | null }).trashed_at)
        throw new DbJobDeferredError(new Date(Date.now() + PAPELERA_RECHECK_MS).toISOString(), DOCUMENT_IN_PAPELERA);
    return true;
}
