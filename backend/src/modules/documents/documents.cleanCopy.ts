// «Copia limpia»: the current Word version with every tracked change accepted,
// kept as a NEW Word document (the pattern of the conversion and the
// comparison: same project and folder, version 1, `source` 'converted'). The
// original is read, never written. Comments stay unless the person asks to
// remove them. The file is opened in the isolated parser process (the
// `docxEdit` op), never here; the storage limit is asked by storeDerivedDocument.

import type { DocumentConversionResult } from "@mike/contracts";
import { cleanCopyBytes } from "../../lib/docxEditClient";
import { loadActiveVersion } from "../../lib/documentVersions";
import { ExtractionBusyError, ExtractionLimitError } from "../../lib/extraction/isolated";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { logError } from "../../lib/log";
import { readAnnexLocale, type MethodologyLocale } from "../../lib/methodology/locale";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { safeError } from "../../lib/safeError";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { downloadFile } from "../../lib/storage";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { ensureDocumentAccess } from "./documents.access";
import { CONVERT_MAX_SOURCE_BYTES, namesInContainer, storeDerivedDocument, type DocRow } from "./documents.convert";
import type { Db } from "./documents.shared";

export const CLEAN_COPY_NOT_SUPPORTED_CODE = "clean_copy_not_supported";
export const CLEAN_COPY_TOO_LARGE_CODE = "clean_copy_too_large";
export const CLEAN_COPY_UNREADABLE_CODE = "clean_copy_unreadable";
export const CLEAN_COPY_UNAVAILABLE_CODE = "clean_copy_unavailable";

const MAX_FILENAME_CHARS = 200;
// The names of the files made from a version: the clean copy, and the export with reasons.
const SUFFIX: Record<MethodologyLocale, { clean: string; reasons: string }> = {
  "es-MX": { clean: "copia limpia", reasons: "con motivos" },
  "en-US": { clean: "clean copy", reasons: "with reasons" },
};
const stem = (name: string | null) => (name ?? "").trim().replace(/\.[a-z0-9]{1,6}$/i, "") || "Untitled document";

/** `name (copia limpia).docx`, then `… (2).docx`… until it differs from every name taken. */
export function cleanCopyFilename(base: string | null, locale: MethodologyLocale, taken: ReadonlySet<string>, kind: "clean" | "reasons" = "clean"): string {
    for (let counter = 1; ; counter++) {
        const tail = ` (${SUFFIX[locale][kind]})${counter > 1 ? ` (${counter})` : ""}.docx`;
        const candidate = `${stem(base).slice(0, MAX_FILENAME_CHARS - tail.length).trimEnd()}${tail}`;
        if (!taken.has(candidate.toLowerCase())) return candidate;
    }
}

const tooLarge = () => failure("validation", "The document is too large for a clean copy.", CLEAN_COPY_TOO_LARGE_CODE);

export async function makeCleanCopy(
    db: Db,
    args: { documentId: string; comments: unknown; userId: string; userEmail: string | undefined },
): Promise<ServiceResult<DocumentConversionResult>> {
    if (args.comments !== undefined && args.comments !== "keep" && args.comments !== "remove")
        return failure("validation", "comments must be 'keep' or 'remove'.");
    const comments = args.comments === "remove" ? "remove" : "keep";

    const access = await ensureDocumentAccess(args.documentId, args.userId, args.userEmail, db, {
        select:
            "id, user_id, project_id, org_id, skill_id, current_version_id, folder_id, library_kind, library_folder_id, archived_at",
    });
    if (!access.ok) {
        if (access.kind === "error") return internalFailure(access.error);
        return failure("not_found", "Document not found");
    }
    const doc = access.doc as DocRow;
    if (!can(access.projectRole, "content.edit")) return failure("forbidden", DOCUMENT_EDIT_FORBIDDEN);
    const version = await loadActiveVersion(args.documentId, db);
    if (!version) return failure("not_found", "No file available");
    const releasable = await assertVersionReleasable(db, version);
    if (!releasable.ok) return releasable;
    if ((version.file_type ?? "").toLowerCase() !== "docx" || doc.skill_id || (doc.library_kind ?? "file") !== "file")
        return failure("validation", "A clean copy needs a Word document.", CLEAN_COPY_NOT_SUPPORTED_CODE);
    if ((version.size_bytes ?? 0) > CONVERT_MAX_SOURCE_BYTES) return tooLarge();

    let cleaned: ServiceResult<Awaited<ReturnType<typeof cleanCopyBytes>>>;
    try {
        cleaned = await withLargeFileTurn(version.size_bytes, async () => {
            let raw: ArrayBuffer | null;
            try {
                raw = await downloadFile(version.storage_path);
            } catch (error) {
                return internalFailure(error);
            }
            if (!raw) return failure("not_found", "Document bytes not available");
            if (raw.byteLength > CONVERT_MAX_SOURCE_BYTES) return tooLarge();
            return ok(await cleanCopyBytes(Buffer.from(raw), comments));
        });
    } catch (error) {
        logError("document-clean-copy", safeError(error));
        if (error instanceof ExtractionLimitError) return tooLarge();
        if (error instanceof ExtractionBusyError)
            return failure("unavailable", "Clean copy is busy. Try again in a moment.", CLEAN_COPY_UNAVAILABLE_CODE);
        return failure("validation", "This document could not be cleaned.", CLEAN_COPY_UNREADABLE_CODE);
    }
    if (!cleaned.ok) return cleaned;
    const clean = cleaned.data;
    if (clean.tooLarge) return tooLarge();

    let filename: string;
    try {
        const locale = await readAnnexLocale(db, args.userId);
        filename = cleanCopyFilename(version.filename, locale, await namesInContainer(db, doc, args.userId));
    } catch (error) {
        return internalFailure(error);
    }
    return storeDerivedDocument(db, {
        doc,
        userId: args.userId,
        filename,
        bytes: clean.bytes,
        fileType: "docx",
        source: "converted",
    });
}
