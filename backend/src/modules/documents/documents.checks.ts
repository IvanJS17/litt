// What is left to fill in, decide or read in documents of a matter. One function
// assembles the findings of a document: from its stored text, its rows and, for
// a Word file, its comments and the tracked changes LiTT did not propose. A
// draft held for training gives nothing but that it is held. Trusted internal
// read of the list: the caller takes it from the matter the person opened; the
// text and the comments check each document again.

import { hasPageMarks, PAGE_MARK_LINE } from "../../lib/documentTypes";
import { attachActiveVersionPaths } from "../../lib/documentVersions";
import type { OtherTrackedMarks } from "../../lib/docxInventory";
import { splitDocxNotes } from "../../lib/docxNotes";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { assertVersionReleasable, type SealStage } from "../../lib/trainingRelease";
import { listDocumentComments, type ListedComment } from "./documents.comments";
import { companyNamesIn } from "./documents.companyNames";
import { readPendingChangeIds } from "./documents.editResolution";
import { readTextFindings, type TextFindings } from "./documents.textFindings";
import { readStoredDocumentText } from "./documents.textSearch";

/** A stored text longer than this is not searched. */
export const CHECK_MAX_DOCUMENT_CHARS = 1_000_000;
/** And one call searches at most this much text: the documents after it are left for the next. */
export const CHECK_MAX_CALL_CHARS = 3_000_000;

export type CommentsCheck =
    | { read: true; open_threads: number; authors: { author: string; open: number; latest: string | null }[]; incomplete: boolean }
    | { read: false; reason: "busy" | "too_large" };

export type OtherChangesCheck = ({ read: true } & OtherTrackedMarks) | { read: false; reason: "busy" | "too_large" };

export type DocumentCheck = {
    document_id: string;
    filename: string;
    file_type: string | null;
    version_id: string | null;
    version_number: number | null;
} & (
    | { held: true }
    | {
          held: false;
          pending_changes: number;
          text: "searched" | "not_ready" | "failed" | "too_long" | "no_version";
          /** The length of a text too long to search. */
          text_characters?: number;
          textless_pages: number;
          /** Only for a .docx file. */
          comments: CommentsCheck | null;
          /** Only for a .docx file. */
          other_tracked_changes: OtherChangesCheck | null;
          findings: TextFindings | null;
          /** The company names of the text, as written, with how many times each appears. */
          names: Map<string, number>;
      }
);

type Actor = { userId: string; userEmail: string | undefined };
type VersionedRow = {
    id: string;
    current_version_id: string | null;
    filename?: string;
    file_type?: string | null;
    active_version_number?: number | null;
    storage_path?: string | null;
    content_sha256?: string | null;
    training_stage?: SealStage;
};

/** The unresolved threads, by the author who opened each, with the date of their latest. */
function openThreads(threads: ListedComment[], incomplete: boolean): CommentsCheck {
    const open = threads.filter((thread) => !thread.resolved);
    const authors = new Map<string, { author: string; open: number; latest: string | null }>();
    for (const { author, date } of open) {
        const entry = authors.get(author) ?? { author, open: 0, latest: null };
        authors.set(author, entry);
        entry.open++;
        if (date && (entry.latest === null || date > entry.latest)) entry.latest = date;
    }
    return { read: true, open_threads: open.length, authors: Array.from(authors.values()), incomplete };
}

/** The lines of a stored text that are the document's own: LiTT's page marks and comment list are not. */
function ownLines(text: string, fileType: string): { body: string[]; notes: string[] } {
    if (fileType === "docx") {
        const { body, notes } = splitDocxNotes(text);
        return { body: body.split("\n"), notes };
    }
    const lines = text.split("\n");
    return { body: hasPageMarks(fileType) ? lines.map((line) => (PAGE_MARK_LINE.test(line) ? "" : line)) : lines, notes: [] };
}

/**
 * The findings of one document, and how many characters of text were searched
 * for them; null when its text does not fit in what is left of the call.
 */
