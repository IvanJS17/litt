// A stored Word version read by paragraph number: the text of a view of its
// tracked changes, or the index of the document. The file is opened in the
// isolated parser process (the `docxEdit` op), never here.

import type { ParagraphsRead, ParagraphsRequest } from "../../lib/docxEditInput";
import { readParagraphsBytes } from "../../lib/docxEditClient";
import { loadActiveVersion } from "../../lib/documentVersions";
import { ExtractionBusyError, ExtractionLimitError } from "../../lib/extraction/isolated";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { reportError } from "../../lib/observability/report";
import { failure, internalFailure, type ServiceResult } from "../../lib/serviceResult";
import { downloadFile } from "../../lib/storage";
import type { Db } from "../../lib/supabase";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { ensureDocumentAccess } from "./documents.access";

export async function readDocumentParagraphs(
    db: Db,
    args: ParagraphsRequest & { documentId: string; versionId?: string; userId: string; userEmail: string | undefined },
): Promise<ServiceResult<{ version_id: string; version_number: number | null; filename: string | null; read: ParagraphsRead }>> {
    const { documentId, versionId, userId, userEmail, ...request } = args;
    const access = await ensureDocumentAccess(documentId, userId, userEmail, db);
    if (!access.ok) return failure("not_found", "Document not found");
    const version = await loadActiveVersion(documentId, db, versionId);
    if (!version) return failure("not_found", "No file available");
    // A pasante's draft stays inside LiTT until a mentor approves it.
    const releasable = await assertVersionReleasable(db, version);
    if (!releasable.ok) return releasable;
    if ((version.file_type ?? "").toLowerCase() !== "docx")
        return failure("validation", "Only a Word document has numbered paragraphs.", "not_a_word_document");
    const tooLarge = () => failure("validation", "The document is too large to edit here.", "file_too_large");
    let answer: { read: ParagraphsRead | null } | null;
    try {
        answer = await withLargeFileTurn(version.size_bytes, async () => {
            const raw = await downloadFile(version.storage_path);
            return raw && { read: await readParagraphsBytes(Buffer.from(raw), request) };
        });
    } catch (error) {
        if (error instanceof ExtractionBusyError) return failure("unavailable", "Reading is busy. Try again in a moment.");
        if (error instanceof ExtractionLimitError) return tooLarge();
        reportError(error, { tags: { component: "documents", operation: "documents.paragraphs" } });
        return internalFailure(error);
    }
    if (!answer) return failure("not_found", "Document bytes not available");
    if (!answer.read) return tooLarge();
    return {
        ok: true,
        data: { version_id: version.id, version_number: version.version_number, filename: version.filename, read: answer.read },
    };
}
