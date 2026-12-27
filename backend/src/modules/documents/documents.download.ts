// Read/serve paths for documents: inline display bytes, zip bundling, signed
// download URLs, the raw source bytes of a version, and the file a connected
// application exports (as stored, or a Word file made for one reader).

import { createHash } from "node:crypto";
import { downloadFile, getSignedUrl, headFile } from "../../lib/storage";
import type { CommentAudience } from "../../lib/docxAudience";
import { cleanCopyBytes, exportBytes, type ExportChange } from "../../lib/docxEditClient";
import { ExtractionBusyError, ExtractionLimitError } from "../../lib/extraction/isolated";
import { withLargeFileTurn } from "../../lib/extraction/largeFile";
import { readAnnexLocale } from "../../lib/methodology/locale";
import { reportError } from "../../lib/observability/report";
import { cleanCopyFilename, CLEAN_COPY_UNREADABLE_CODE } from "./documents.cleanCopy";
import type { DocumentDownload, DownloadedVersion } from "./documents.downloadRecord";
import { readPendingChangeMarks, VERSION_CHANGED_CODE } from "./documents.editResolution";
import {
    attachActiveVersionPaths,
    loadActiveVersion,
} from "../../lib/documentVersions";
import { checkProjectAccess, createDocumentAccessChecker } from "../../lib/access";
import { mapWithConcurrency } from "../../lib/concurrency";
import { folderSubtreeIds } from "../../lib/folderSubtree";
import { queryFailureCause, selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { zipExportLimitDetail } from "../../lib/zipExport";
import {
    loadDocumentDisplay,
    streamStoredDisplay,
    type DocumentDisplayPayload,
    type DocumentDisplayStream,
} from "../../lib/documentDisplay";
import { createDownloadNamer, versionToName, type DownloadNamer, type VersionToName } from "../../lib/downloadNamer";
import { type Db } from "./documents.shared";
import { ensureDocumentAccess } from "./documents.access";
import {
    assertVersionReleasable,
    heldVersionIds,
    trainingApprovalRequired,
    type SealStage,
    type TrainingApprovalRequired,
} from "../../lib/trainingRelease";
import { failure, internalFailure, type ServiceFailure } from "../../lib/serviceResult";

/**
 * In-app views (/display, /file) stay open for a pasante's unapproved
 * version, the author's editor needs them (docs/training.md), but the route
 * marks the bytes not to be cached. Any doubt (a failed approval read) marks
 * them too: the flag only tightens headers.
 */
async function isHeld(db: Db, version: Parameters<typeof assertVersionReleasable>[1]) {
    return !(await assertVersionReleasable(db, version)).ok;
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/**
 * Resolve the payload to serve inline for a document's display view. The
 * rendition logic (stored PDF, LibreOffice fallback, raw bytes) lives in
 * lib/documentDisplay so every preview surface renders identically; the route
 * hands the returned payload to `sendDocumentDisplay`.
 *
 * A conversion failure throws out of `loadDocumentDisplay`, so it is reported
 * separately from the 404 paths: the route maps it to an internal error.
 */
export async function getDisplayableVersion(
    documentId: string,
    userId: string,
    userEmail: string,
    versionIdParam: string | null,
    db: Db,
    signal?: AbortSignal,
): Promise<
    | { ok: true; display: DocumentDisplayPayload | DocumentDisplayStream; held: boolean }
    | { ok: false; kind: "not_found"; detail: string }
    | { ok: false; kind: "error"; error: unknown }
> {
    const access = await ensureDocumentAccess(documentId, userId, userEmail, db);
    if (!access.ok)
        return { ok: false, kind: "not_found", detail: "Document not found" };

    const active = await loadActiveVersion(documentId, db, versionIdParam);
    if (!active)
        return { ok: false, kind: "not_found", detail: "No file available" };

    try {
        const [displayFilename] = await createDownloadNamer(db, userId)([versionToName(access.doc, active)]);
        const source = {
            filename: displayFilename!,
            fileType: active.file_type,
            storagePath: active.storage_path,
            pdfStoragePath: active.pdf_storage_path,
            signal,
        };
        // A stored object is served from the store as it is sent; only a
        // file that has to be converted is read into memory.
        const display = (await streamStoredDisplay(source)) ?? (await loadDocumentDisplay(source));
        if (!display)
            return {
                ok: false,
                kind: "not_found",
                detail: "Document not found in storage",
            };
        return { ok: true, display, held: await isHeld(db, active) };
    } catch (error) {
        return { ok: false, kind: "error", error };
    }
}

// ---------------------------------------------------------------------------
// Download zip
// ---------------------------------------------------------------------------


// A `type` (not an interface) so it keeps the implicit index signature that
// attachActiveVersionPaths's row constraint requires.
type DownloadDocumentRow = {
    id: string;
    current_version_id?: string | null;
    user_id: string | null;
    project_id: string | null;
    org_id?: string | null;
    skill_id?: string | null;
    storage_path?: string | null;
    filename?: string | null;
    source?: string | null;
    active_version_number?: number | null;
    content_sha256?: string | null;
    training_stage?: SealStage;
    trashed_at: string | null;
};

/** One file to place in the archive, already named and sized. */
export type ZipExportEntry = {
    storagePath: string;
    filename: string;
    size: number;
} & DownloadedVersion;

/**
 * Resolve the exportable files behind a zip request: the requested documents
 * plus everything inside the requested project / library folders, filtered to
 * what the caller may read, restricted to versions that still have bytes, and
 * bounded by the document-count and total-size limits.
 *
 * Returns entries only — the route streams the archive, because that loop is
 * an HTTP concern (it applies backpressure onto `res`).
 */
export async function resolveZipExportDocuments(
    params: {
        documentIds: string[];
        folderIds: string[];
        userId: string;
        userEmail: string | undefined;
    },
    db: Db,
): Promise<
    | { ok: true; entries: ZipExportEntry[] }
    | { ok: false; kind: "limit"; detail: string }
    | { ok: false; kind: "not_found"; detail: string }
    // A pasante's unapproved version is in the selection (docs/training.md).
    | TrainingApprovalRequired
    // Database and object-storage failures are opaque to the client: the
    // route hands the raw error to sendInternalError.
    | { ok: false; kind: "internal"; error: unknown }
> {
    const { documentIds, folderIds, userId, userEmail } = params;

    // Bound the *requested* count before any query runs, so an oversized
    // selection cannot cost a database round-trip.
    const requestedCountLimit = zipExportLimitDetail(documentIds.length, 0);
    if (requestedCountLimit)
        return { ok: false, kind: "limit", detail: requestedCountLimit };

    const rawDocsById = new Map<string, DownloadDocumentRow>();

    // Every id list is sent in 50-id batches (a 500-document selection in one
    // `.in()` exceeds the gateway's URL limit) and every read that can grow
    // with the selection is paged by id (a folder subtree can hold more than
    // max_rows documents, which used to be dropped without an error).
    const DOCUMENT_COLUMNS = "id, current_version_id, user_id, project_id, org_id, skill_id, trashed_at";
    type FolderRow = { id: string; project_id?: string; library_kind?: string; parent_folder_id: string | null };
    const documentsWhereIn = (column: "id" | "folder_id" | "library_folder_id", ids: string[]) =>
        selectInBatches<DownloadDocumentRow>("download documents", ids, (batch) =>
            selectAllByKey<DownloadDocumentRow>("download documents", () =>
                  db
                    .from("documents")
                    .select(DOCUMENT_COLUMNS)
                    .in(column, batch)),
        );
    try {
        for (const doc of await documentsWhereIn("id", documentIds))
            rawDocsById.set(doc.id, doc);

        if (folderIds.length > 0) {
            const [projectRoots, libraryRoots] = await Promise.all([
                selectInBatches<FolderRow>("download project folders", folderIds, (batch) =>
                    db
                        .from("project_subfolders")
                        .select("id, project_id, parent_folder_id")
                        .in("id", batch),
                ),
                selectInBatches<FolderRow>("download library folders", folderIds, (batch) =>
                    db
                        .from("library_folders")
                        .select("id, user_id, library_kind, parent_folder_id")
                        .in("id", batch)
                        .eq("user_id", userId),
                ),
            ]);

            const projectIds = [
                ...new Set(projectRoots.map((folder) => folder.project_id as string)),
            ];
            const accessibleProjectIds = new Set(
                (
                    await mapWithConcurrency(projectIds, 5, async (projectId) => ({
                        projectId,
                        access: await checkProjectAccess(projectId, userId, userEmail, db),
                    }))
                )
                    .filter((result) => result.access.ok)
                    .map((result) => result.projectId),
            );
            const libraryKinds = [
                ...new Set(libraryRoots.map((folder) => folder.library_kind as string)),
            ];

            // Walk down from the selected roots (per project, in that
            // project; library roots within the caller's own folders of
            // those kinds) instead of reading every folder of every
            // project involved.
            const projectFolderIds: string[] = [];
            for (const projectId of accessibleProjectIds) {
                const roots = projectRoots
                    .filter((folder) => folder.project_id === projectId)
                    .map((folder) => folder.id);
                projectFolderIds.push(
                    ...(await folderSubtreeIds("download project subtree", roots, (parents) =>
                        db
                            .from("project_subfolders")
                            .select("id")
                            .eq("project_id", projectId)
                            .in("parent_folder_id", parents),
                    )),
                );
            }
            const libraryFolderIds = libraryRoots.length
                ? await folderSubtreeIds(
                      "download library subtree",
                      libraryRoots.map((folder) => folder.id),
                      (parents) =>
                          db
                              .from("library_folders")
                              .select("id")
                              .eq("user_id", userId)
                              .in("library_kind", libraryKinds)
                              .in("parent_folder_id", parents),
                  )
                : [];

            const [projectFolderDocs, libraryFolderDocs] = await Promise.all([
                documentsWhereIn("folder_id", projectFolderIds),
                documentsWhereIn("library_folder_id", libraryFolderIds),
            ]);
            for (const doc of [...projectFolderDocs, ...libraryFolderDocs])
                rawDocsById.set(doc.id, doc);
        }
    } catch (error) {
        return {
            ok: false,
            kind: "internal",
            error: queryFailureCause(error),
        };
    }

    // Folder expansion can multiply the selection well past the requested
    // count, so re-check the bound on what actually resolved.
    const resolvedCountLimit = zipExportLimitDetail(rawDocsById.size, 0);
    if (resolvedCountLimit)
        return { ok: false, kind: "limit", detail: resolvedCountLimit };

    // Filter to docs the user actually has access to (own + shared-project).
    const check = createDocumentAccessChecker(userId, userEmail, db);
    const accessChecks = await mapWithConcurrency(
        [...rawDocsById.values()], 5, async (d) => ({
            doc: d,
            access: await check(d),
        }),
    );
    // What is in a matter's Papelera is not downloaded until it is restored.
    const docs = accessChecks.filter((x) => x.access.ok && !x.doc.trashed_at).map((x) => x.doc);
    if (docs.length === 0)
        return { ok: false, kind: "not_found", detail: "No documents found" };

    await attachActiveVersionPaths(db, docs);
    const activeDocs = docs.filter(
        (
            doc,
        ): doc is DownloadDocumentRow & {
            storage_path: string;
        } => typeof doc.storage_path === "string" && doc.storage_path.length > 0,
    );
    if (activeDocs.length === 0)
        return { ok: false, kind: "not_found", detail: "No files available" };

    // A file with bytes has a live current version, so current_version_id is
    // the row whose seal decides. One unapproved draft blocks the archive.
    const held = await heldVersionIds(
        db,
        activeDocs.map((doc) => ({
            id: doc.current_version_id as string,
            // A seal never read (undefined) holds the archive, as a seal does.
            training_stage: doc.training_stage === null ? null : "pasante",
            content_sha256: doc.content_sha256 ?? null,
        })),
    );
    if (!held.ok)
        return {
            ok: false,
            kind: "internal",
            error: "error" in held ? held.error : held,
        };
    if (held.data.size > 0) return trainingApprovalRequired();

    // HEAD every object to learn the archive's total size before committing to
    // it; bounded concurrency keeps a large selection from opening one request
    // per document at once.
    let sized: Array<{ doc: (typeof activeDocs)[number]; size: number }>;
    try {
        sized = (
            await mapWithConcurrency(activeDocs, 5, async (doc) => ({
                doc,
                metadata: await headFile(doc.storage_path),
            }))
        )
            .filter(
                (
                    entry,
                ): entry is {
                    doc: (typeof activeDocs)[number];
                    metadata: NonNullable<Awaited<ReturnType<typeof headFile>>>;
                } => entry.metadata != null,
            )
            .map(({ doc, metadata }) => ({ doc, size: metadata.size }));
    } catch (error) {
        return { ok: false, kind: "internal", error };
    }
    if (sized.length === 0)
        return { ok: false, kind: "not_found", detail: "No files available" };

    const sizeLimit = zipExportLimitDetail(
        sized.length,
        sized.reduce((total, entry) => total + entry.size, 0),
    );
    if (sizeLimit) return { ok: false, kind: "limit", detail: sizeLimit };

    let names: string[];
    try {
        names = await createDownloadNamer(db, userId)(
            sized.map(({ doc }) => ({
                versionId: doc.current_version_id,
                filename: doc.filename,
                versionNumber: doc.active_version_number,
                projectId: doc.project_id,
                orgId: doc.org_id,
            })),
        );
    } catch (error) {
        return { ok: false, kind: "internal", error: queryFailureCause(error) };
    }

    return {
        ok: true,
        entries: sized.map(({ doc, size }, index) => ({
            storagePath: doc.storage_path,
            filename: names[index]!,
            size,
            documentId: doc.id,
            versionId: doc.current_version_id as string,
            projectId: doc.project_id,
            orgId: doc.org_id,
        })),
    };
}

// ---------------------------------------------------------------------------
// Signed download URL
// ---------------------------------------------------------------------------

/** One file that leaves, without who asks or how (documents.downloadRecord.ts). */
type DownloadedFile = Omit<Extract<DocumentDownload, { title: string }>, "userId" | "userEmail" | "how">;

/**
 * The version of a document a person may take out of LiTT as a file: the
 * document is openable by them, the version is live, and it is not a
 * pasante's draft a mentor has not approved. The web's signed download link
 * and the connected applications' single-document export both ask here, so
 * they cannot differ.
 */
async function resolveDownloadableVersion(
    documentId: string,
    userId: string,
    userEmail: string | undefined,
    versionIdParam: string | null,
    db: Db,
    namer: DownloadNamer = createDownloadNamer(db, userId),
): Promise<
    | {
          ok: true;
          active: NonNullable<Awaited<ReturnType<typeof loadActiveVersion>>>;
          filename: string;
          doc: { project_id?: string | null; org_id?: string | null };
      }
    | { ok: false; kind: "not_found"; detail: string }
    | ServiceFailure
> {
    const access = await ensureDocumentAccess(documentId, userId, userEmail, db);
    if (!access.ok)
        return { ok: false, kind: "not_found", detail: "Document not found" };

    const active = await loadActiveVersion(documentId, db, versionIdParam);
    if (!active)
        return { ok: false, kind: "not_found", detail: "No file available" };

    // A signed URL (or a file handed to a connected application) cannot be
    // revoked once issued: the check is on issuing it, for the row actually
    // resolved (?version_id= may name any live version).
    const releasable = await assertVersionReleasable(db, active);
    if (!releasable.ok) return releasable;

    try {
        const [filename] = await namer([versionToName(access.doc, active)]);
        return { ok: true, active, filename: filename!, doc: access.doc };
    } catch (error) {
        return internalFailure(error);
    }
}

export async function getDownloadUrl(
    documentId: string,
    userId: string,
    userEmail: string | undefined,
    versionIdParam: string | null,
    db: Db,
): Promise<
    // `downloaded` is what the route records before the link is handed out.
    | { ok: true; payload: Record<string, unknown>; downloaded: DownloadedFile }
    | { ok: false; kind: "not_found"; detail: string }
    | { ok: false; kind: "storage"; detail: string }
    | ServiceFailure
> {
    const resolved = await resolveDownloadableVersion(documentId, userId, userEmail, versionIdParam, db);
    if (!resolved.ok) return resolved;
    const { active, filename: downloadFilename, doc } = resolved;
    const url = await getSignedUrl(active.storage_path, 3600, downloadFilename);
    if (!url)
        return { ok: false, kind: "storage", detail: "Storage not configured" };

    return {
        ok: true,
        payload: {
            url,
            document_id: documentId,
            filename: downloadFilename,
            version_id: active.id,
            // Lets the frontend decide between DocView (PDF.js) and DocxView
            // (docx-preview) without a follow-up round-trip.
            has_pdf_rendition: !!active.pdf_storage_path,
        },
        downloaded: {
            documentId,
            versionId: active.id,
            projectId: doc.project_id,
            orgId: doc.org_id,
            title: downloadFilename,
            sha256: active.content_sha256,
            bytes: active.size_bytes,
        },
    };
}

// ---------------------------------------------------------------------------
// One document's file, for a connected application
// ---------------------------------------------------------------------------

/**
 * The most bytes one exported file may carry: the file travels inside one
 * tool reply (base64, a third larger), so it is bounded well below what a
 * conversation can hold. A larger file is downloaded in LiTT.
 */
export const DOCUMENT_EXPORT_MAX_BYTES = 5 * 1024 * 1024;

/** `original`: the stored file; `with_reasons`: with each pending change's reason in the margin; `clean`: every change accepted, no comments. */
export const EXPORT_VARIANTS = ["original", "with_reasons", "clean"] as const;
export type ExportVariant = (typeof EXPORT_VARIANTS)[number];

/** What a Word file made for an export carries. A count is null when it cannot be told (changes of an older version). */
export type DocumentExportContents = {
    comments_kept: number;
    comments_removed: number;
    pending_changes_marked: number | null;
    pending_changes_without_reason: number | null;
    reasons_added: number;
    /** Reasons this reader is not to see. */
    reasons_withheld: number;
    /** Reasons whose change is not in the file as recorded, or takes no comment. */
    reasons_not_added: number;
};

export type DocumentExportFile = {
    document_id: string;
    version_id: string;
    version_number: number | null;
    /** The name the web's download gives the file (a variant adds its mark). */
    filename: string;
    file_type: string | null;
    size_bytes: number;
    content_sha256: string | null;
    /** Only of a file that is made, not the stored one. */
    contents?: DocumentExportContents;
};

type ExportAsk = {
    documentId: string;
    userId: string;
    userEmail: string | undefined;
    versionId?: string | null;
    variant?: ExportVariant;
    /** Who the file is for: comments and reasons not for them are left out. */
    audience?: CommentAudience;
    /** Shared by a request that takes several documents, so a workspace's convention is read once. */
    namer?: DownloadNamer;
};

/** The name the file leaves with: the convention's, with the variant's mark when the file is made. */
async function exportName(db: Db, ask: ExportAsk, located: Located): Promise<string> {
    const variant = ask.variant ?? "original";
    return variant === "original"
        ? located.file.filename
        : cleanCopyFilename(located.file.filename, await readAnnexLocale(db, ask.userId), new Set(), variant === "clean" ? "clean" : "reasons");
}

/** The stored file goes out as it is, never opened. */
const asStored = (ask: ExportAsk) => (ask.variant ?? "original") === "original" && (ask.audience ?? "internal") === "internal";

type Active = NonNullable<Awaited<ReturnType<typeof loadActiveVersion>>>;
type Located = { ok: true; file: DocumentExportFile; storagePath: string; active: Active };

async function locateExport(
    db: Db,
    ask: ExportAsk,
): Promise<
    | Located
    | { ok: false; kind: "not_found"; detail: string }
    | ServiceFailure
> {
    const resolved = await resolveDownloadableVersion(ask.documentId, ask.userId, ask.userEmail, ask.versionId ?? null, db, ask.namer);
    if (!resolved.ok) return resolved;
    const { active, filename } = resolved;
    let metadata: Awaited<ReturnType<typeof headFile>>;
    try {
        metadata = await headFile(active.storage_path);
    } catch (error) {
        return internalFailure(error);
    }
    if (!metadata) return { ok: false, kind: "not_found", detail: "Document bytes not available" };
    return {
        ok: true,
        storagePath: active.storage_path,
        active,
        file: {
            document_id: ask.documentId,
            version_id: active.id,
            version_number: active.version_number,
            filename,
            file_type: active.file_type,
            size_bytes: metadata.size,
            content_sha256: active.content_sha256,
        },
    };
}

const exportTooLarge = () =>
    failure(
        "validation",
        "This file is larger than a conversation can carry. Download it in LiTT.",
        "file_too_large",
    );

async function storedBytes(
    located: Located,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; kind: "not_found"; detail: string } | ServiceFailure> {
    if (located.file.size_bytes > DOCUMENT_EXPORT_MAX_BYTES) return exportTooLarge();
    let buffer: ArrayBuffer | null;
    try {
        buffer = await downloadFile(located.storagePath);
    } catch (error) {
        return internalFailure(error);
    }
    if (!buffer) return { ok: false, kind: "not_found", detail: "Document bytes not available" };
    if (buffer.byteLength > DOCUMENT_EXPORT_MAX_BYTES) return exportTooLarge();
    return { ok: true, bytes: Buffer.from(buffer) };
}

type Made = { bytes: Buffer; filename: string; contents: DocumentExportContents };

/**
 * The Word file a variant or a narrower audience sends, made in memory from the
 * stored one and never stored. The one path for what step 1 announces and what
 * step 2 sends.
 */
async function makeExportFile(
    db: Db,
    ask: ExportAsk,
    located: Located,
): Promise<{ ok: true; made: Made } | { ok: false; kind: "not_found"; detail: string } | ServiceFailure> {
    const { active } = located;
    const variant = ask.variant ?? "original";
    const audience = ask.audience ?? "internal";
    if ((active.file_type ?? "").toLowerCase() !== "docx")
        return failure("validation", "Only a Word document can be exported with reasons, as a clean copy or for a narrower audience.", "not_a_word_document");
    // The pending changes are those of the current version.
    let current: boolean;
    let changes: ExportChange[] = [];
    try {
        current = (await loadActiveVersion(ask.documentId, db))?.id === active.id;
        if (variant === "with_reasons" && !current)
            return failure("conflict", "Reasons can only be added to the current version of the document.", VERSION_CHANGED_CODE);
        if (variant !== "clean" && current) changes = await readPendingChangeMarks(db, ask.documentId);
    } catch (error) {
        return internalFailure(error);
    }
    let made: Awaited<ReturnType<typeof exportBytes>> | Awaited<ReturnType<typeof cleanCopyBytes>> | null;
    try {
        const read = await withLargeFileTurn(active.size_bytes, async () => {
            const stored = await storedBytes(located);
            if (!stored.ok) return stored;
            return {
                ok: true as const,
                made: variant === "clean"
                    ? await cleanCopyBytes(stored.bytes, "remove")
                    : await exportBytes(stored.bytes, { audience, changes, addReasons: variant === "with_reasons" }),
            };
        });
        if (!read.ok) return read;
        made = read.made;
    } catch (error) {
        if (error instanceof ExtractionLimitError) return exportTooLarge();
        if (error instanceof ExtractionBusyError) return failure("unavailable", "Export is busy. Try again in a moment.");
        reportError(error, { tags: { component: "documents", operation: "documents.export" } });
        // Fails closed: nothing is sent when the file asked for cannot be made whole.
        return failure("validation", "This document could not be prepared for that export, so nothing was sent.", CLEAN_COPY_UNREADABLE_CODE);
    }
    if (made.tooLarge || made.bytes.byteLength > DOCUMENT_EXPORT_MAX_BYTES) return exportTooLarge();
    const counts = "counts" in made ? made.counts : undefined;
    const filename = await exportName(db, ask, located);
    return {
        ok: true,
        made: {
            bytes: made.bytes,
            filename,
            contents: {
                comments_kept: counts?.commentsKept ?? 0,
                comments_removed: counts?.commentsRemoved ?? ("commentsRemoved" in made ? made.commentsRemoved : 0),
                // A clean copy has nothing pending; an older version's pending changes are not on record.
                pending_changes_marked: counts ? (current ? counts.changesMarked : null) : 0,
                pending_changes_without_reason: counts ? (current ? counts.changesWithoutReason : null) : 0,
                reasons_added: counts?.reasonsAdded ?? 0,
                reasons_withheld: counts?.reasonsWithheld ?? 0,
                reasons_not_added: counts?.reasonsNotAdded ?? 0,
            },
        },
    };
}

/**
 * What exporting this document would send: the first step of the confirmation
 * inside the chat. The stored file is not read; a file that is made is made
 * here the same way it will be sent, and only its counts leave.
 */
export async function describeDocumentExport(
    db: Db,
    ask: ExportAsk,
): Promise<
    | { ok: true; file: DocumentExportFile }
    | { ok: false; kind: "not_found"; detail: string }
    | ServiceFailure
> {
    const located = await locateExport(db, ask);
    if (!located.ok) return located;
    if (asStored(ask)) return located.file.size_bytes > DOCUMENT_EXPORT_MAX_BYTES ? exportTooLarge() : { ok: true, file: located.file };
    const built = await makeExportFile(db, ask, located);
    if (!built.ok) return built;
    const { filename, contents, bytes } = built.made;
    return { ok: true, file: { ...located.file, filename, contents, size_bytes: bytes.byteLength } };
}

/**
 * The download rule for that export with no file read: the version it would be,
 * its content hash and its name. `size_bytes` is what would leave only when
 * `storedAsIs`; a file that is made has its own size once made.
 */
export async function locateDocumentExport(
    db: Db,
    ask: ExportAsk,
): Promise<
    | { ok: true; file: DocumentExportFile; storedAsIs: boolean }
    | { ok: false; kind: "not_found"; detail: string }
    | ServiceFailure
> {
    const located = await locateExport(db, ask);
    if (!located.ok) return located;
    return { ok: true, storedAsIs: asStored(ask), file: { ...located.file, filename: await exportName(db, ask, located) } };
}

/**
 * The bytes of that file. Every check runs again (access, seal, size); the
 * bytes are only read or made in memory, never stored, so no storage is asked for.
 */
export async function readDocumentExport(
    db: Db,
    ask: ExportAsk,
): Promise<
    | { ok: true; file: DocumentExportFile & { sha256: string }; bytes: Buffer }
    | { ok: false; kind: "not_found"; detail: string }
    | ServiceFailure
> {
    const located = await locateExport(db, ask);
    if (!located.ok) return located;
    let out: { bytes: Buffer; filename: string; contents?: DocumentExportContents };
    if (asStored(ask)) {
        const stored = await storedBytes(located);
        if (!stored.ok) return stored;
        out = { bytes: stored.bytes, filename: located.file.filename };
    } else {
        const built = await makeExportFile(db, ask, located);
        if (!built.ok) return built;
        out = built.made;
    }
    const { bytes, filename, contents } = out;
    return {
        ok: true,
        bytes,
        file: {
            ...located.file,
            filename,
            ...(contents ? { contents } : {}),
            size_bytes: bytes.byteLength,
            sha256: createHash("sha256").update(bytes).digest("hex"),
        },
    };
}

// ---------------------------------------------------------------------------
// Raw file bytes
// ---------------------------------------------------------------------------

/**
 * Locate the active version's source object (or a specific version selected
 * with `versionIdParam`) so the route can stream it. Unlike the display path
 * this never substitutes a generated PDF rendition. Only the object's
 * metadata is read here: the route opens the read stream itself so `res`
 * applies backpressure to the object-storage read.
 *
 * `filename` is the stored name, which is what a reader inside LiTT keeps.
 * Whoever sends the file to a person names `version` by the convention
 * (docs/download-naming.md).
 */
export async function getFileStreamSource(
    documentId: string,
    userId: string,
    userEmail: string | undefined,
    versionIdParam: string | null,
    db: Db,
): Promise<
    | {
          ok: true;
          storagePath: string;
          fileType: string | null;
          size: number;
          filename: string;
          version: VersionToName;
          versionId: string;
          contentSha256: string | null;
          /** Why the version may not leave LiTT, when it may not: the view is still served (uncached), a request to keep the file is refused with it. */
          held: ServiceFailure | null;
      }
    | { ok: false; detail: string }
> {
    const access = await ensureDocumentAccess(documentId, userId, userEmail, db);
    if (!access.ok) return { ok: false, detail: "Document not found" };

    const active = await loadActiveVersion(documentId, db, versionIdParam);
    if (!active) return { ok: false, detail: "No file available" };
    const metadata = await headFile(active.storage_path);
    if (!metadata) return { ok: false, detail: "Document bytes not available" };
    const releasable = await assertVersionReleasable(db, active);

    return {
        ok: true,
        storagePath: active.storage_path,
        fileType: active.file_type,
        size: metadata.size,
        filename: active.filename?.trim() || "Untitled document.docx",
        version: versionToName(access.doc, active),
        versionId: active.id,
        contentSha256: active.content_sha256,
        held: releasable.ok ? null : releasable,
    };
}
