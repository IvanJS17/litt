// The changes LiTT proposed that are still to decide, when a file its change engine did not write becomes
// the document's current one (docs/document-editing.md, «A file another program saved»). Each is looked for
// in that file before the write, and what was found travels with the write into its transaction. The caller
// has authorized the document. No file is opened here: the bytes go to the parser process.

import { AppError } from "../../lib/appError";
import { selectAllByKey } from "../../lib/batchedQuery";
import { refindChangesBytes, type PendingMarks } from "../../lib/docxEditClient";
import { withBackgroundExtraction, type ExtractInSlot } from "../../lib/extraction/isolated";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { downloadFile } from "../../lib/storage";
import type { Db } from "../../lib/supabase";

/** `p_changes` of the `…_over_pending_changes` functions: what was read, and what was found. */
export type PendingChangesAsRead = {
    current_version_id: string;
    current_storage_path: string;
    pending_ids: string[];
    found: { id: string; del_w_id: string | null; ins_w_id: string | null }[];
    gone: string[];
    /** Deletion only: the version that becomes current. */
    next_version_id?: string;
    next_storage_path?: string;
};

export type ChangesCounts = { changes_found: number; changes_gone: number };

export type CurrentFile = { id: string; storage_path: string; file_type: string | null; size_bytes: number | null };

/** The file about to become current. */
export type OutsideFile = {
    storagePath: string;
    fileType: string | null;
    size: number | null;
    /** The version it already is, when the write only moves the document back to it. */
    versionId?: string;
    read: () => Promise<Buffer>;
};

export type OutsideWrite = {
    documentId: string;
    /** Asked only when there are changes to look for. Null: this write leaves the current file as it is. */
    next: (current: CurrentFile) => OutsideFile | null | Promise<OutsideFile | null>;
    /** A background job: wait this long for the parser on its background lane. */
    background?: { waitMs: number };
};

const ATTEMPTS = 3;

/** The database refused a write because what the changes were looked for against no longer holds. */
export function isPendingChangesMoved(error: unknown): boolean {
    const { message } = (error ?? {}) as { message?: unknown };
    return typeof message === "string" && message.includes("pending_changes_moved");
}

/** The two counts of an `…_over_pending_changes` answer; none when it wrote nothing about the changes. */
export function changesCounts(answer: unknown): Partial<ChangesCounts> {
    const { changes_found, changes_gone } = (answer ?? {}) as Partial<ChangesCounts>;
    return typeof changes_found === "number" && typeof changes_gone === "number" ? { changes_found, changes_gone } : {};
}

/**
 * Writes a file from outside as the current one. `write` gets what goes with it, or null when there is
 * nothing to look for. When the database answers that something changed meanwhile, everything is read and
 * looked for again, three times in all; the last answer is the caller's.
 */
export async function writeOverPendingChanges<R extends { error: unknown }>(
    db: Db,
    file: OutsideWrite,
    write: (changes: PendingChangesAsRead | null) => Promise<R>,
): Promise<R> {
    for (let attempt = 1; ; attempt += 1) {
        const result = await write(await refindPendingForFile(db, file));
        if (attempt === ATTEMPTS || !isPendingChangesMoved(result.error)) return result;
    }
}

/**
 * The document's pending changes looked for in the file about to become current. Null, having read only
 * the changes, when there are none. A search or a read that fails throws: nothing is closed for it.
 */
async function refindPendingForFile(db: Db, { documentId, next, background }: OutsideWrite): Promise<PendingChangesAsRead | null> {
    type Row = { id: string; del_w_id: string | null; ins_w_id: string | null };
    // Every one, whatever version proposed it.
    const rows = await selectAllByKey<Row>("pending changes under a new file", () =>
        db.from("document_edits").select("id, del_w_id, ins_w_id").eq("document_id", documentId).eq("status", "pending"),
    );
    if (rows.length === 0) return null;

    const current = await currentFile(db, documentId);
    if (!current) return null;
    const file = await next(current);
    // The same object is already current: a retry of a write that landed.
    if (!file || file.storagePath === current.storage_path) return null;

    const asRead: PendingChangesAsRead = {
        current_version_id: current.id,
        current_storage_path: current.storage_path,
        pending_ids: rows.map((row) => row.id),
        found: [],
        gone: [],
        ...(file.versionId ? { next_version_id: file.versionId, next_storage_path: file.storagePath } : {}),
    };
    const isWord = (type: string | null) => type?.toLowerCase() === "docx";
    const asked = isWord(current.file_type) && isWord(file.fileType) ? rows.filter((row) => row.del_w_id || row.ins_w_id) : [];
    const answers = asked.length
        ? await search(current, file, asked.map((row): PendingMarks => ({ del: row.del_w_id || null, ins: row.ins_w_id || null })), background)
        : [];
    const found = new Set<string>();
    asked.forEach((row, index) => {
        const answer = answers[index];
        if (!answer?.found) return;
        found.add(row.id);
        asRead.found.push({ id: row.id, del_w_id: answer.del, ins_w_id: answer.ins });
    });
    asRead.gone = asRead.pending_ids.filter((id) => !found.has(id));
    return asRead;
}

/** The current version's file; null when the document has none. A failed read throws. */
async function currentFile(db: Db, documentId: string): Promise<CurrentFile | null> {
    const { data: document, error } = await db.from("documents").select("current_version_id").eq("id", documentId).maybeSingle();
    if (error) throw new AppError("db.query_failed", "[documents/outside-file] document read failed", { cause: error });
    const id = (document as { current_version_id: string | null } | null)?.current_version_id;
    if (!id) return null;
    const { data: version, error: versionError } = await db
        .from("document_versions")
        .select("id, storage_path, file_type, size_bytes")
        .eq("id", id)
        .eq("document_id", documentId)
        .is("deleted_at", null)
        .maybeSingle();
    if (versionError) throw new AppError("db.query_failed", "[documents/outside-file] version read failed", { cause: versionError });
    const found = version as CurrentFile | null;
    return found?.storage_path ? found : null;
}

/** A stored version's bytes; throws when they cannot be had. */
export async function storedBytesOf(storagePath: string): Promise<Buffer> {
    const bytes = await downloadFile(storagePath);
    if (!bytes) throw new AppError("storage.read_failed", "[documents/outside-file] a version's file could not be read");
    return Buffer.from(bytes);
}

/** One answer per change, or none at all when the new file cannot be searched (too large, unreadable). */
async function search(current: CurrentFile, file: OutsideFile, changes: PendingMarks[], background: OutsideWrite["background"]) {
    const run = async (extract?: ExtractInSlot) => {
        const previous = await storedBytesOf(current.storage_path);
        return refindChangesBytes(previous, await file.read(), changes, extract);
    };
    // Both files are in memory at once.
    const size = current.size_bytes === null || file.size === null ? null : current.size_bytes + file.size;
    const result = background
        ? await withLargeFileTurn(size, () => withBackgroundExtraction(background, run), background.waitMs)
        : await withLargeFileTurn(size, () => run());
    return result.changes ?? [];
}
