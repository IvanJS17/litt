// The Word comments of a stored document version, as a list: what a connected
// application reads before it replies to one or resolves it. The file is opened
// in the isolated parser process (the `docxEdit` op), never here.

import { readCommentsBytes, type DocxComment } from "../../lib/docxEditClient";
import { loadActiveVersion } from "../../lib/documentVersions";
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
    replies: Omit<ListedComment, "replies">[];
};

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

export async function listDocumentComments(
    db: Db,
    args: { documentId: string; versionId: string; userId: string; userEmail: string | undefined },
): Promise<
    ServiceResult<{
        version_id: string;
        version_number: number | null;
        filename: string | null;
        comments: ListedComment[];
        /** Not all of the file was read: comments missing, or the text they point at and their order. */
        truncated: boolean;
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
    let read: Awaited<ReturnType<typeof readCommentsBytes>> | null;
    try {
        read = await withLargeFileTurn(version.size_bytes, async () => {
            const raw = await downloadFile(version.storage_path);
            return raw && readCommentsBytes(Buffer.from(raw));
        });
    } catch (error) {
        if (error instanceof ExtractionBusyError) return failure("unavailable", "Reading is busy. Try again in a moment.");
        if (error instanceof ExtractionLimitError)
            return failure("validation", "The document is too large to read here.", "file_too_large");
        reportError(error, { tags: { component: "documents", operation: "documents.comments", document_id: args.documentId } });
        return internalFailure(error);
    }
    if (!read) return failure("not_found", "Document bytes not available");
    return {
        ok: true,
        data: {
            version_id: version.id,
            version_number: version.version_number,
            filename: version.filename,
            comments: threads(read.comments),
            truncated: !read.complete,
        },
    };
}
