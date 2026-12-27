// The Word comments of a stored document version, as a list: what a connected
// application reads before it replies to one or resolves it, and what of it is
// new since an earlier version. A file is opened in the isolated parser process
// (the `docxEdit` op), never here.

import { readCommentsBytes, type DocxComment } from "../../lib/docxEditClient";
import type { OtherTrackedMarks } from "../../lib/docxInventory";
import { loadActiveVersion, type ActiveVersion } from "../../lib/documentVersions";
import { ExtractionBusyError, ExtractionLimitError } from "../../lib/extraction/isolated";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { reportError } from "../../lib/observability/report";
import { failure, internalFailure, type ServiceResult } from "../../lib/serviceResult";
import { downloadFile } from "../../lib/storage";
import type { Db } from "../../lib/supabase";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { ensureDocumentAccess } from "./documents.access";

/** A comment of the file; `id` is null when the file gives one a reply could not name. */
export type ListedComment = Omit<DocxComment, "id" | "position" | "mark" | "parentId"> & {
    id: string | null;
    audience: DocxComment["mark"];
    /** Only when the list was compared with an earlier version: it was not in that one. */
    new?: boolean;
    replies: Omit<ListedComment, "replies">[];
};

/** What a list has that an earlier version did not, and the reverse: counts only, nothing of that version. */
export type CommentsSince =
    | {
          compared: true;
          version_id: string;
          version_number: number | null;
          new_threads: number;
          new_replies: number;
          /** Threads that were open there and are resolved here. */
          resolved_since: number;
          /** Comments of that version that are not in this one. */
          gone: number;
          /** One of the two files was not read whole. */
          incomplete: boolean;
      }
    | { compared: false; reason: "busy" | "too_large" | "not_a_word_document" | "no_file" | "unreadable" };

/** Threads in the order of the passages they point at, each with its replies. */
function threads(comments: DocxComment[]): ListedComment[] {
    const shown = ({ id, position: _position, mark, parentId: _parentId, ...rest }: DocxComment) => ({
        ...rest,
        id: /^\d{1,12}$/.test(id) ? id : null,
        audience: mark,
    });
    return comments
        .filter((c) => c.parentId === null)
        .sort((a, b) => a.position - b.position)
        .map((root) => ({ ...shown(root), replies: comments.filter((c) => c.parentId === root.id).map(shown) }));
}

type Said = { author: string; at: string; text: string };

/** A date and time down to the minute, without reading its zone; anything else as it is. */
const toMinute = (at: string): string => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at) ? at.slice(0, 16) : at);

/**
 * What tells one comment from another across files: never its `w:id`, which Word
 * may give anew when it saves, and its time only to the minute, which is what Word keeps.
 */
const said = ({ author, at, text }: Said): string => JSON.stringify([author, toMinute(at), text]);

/** Each of `now` with the one of `before` that says the same, if any: one to one, in order. */
function paired<T extends Said>(now: T[], before: T[]): [T, T | undefined][] {
    const waiting = new Map<string, T[]>();
    for (const comment of before) {
        const list = waiting.get(said(comment)) ?? [];
        waiting.set(said(comment), list);
        list.push(comment);
    }
    return now.map((comment) => [comment, waiting.get(said(comment))?.shift()]);
}

/** Marks every comment of `now` as new or not, against `before`; a reply is only the same under the same comment. */
function compareComments(now: ListedComment[], before: ListedComment[]) {
    const counts = { new_threads: 0, new_replies: 0, resolved_since: 0, gone: 0 };
    let kept = 0;
    for (const [thread, earlier] of paired(now, before)) {
        thread.new = !earlier;
        if (!earlier) counts.new_threads++;
        else {
            kept++;
            if (thread.resolved && !earlier.resolved) counts.resolved_since++;
        }
        for (const [reply, old] of paired(thread.replies, earlier?.replies ?? [])) {
            reply.new = !old;
            if (old) kept++;
            else counts.new_replies++;
        }
    }
    counts.gone = before.reduce((total, thread) => total + 1 + thread.replies.length, 0) - kept;
    return counts;
}