async function checkDocument(
    db: Db,
    actor: Actor,
    row: VersionedRow,
    pendingChanges: string[][],
    charactersLeft: number,
): Promise<ServiceResult<{ check: DocumentCheck; searched: number } | null>> {
    const versionId = row.storage_path ? row.current_version_id : null;
    const fileType = (row.file_type ?? "").toLowerCase();
    const head = {
        document_id: row.id,
        filename: row.filename ?? "Untitled document",
        file_type: row.file_type ?? null,
        version_id: versionId,
        version_number: row.active_version_number ?? null,
    };
    const open = { ...head, held: false as const, pending_changes: pendingChanges.length, textless_pages: 0, comments: null, other_tracked_changes: null, findings: null, names: new Map<string, number>() };
    if (!versionId) return ok({ check: { ...open, pending_changes: 0, text: "no_version" }, searched: 0 });

    // A pasante's draft stays inside LiTT until a mentor approves it: nothing of it is read.
    const releasable = await assertVersionReleasable(db, {
        id: versionId,
        training_stage: row.training_stage ?? null,
        content_sha256: row.content_sha256 ?? null,
    });
    if (!releasable.ok) {
        if (releasable.kind !== "conflict") return releasable;
        return ok({ check: { ...head, held: true }, searched: 0 });
    }

    const stored = await readStoredDocumentText(db, { ...actor, documentId: row.id, versionId, maxChars: CHECK_MAX_DOCUMENT_CHARS });
    if (!stored) return failure("not_found", "Document not found");
    const length = stored.text_length ?? 0;
    let text: "searched" | "not_ready" | "failed" | "too_long" = "searched";
    if (stored.status === "pending" || stored.status === "processing") text = "not_ready";
    else if (stored.status !== "ready") text = "failed";
    else if (length > CHECK_MAX_DOCUMENT_CHARS) text = "too_long";
    else if (length > charactersLeft) return ok(null);

    let comments: CommentsCheck | null = null;
    let otherChanges: OtherChangesCheck | null = null;
    if (fileType === "docx") {
        // One opening of the file gives its comments and its other tracked changes.
        const listed = await listDocumentComments(db, { ...actor, documentId: row.id, versionId, ownMarkIds: pendingChanges.flat() });
        if (listed.ok) {
            comments = openThreads(listed.data.comments, listed.data.truncated);
            const marks = listed.data.other_tracked_changes;
            otherChanges = marks ? { read: true, ...marks } : { read: false, reason: "too_large" };
        }
        // Too busy to open the file now, or a file too large to open here: said of this document, whose text is still
        // searched. Anything else is never answered as «no comments».
        else if (listed.kind === "unavailable") comments = otherChanges = { read: false, reason: "busy" };
        else if (listed.kind === "validation" && listed.code === "file_too_large") comments = otherChanges = { read: false, reason: "too_large" };
        else if (listed.kind === "error") return listed;
        else return { ...listed, detail: `Document ${row.id}: ${listed.detail}` };
    }

    const check: DocumentCheck = {
        ...open,
        text,
        ...(text === "too_long" ? { text_characters: length } : {}),
        textless_pages: stored.status === "ready" ? (stored.textless_page_count ?? 0) : 0,
        comments,
        other_tracked_changes: otherChanges,
    };
    if (text !== "searched") return ok({ check, searched: 0 });
    const { body, notes } = ownLines(stored.text ?? "", fileType);
    const names = new Map<string, number>();
    for (const lines of [body, notes])
        for (const line of lines) for (const name of companyNamesIn(line)) names.set(name, (names.get(name) ?? 0) + 1);
    return ok({ check: { ...check, findings: readTextFindings(body, notes), names }, searched: length });
}

/**
 * The findings of these documents, in their order. The answer may stop before
 * the last one: what one call searches is bounded, and the rest are asked for
 * again. Word files are opened one after another.
 */
export async function checkDocuments(
    db: Db,
    args: Actor & { documents: readonly { id: string; current_version_id: string | null }[] },
): Promise<ServiceResult<DocumentCheck[]>> {
    const actor = { userId: args.userId, userEmail: args.userEmail };
    try {
        const rows = await attachActiveVersionPaths(db, args.documents.map((document): VersionedRow => ({ id: document.id, current_version_id: document.current_version_id })));
        const pending = await readPendingChangeIds(db, rows.map((row) => row.id));
        const checks: DocumentCheck[] = [];
        let left = CHECK_MAX_CALL_CHARS;
        for (const row of rows) {
            const result = await checkDocument(db, actor, row, pending.get(row.id) ?? [], left);
            if (!result.ok) return result;
            if (!result.data) break;
            checks.push(result.data.check);
            left -= result.data.searched;
        }
        return ok(checks);
    } catch (error) {
        return internalFailure(error);
    }
}
