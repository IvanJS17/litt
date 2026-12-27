import { selectInBatches } from "./batchedQuery";
import type { Db } from "./supabase";
import { readTextSlices } from "./documentTextSlices";

export type VersionTextState = { revision: string; text: string | null; textlessPageCount: number };
export type VersionTextStatus = "ready" | "not_ready" | "failed";
type TextRow = { extractor_version?: number; source_revision?: string; status?: string; textless_page_count?: number | null };

/** The embedded text row, whichever shape the client answers a one-to-one join in. */
const textRowOf = (joined: unknown) => (Array.isArray(joined) ? joined[0] : joined) as TextRow | null | undefined;

/**
 * The one rule for a stored text: it counts when the current extractor made it
 * from the version's current bytes. Anything older is as if there were none.
 */
function textStatus(text: TextRow | null | undefined, revision: string): VersionTextStatus {
    // Match the current index reader (find_document_text).
    if (text?.extractor_version !== 1 || text.source_revision !== revision) return "not_ready";
    return text.status === "ready" ? "ready" : text.status === "failed" ? "failed" : "not_ready";
}

/**
 * Whether the text of each live version is ready, by id, without reading it.
 * Trusted internal read: the caller authorizes the documents first. A failed
 * read throws.
 */
export async function loadVersionTextStatuses(db: Db, versionIds: Iterable<string>): Promise<Map<string, VersionTextStatus>> {
    const rows = await selectInBatches<{ id: string; text_revision: string; document_version_texts: unknown }>(
        "version text statuses",
        versionIds,
        (batch) => db.from("document_versions")
            .select("id,text_revision,document_version_texts(extractor_version,source_revision,status)")
            .in("id", batch).is("deleted_at", null),
    );
    return new Map(rows.map((row) => [row.id, textStatus(textRowOf(row.document_version_texts), row.text_revision)]));
}

/** Trusted internal read: caller must authorize the document before calling.
 * Join through the version so deleted, replaced and cross-document text can
 * never be mistaken for a ready cache entry. Null text means cache miss.
 */
export async function loadVersionTextState(db: Db, documentId: string, versionId: string, storagePath?: string): Promise<VersionTextState | null> {
    let query = db.from("document_versions")
        .select("text_revision,document_version_texts(extractor_version,source_revision,status,textless_page_count)")
        .eq("id", versionId).eq("document_id", documentId).is("deleted_at", null);
    if (storagePath) query = query.eq("storage_path", storagePath);
    const { data, error } = await query.maybeSingle();
    if (error || !data || typeof data.text_revision !== "string") return null;
    const text = textRowOf(data.document_version_texts);
    // Older extractor output is a miss even when the source bytes have not changed.
    const usable = textStatus(text, data.text_revision) === "ready";
    return {
        revision: data.text_revision,
        text: usable ? await readReadyText(db, versionId, data.text_revision) : null,
        textlessPageCount: text?.textless_page_count ?? 0,
    };
}

/** The ready text of this exact revision, from bounded slices; a text that changed or went away meanwhile is a miss. */
async function readReadyText(db: Db, versionId: string, revision: string): Promise<string | null> {
    try {
        const read = await readTextSlices(async (offset, length) => {
            const { data, error } = await db.rpc("document_text_slice", {
                p_version_id: versionId, p_source_revision: revision, p_offset: offset, p_length: length,
            });
            if (error) throw error;
            return data as { text: string | null; text_length: number | null } | null;
        });
        return typeof read?.text === "string" ? read.text : null;
    } catch {
        return null;
    }
}

export function cachedTextForModel(state: VersionTextState): string {
    const notice = state.textlessPageCount
        ? `[${state.textlessPageCount} page(s) have no text layer and need OCR. Search coverage is incomplete.]\n\n` : "";
    return notice + (state.text ?? "");
}