/** The comments of a stored Word version, opened in its turn; null when its file is not in storage. */
function readVersion(version: ActiveVersion, ownMarkIds?: string[]) {
    return withLargeFileTurn(version.size_bytes, async () => {
        const raw = await downloadFile(version.storage_path);
        return raw && readCommentsBytes(Buffer.from(raw), ownMarkIds);
    });
}

/** Compares `comments` with those of `earlier`; what cannot be opened is said, and then nothing is marked. */
async function compareWith(documentId: string, comments: ListedComment[], complete: boolean, earlier: ActiveVersion): Promise<CommentsSince> {
    if ((earlier.file_type ?? "").toLowerCase() !== "docx") return { compared: false, reason: "not_a_word_document" };
    try {
        const read = await readVersion(earlier);
        if (!read) return { compared: false, reason: "no_file" };
        return {
            compared: true,
            version_id: earlier.id,
            version_number: earlier.version_number,
            ...compareComments(comments, threads(read.comments)),
            incomplete: !complete || !read.complete,
        };
    } catch (error) {
        if (error instanceof ExtractionBusyError) return { compared: false, reason: "busy" };
        if (error instanceof ExtractionLimitError) return { compared: false, reason: "too_large" };
        reportError(error, { tags: { component: "documents", operation: "documents.comments", document_id: documentId } });
        return { compared: false, reason: "unreadable" };
    }
}

export async function listDocumentComments(
    db: Db,
    args: {
        documentId: string;
        versionId: string;
        userId: string;
        userEmail: string | undefined;
        /** Another live version of the document: says which comments were not in it. */
        sinceVersionId?: string;
        /** The `w:id`s of the pending changes: counts the other tracked changes in the same opening of the file. */
        ownMarkIds?: string[];
    },
): Promise<
    ServiceResult<{
        version_id: string;
        version_number: number | null;
        filename: string | null;
        comments: ListedComment[];
        /** Not all of the file was read: comments missing, or the text they point at and their order. */
        truncated: boolean;
        since?: CommentsSince;
        /** Only when `ownMarkIds` is given; null when the body is too large to count them. */
        other_tracked_changes?: OtherTrackedMarks | null;
    }>
> {
    const access = await ensureDocumentAccess(args.documentId, args.userId, args.userEmail, db);
    if (!access.ok) return failure("not_found", "Document not found");
    const version = await loadActiveVersion(args.documentId, db, args.versionId);
    if (!version) return failure("not_found", "No file available");
    // A pasante's draft stays inside LiTT until a mentor approves it.
    const releasable = await assertVersionReleasable(db, version);
    if (!releasable.ok) return releasable;
    if ((version.file_type ?? "").toLowerCase() !== "docx")
        return failure("validation", "Only a Word document has comments.", "not_a_word_document");
    let earlier: ActiveVersion | null = null;
    if (args.sinceVersionId) {
        // Itself, another document's and one that does not exist are answered alike.
        earlier = await loadActiveVersion(args.documentId, db, args.sinceVersionId);
        if (!earlier || earlier.id === version.id) return failure("not_found", "No file available");
        const released = await assertVersionReleasable(db, earlier);
        if (!released.ok) return released;
    }
    let read: Awaited<ReturnType<typeof readVersion>>;
    try {
        read = await readVersion(version, args.ownMarkIds);
    } catch (error) {
        if (error instanceof ExtractionBusyError) return failure("unavailable", "Reading is busy. Try again in a moment.");
        if (error instanceof ExtractionLimitError)
            return failure("validation", "The document is too large to read here.", "file_too_large");
        reportError(error, { tags: { component: "documents", operation: "documents.comments", document_id: args.documentId } });
        return internalFailure(error);
    }
    if (!read) return failure("not_found", "Document bytes not available");
    const comments = threads(read.comments);
    const since = earlier ? await compareWith(args.documentId, comments, read.complete, earlier) : undefined;
    return {
        ok: true,
        data: {
            version_id: version.id,
            version_number: version.version_number,
            filename: version.filename,
            comments,
            truncated: !read.complete,
            ...(since ? { since } : {}),
            ...(args.ownMarkIds ? { other_tracked_changes: read.otherMarks } : {}),
        },
    };
}
