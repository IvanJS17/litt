import {
    captureInlineDocumentCleanup,
    completeInlineDocumentCleanup,
} from "./documents.cleanupJobs";
import {
    copyDocumentVersionFiles,
    sourceContentSha256,
    sourceStoredBytes,
} from "./documents.copyFiles";
import { StorageQuotaExceededError } from "../../lib/storageQuota";
import { activateDocumentVersion, createDocumentVersion } from "./documents.lifecycle";
import { storedBytesOf, writeOverPendingChanges, type OutsideFile } from "./documents.outsideFile";
import { isVersionConflict } from "./documents.markdown";
// Version lifecycle for documents: listing, creating one from another
// document's bytes, renaming, and deleting versions.
//
// Uploading bytes is NOT here: browser clients create versions through the
// direct object-storage upload-session protocol (modules/uploads), and the
// former multipart endpoints answer 410.

import { AppError } from "../../lib/appError";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { profileAttributionName } from "../../lib/userLookup";
import { selectInBatches } from "../../lib/batchedQuery";
import { reportError } from "../../lib/observability/report";
import {
    deleteFileBestEffort,
    downloadFile,
    uploadFile,
    versionStorageKey,
} from "../../lib/storage";
import { convertedPdfKey, docxToPdf } from "../../lib/convert";
import { CONVERSION_WAIT_MS } from "../../lib/conversionLimits";
import { withClaimBeforeRead } from "../../lib/extraction/largeFile";
import { ExtractionBusyError } from "../../lib/extraction/limits";
import { enqueueConversion } from "../../lib/queue/conversionQueue";
import { currentDocumentName, keptFilename, loadActiveVersion } from "../../lib/documentVersions";
import { creatorScopedAllowed } from "../../lib/access";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import {
    documentSuffix,
    requiresLibreOfficeTextExtraction,
} from "../../lib/documentTypes";
import { deleteDocumentAndVersionFiles, type Db } from "./documents.shared";
import { canManageDocument, ensureDocumentAccess } from "./documents.access";
import { mayApproveTrainingVersion } from "./documents.trainingApproval";
import { mayViewAuthorship } from "./documents.authorship";
import { heldVersionIdsOrSealed, type SealStage } from "../../lib/trainingRelease";

// ---------------------------------------------------------------------------
// Which document a version belongs to
// ---------------------------------------------------------------------------

/**
 * The document of each of these versions, deleted versions included; an id
 * that names no version has no entry. Read only, and no access check: the
 * caller asks about documents it has already decided the person may see.
 */
export async function documentIdsOfVersions(db: Db, versionIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await selectInBatches<{ id: string; document_id: string }>("documents of versions", versionIds, (batch) =>
        db.from("document_versions").select("id, document_id").in("id", batch),
    );
    return new Map(rows.map((row) => [row.id, row.document_id]));
}

// ---------------------------------------------------------------------------
// Versions list
// ---------------------------------------------------------------------------

export async function listVersions(
    documentId: string,
    userId: string,
    userEmail: string | undefined,
    db: Db,
): Promise<
    | { ok: true; current_version_id: string | null; versions: unknown[] }
    | { ok: false; detail: string }
> {
    const access = await ensureDocumentAccess(
        documentId,
        userId,
        userEmail,
        db,
        {
            select:
                "id, current_version_id, user_id, project_id, org_id, skill_id",
        },
    );
    if (!access.ok) return { ok: false, detail: "Document not found" };

    const { data: rows } = await db
        .from("document_versions")
        .select(
            "id, version_number, source, created_at, filename, file_type, size_bytes, page_count, textless_page_count, deleted_at, deleted_by, content_sha256, training_stage, training_author_user_id, label, created_by, via_client_id",
        )
        .eq("document_id", documentId)
        .order("created_at", { ascending: true });

    return {
        ok: true,
        current_version_id: access.doc.current_version_id ?? null,
        versions: await withTrainingRelease(
            db,
            access,
            userId,
            await withCreatorNames(db, (rows ?? []) as (TrainingVersionRow & { created_by?: string | null })[]),
        ),
    };
}

type CreatorNamed<T> = { [K in keyof T as K extends "created_by" ? never : K]: T[K] } & { created_by_name: string | null };

/**
 * `created_by_name`: who made each version, as their tracked changes are signed;
 * null when it was not recorded or the account is gone. The id stays on the server.
 */
export async function withCreatorNames<T extends { created_by?: string | null }>(
    db: Db,
    rows: T[],
): Promise<CreatorNamed<T>[]> {
    const ids = [...new Set(rows.flatMap((row) => (row.created_by ? [row.created_by] : [])))];
    const names = new Map<string, string>();
    if (ids.length) {
        const profiles = await selectInBatches<{ user_id: string; display_name: string | null; email: string | null }>(
            "version creators",
            ids,
            (batch) => db.from("user_profiles").select("user_id, display_name, email").in("user_id", batch),
        );
        for (const profile of profiles) names.set(profile.user_id, profileAttributionName(profile, ""));
    }
    return rows.map(({ created_by, ...row }) => ({
        ...row,
        created_by_name: (created_by && names.get(created_by)) || null,
    })) as unknown as CreatorNamed<T>[];
}

type TrainingVersionRow = {
    id: string;
    content_sha256: string | null;
    training_stage: SealStage;
    training_author_user_id: string | null;
    [column: string]: unknown;
};

/**
 * LiTT training (docs/training.md): per version, whether it may not leave
 * LiTT yet (`training_held`) and whether the caller may approve it
 * (`training_can_approve`). The author's id stays on the server.
 */
async function withTrainingRelease(
    db: Db,
    access: Parameters<typeof mayApproveTrainingVersion>[1],
    userId: string,
    rows: TrainingVersionRow[],
): Promise<Record<string, unknown>[]> {
    const held = await heldVersionIdsOrSealed(db, rows);
    // Shared by the rows: the stage and mentor relation do not change per row.
    const authorshipMemo = new Map<string, Promise<boolean>>();
    return Promise.all(
        rows.map(async ({ training_author_user_id: author, content_sha256: _hash, ...row }) => {
            const isHeld = held.has(row.id);
            const canApprove =
                isHeld && !!author && !row.deleted_at
                    ? await mayApproveTrainingVersion(db, access, userId, author).catch(() => false)
                    : false;
            // Whether the panel of estimated authorship is offered
            // (documents.authorship.ts decides who may read it).
            const authorship = row.deleted_at
                ? false
                : await mayViewAuthorship(
                      db,
                      access,
                      userId,
                      author,
                      isHeld && !!author ? canApprove : undefined,
                      authorshipMemo,
                  ).catch(() => false);
            return {
                ...row,
                training_held: isHeld,
                training_can_approve: canApprove,
                training_authorship: authorship,
            };
        }),
    );
}

// ---------------------------------------------------------------------------
// Create version from another document
// ---------------------------------------------------------------------------

export async function createVersionFromDocument(
    params: {
        documentId: string;
        sourceDocumentId: string;
        userId: string;
        userEmail: string | undefined;
    },
    db: Db,
): Promise<
    | { ok: true; version: unknown }
    | {
          ok: false;
          kind:
              | "target_not_found"
              | "target_forbidden"
              | "source_not_found"
              | "source_not_owner"
              | "source_no_active"
              | "storage_quota_exceeded";
          detail: string;
      }
    // Internal failures carry the cause as an AppError: the route hands it to
    // sendInternalError, which reports it once with the kind and the code
    // (a failed RPC's SQLSTATE, a storage SDK's error) on the event.
    | {
          ok: false;
          kind: "storage_write" | "version_insert" | "source_delete";
          detail: string;
          error: AppError;
      }
> {
    const {
        documentId,
        sourceDocumentId,
        userId,
        userEmail,
    } = params;

    const targetAccess = await ensureDocumentAccess(
        documentId,
        userId,
        userEmail,
        db,
    );
    // Adding a version mutates the target, so read access is not enough:
    // a viewer-only skill share must not be able to write into it.
    if (!targetAccess.ok)
        return {
            ok: false,
            kind: "target_not_found",
            detail: "Document not found",
        };
    // Same split as the version routes: a Viewer who can open the target is
    // refused with the reason, not told the document vanished.
    if (!can(targetAccess.projectRole, "content.edit"))
        return {
            ok: false,
            kind: "target_forbidden",
            detail: DOCUMENT_EDIT_FORBIDDEN,
        };
    const targetDoc = targetAccess.doc;

    const sourceAccess = await ensureDocumentAccess(
        sourceDocumentId,
        userId,
        userEmail,
        db,
    );
    if (!sourceAccess.ok)
        return {
            ok: false,
            kind: "source_not_found",
            detail: "Source document not found",
        };
    const sourceDoc = sourceAccess.doc;
    const willDeleteSource =
        (sourceDoc.project_id &&
            targetDoc.project_id &&
            sourceDoc.project_id === targetDoc.project_id) ||
        (!sourceDoc.project_id &&
            !targetDoc.project_id &&
            sourceDoc.user_id === userId &&
            targetDoc.user_id === userId);
    // The space a document fills comes from its organization (a personal
    // document has none), as the storage quota reads it: a move that crosses
    // from one space into another does grow the destination.
    const staysInOneSpace =
        willDeleteSource &&
        ((sourceDoc.project_id && sourceDoc.project_id === targetDoc.project_id) ||
            (sourceDoc.org_id ?? null) === (targetDoc.org_id ?? null));
    if (
        willDeleteSource &&
        !creatorScopedAllowed(sourceAccess, sourceDoc.user_id)
    ) {
        return {
            ok: false,
            kind: "source_not_owner",
            detail: "Only the source document's creator can move it into a version.",
        };
    }

    const active = await loadActiveVersion(sourceDocumentId, db);
    if (!active)
        return {
            ok: false,
            kind: "source_no_active",
            detail: "Source document has no active version.",
        };
    const sourceType = active.file_type ?? "";

    // The bytes come from the source; the document keeps its own name.
    const sourceName = active.filename?.trim() || "Untitled document";
    const suffix = sourceType || documentSuffix(sourceName);
    const filename = keptFilename(await currentDocumentName(db, documentId), suffix);
    const versionSlug = crypto.randomUUID().replace(/-/g, "");
    const key = versionStorageKey(userId, documentId, versionSlug, sourceName);
    let pdfStoragePath: string | null = null;

    let storedBytes: number;
    let contentHash: string;
    try {
        // Settled before anything is written: the size the copy is asked with
        // is the size it records, and a hash that cannot be taken refuses the
        // copy while nothing exists yet.
        storedBytes = await sourceStoredBytes(active);
        contentHash = await sourceContentSha256(active);
        ({ pdfStoragePath } = await copyDocumentVersionFiles({
            source: { ...active, file_type: suffix, size_bytes: storedBytes },
            storagePath: key,
            pdfStoragePath: convertedPdfKey(userId, documentId, versionSlug),
            rendition: "optional",
            // A move inside one space (the source is deleted below) adds
            // nothing to it; any other copy asks the space it fills.
            room: staysInOneSpace
                ? null
                : {
                      db,
                      userId,
                      purpose: "document_version_create",
                      destination: { document_id: documentId },
                  },
        }));
    } catch (e) {
        if (e instanceof StorageQuotaExceededError)
            return {
                ok: false,
                kind: "storage_quota_exceeded",
                detail: "Storage space is full.",
            };
        return {
            ok: false,
            kind: "storage_write",
            detail: "Failed to create new version.",
            error:
                e instanceof AppError
                    ? e
                    : new AppError(
                          "storage.copy_failed",
                          "[versions/copy] storage write failed",
                          { cause: e },
                      ),
        };
    }

    let deferConversion = false;
    if (suffix === "pdf") {
        pdfStoragePath = key;
    } else if (!active.pdf_storage_path && requiresLibreOfficeTextExtraction(suffix)) {
        // Only reached when the source has no rendition to copy — this is the
        // one branch of the copy flow that pays for LibreOffice, so it's the
        // branch the conversion queue takes over when the flag is on.
        if (process.env.ASYNC_DOCUMENT_CONVERSION === "true") {
            deferConversion = true;
        } else {
            try {
                // Only here are the bytes read into memory, and only once it is this conversion's turn.
                const pdfBuf = await withClaimBeforeRead(storedBytes, CONVERSION_WAIT_MS, async () => {
                    const bytes = await downloadFile(active.storage_path);
                    if (!bytes) throw new Error("copy_source_unavailable");
                    return docxToPdf(Buffer.from(bytes));
                });
                const pdfKey = convertedPdfKey(userId, documentId, versionSlug);
                await uploadFile(
                    pdfKey,
                    pdfBuf.buffer.slice(
                        pdfBuf.byteOffset,
                        pdfBuf.byteOffset + pdfBuf.byteLength,
                    ) as ArrayBuffer,
                    "application/pdf",
                );
                pdfStoragePath = pdfKey;
            } catch (err) {
                if (err instanceof ExtractionBusyError) {
                    // Retry later, not "no rendition": the conversion queue
                    // fills it in.
                    deferConversion = true;
                } else {
                    // Non-fatal: the version keeps its source without a rendition.
                    // docxToPdf throws a conversion.* AppError, so the report
                    // names the kind; the same object is logged so the console
                    // bridge files no second event.
                    reportError(err, {
                        level: "warning",
                        tags: { stage: "docx-to-pdf" },
                        extra: { document_id: documentId },
                    });
                    console.error(
                        "[versions/copy] Office→PDF conversion failed",
                        { error: err },
                    );
                }
            }
        }
    }

    let written;
    try {
        written = await writeOverPendingChanges(
            db,
            {
                documentId,
                next: () => ({ storagePath: key, fileType: suffix || null, size: storedBytes, read: () => storedBytesOf(key) }),
            },
            (overPendingChanges) =>
                createDocumentVersion(
                    db,
                    {
                        // The bytes are the source version's: its seal, not the actor's.
                        authorship: { kind: "copy", sourceVersionId: active.id },
                        document_id: documentId,
                        storage_path: key,
                        pdf_storage_path: pdfStoragePath,
                        source: "user_upload",

                        filename: filename,
                        file_type: sourceType || null,
                        size_bytes: storedBytes,
                        page_count: active.page_count,
                        textless_page_count: active.textless_page_count,
                        content_sha256: contentHash,
                    },
                    { overPendingChanges },
                ),
        );
    } catch (error) {
        // The pending changes could not be looked for: no version names the copy.
        await Promise.all([...new Set([key, pdfStoragePath])].flatMap((path) => (path ? [deleteFileBestEffort(path, "version-copy-unwritten")] : [])));
        throw error;
    }
    const { data: versionRow, error: verErr, changes } = written;
    if (verErr || !versionRow) {
        return {
            ok: false,
            kind: "version_insert",
            detail: "Failed to record new version.",
            error: new AppError(
                "db.rpc_failed",
                "[versions/copy] insert failed",
                { cause: verErr ?? new Error("version_insert_returned_no_data") },
            ),
        };
    }

    if (deferConversion) {
        await enqueueConversion({
            documentId,
            versionId: versionRow.id as string,
            userId,
            storagePath: key,
            fileType: suffix,
            pdfKey: convertedPdfKey(userId, documentId, versionSlug),
            finalizeDocumentStatus: false,
        });
    }

    if (willDeleteSource) {
        const { error: deleteErr } = await deleteDocumentAndVersionFiles(
            db,
            sourceDocumentId,
        );
        if (deleteErr) {
            return {
                ok: false,
                kind: "source_delete",
                detail: "Failed to delete source document.",
                error: new AppError(
                    "db.query_failed",
                    "[versions/copy] source document delete failed",
                    { cause: deleteErr },
                ),
            };
        }
    }

    const {
        id,
        version_number,
        source,
        created_at,
        filename: savedFilename,
    } = versionRow;
    return {
        ok: true,
        version: {
            id,
            version_number,
            source,
            created_at,
            filename: savedFilename,
            ...changes,
        },
    };
}

// ---------------------------------------------------------------------------
// Rename a version
// ---------------------------------------------------------------------------

export async function renameVersion(
    params: {
        documentId: string;
        versionId: string;
        rawFilename: unknown;
        userId: string;
        userEmail: string | undefined;
    },
    db: Db,
): Promise<
    | { ok: true; version: unknown }
    | { ok: false; detail: string; status?: number }
> {
    const { documentId, versionId, rawFilename, userId, userEmail } = params;

    const access = await ensureDocumentAccess(
        documentId,
        userId,
        userEmail,
        db,
    );
    // A document a Viewer can open has not disappeared — say so, instead of
    // reporting the read-only tier as a missing row.
    if (!access.ok) return { ok: false, detail: "Document not found" };
    if (!can(access.projectRole, "content.edit"))
        return { ok: false, status: 403, detail: DOCUMENT_EDIT_FORBIDDEN };

    const filename =
        typeof rawFilename === "string" && rawFilename.trim()
            ? rawFilename.trim().slice(0, 200)
            : null;

    const { data: updated, error } = await db
        .from("document_versions")
        .update({ filename })
        .eq("id", versionId)
        .eq("document_id", documentId)
        .is("deleted_at", null)
        .select(
            "id, version_number, source, created_at, filename, file_type, size_bytes, page_count, textless_page_count",
        )
        .single();
    if (error || !updated) {
        return { ok: false, detail: "Version not found" };
    }
    return { ok: true, version: updated };
}

// ---------------------------------------------------------------------------
// Label a version
// ---------------------------------------------------------------------------

export const MAX_VERSION_LABEL_CHARS = 120;

export const VERSION_LABEL_RULE = `A label is one line of 1 to ${MAX_VERSION_LABEL_CHARS} characters, without spaces at either end.`;

/** One line: no space at either end, no line break or other control character. */
export const isVersionLabel = (label: string): boolean =>
    label === label.trim() &&
    label.length > 0 &&
    Array.from(label).length <= MAX_VERSION_LABEL_CHARS &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(label);

/**
 * Puts or removes (null) the label of a live version, current or earlier. It
 * changes no file and makes no version; the same rights as renaming one.
 */
export async function setVersionLabel(
    params: {
        documentId: string;
        versionId: string;
        label: string | null;
        userId: string;
        userEmail: string | undefined;
    },
    db: Db,
): Promise<ServiceResult<{ id: string; label: string | null }>> {
    const { documentId, versionId, label, userId, userEmail } = params;

    const access = await ensureDocumentAccess(documentId, userId, userEmail, db);
    if (!access.ok) {
        if (access.kind === "error") return internalFailure(access.error);
        return failure("not_found", "Document not found");
    }
    if (!can(access.projectRole, "content.edit"))
        return failure("forbidden", DOCUMENT_EDIT_FORBIDDEN);
    if (label !== null && !isVersionLabel(label))
        return failure("validation", VERSION_LABEL_RULE, "invalid_arguments");

    const { data: updated, error } = await db
        .from("document_versions")
        .update({ label })
        .eq("id", versionId)
        .eq("document_id", documentId)
        .is("deleted_at", null)
        .select("id, label")
        .maybeSingle();
    if (error) return internalFailure(error);
    if (!updated) return failure("not_found", "Version not found");
    return ok(updated as { id: string; label: string | null });
}

// ---------------------------------------------------------------------------
// Delete a version
// ---------------------------------------------------------------------------

/** The version `delete_document_version` makes current when the current one is deleted, as its file; null when there is no other. */
async function versionAfterDeleting(db: Db, documentId: string, versionId: string): Promise<OutsideFile | null> {
    const { data, error } = await db
        .from("document_versions")
        .select("id, storage_path, file_type, size_bytes")
        .eq("document_id", documentId)
        .neq("id", versionId)
        .is("deleted_at", null)
        .order("version_number", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(1)
        .maybeSingle();
    if (error) throw new AppError("db.query_failed", "[versions/delete] next version read failed", { cause: error });
    const next = data as { id: string; storage_path: string; file_type: string | null; size_bytes: number | null } | null;
    if (!next) return null;
    return {
        versionId: next.id,
        storagePath: next.storage_path,
        fileType: next.file_type,
        size: next.size_bytes,
        read: () => storedBytesOf(next.storage_path),
    };
}

export async function deleteVersion(
    documentId: string,
    versionId: string,
    userId: string,
    userEmail: string | undefined,
    db: Db,
): Promise<
    | { ok: true; payload: Record<string, unknown> }
    | {
          ok: false;
          kind:
              | "doc_not_found"
              | "version_not_found"
              | "only_version"
              | "version_forbidden";
          detail: string;
      }
    // Every DB failure on this path is an opaque internal error — the route
    // hands the raw error to sendInternalError rather than echoing it.
    | { ok: false; kind: "db"; error: unknown }
> {
    const access = await ensureDocumentAccess(
        documentId,
        userId,
        userEmail,
        db,
        {
            select: "id, user_id, project_id, org_id, skill_id, current_version_id",
        },
    );
    // Deleting a version is creator-scoped (with the admin heir once the
    // creator's account is gone) AND needs current content.edit, so a creator
    // downgraded to Viewer cannot prune history (canManageDocument). Skill
    // documents are the exception: an editor on the skill share manages
    // its versions too. Versions carry no author column, so the scope is the
    // document's creator, who manages that document's history.
    //
    // Same split as the whole-document DELETE: a caller with no verdict is
    // told the row does not exist, and a caller who can open the document but
    // not delete this version is REFUSED by name. Collapsing both into 404
    // told a Viewer their version had vanished.
    if (!access.ok)
        return {
            ok: false,
            kind: "doc_not_found",
            detail: "Document not found",
        };
    if (!canManageDocument(access, access.doc))
        return {
            ok: false,
            kind: "version_forbidden",
            detail: "You do not have permission to delete this version.",
        };
    const keys = await captureInlineDocumentCleanup(db, {
        versionIds: [versionId],
    });
    const deletion = { p_document_id: documentId, p_version_id: versionId, p_actor_id: userId };
    // Deleting the current version makes another file current: its pending changes are looked for there.
    // Read before the delete, which takes the deleted version's path away.
    const { data, error } = await writeOverPendingChanges(
        db,
        {
            documentId,
            next: (current) => (current.id === versionId ? versionAfterDeleting(db, documentId, versionId) : null),
        },
        async (overPendingChanges) =>
            overPendingChanges
                ? await db.rpc("delete_document_version_over_pending_changes", { ...deletion, p_changes: overPendingChanges })
                : await db.rpc("delete_document_version", deletion),
    );
    if (error) return { ok: false, kind: "db", error };
    if (data?.kind === "only_version")
        return {
            ok: false,
            kind: "only_version",
            detail: "Cannot delete the only document version.",
        };
    if (data?.kind === "doc_not_found")
        return {
            ok: false,
            kind: "doc_not_found",
            detail: "Document not found",
        };
    if (data?.kind === "version_not_found")
        return {
            ok: false,
            kind: "version_not_found",
            detail: "Version not found",
        };
    if (!data?.deleted_version_id)
        return {
            ok: false,
            kind: "db",
            error: new Error("version_delete_returned_no_data"),
        };
    await completeInlineDocumentCleanup(db, keys);
    return { ok: true, payload: data };
}


// ---------------------------------------------------------------------------
// Back to the previous version («Volver a la versión anterior»)
// ---------------------------------------------------------------------------

export const DOCUMENT_EDITED_SINCE_CODE = "document_edited_since";
export const PREVIOUS_VERSION_GONE_CODE = "previous_version_gone";
export const NOT_AN_ASSISTANT_VERSION_CODE = "not_an_assistant_version";

export type RestorePreviousResult =
    | { ok: true; restored_version_id: string; restored_version_number: number | null; already: boolean; edits_withdrawn: number }
    | { ok: false; status: number; detail: string; code?: string; error?: unknown };

/**
 * Makes `restoreVersionId` the current version again, undoing what the assistant did in ONE turn
 * (every edit of the turn is the one version `fromVersionId`, see applyTrackedEditsToDocument).
 * Nothing is copied: activation moves the pointer, so it adds no stored bytes (storage rule 15).
 * Not an access change (no one gains or loses access); the person must be able to edit the document.
 *
 * Refused, without discarding anything, when the current version is no longer `fromVersionId`: the
 * person saved, accepted/rejected or edited after the turn, and going back would drop that work.
 * Deciding again is a no-op (`already`), never an error.
 */
export async function restorePreviousVersion(
    params: { documentId: string; fromVersionId: string; restoreVersionId: string; userId: string; userEmail: string | undefined },
    db: Db,
): Promise<RestorePreviousResult> {
    const { documentId, fromVersionId, restoreVersionId, userId, userEmail } = params;
    const access = await ensureDocumentAccess(documentId, userId, userEmail, db, {
        select: "id, current_version_id, user_id, project_id, org_id, skill_id",
    });
    if (!access.ok) return { ok: false, status: 404, detail: "Document not found" };
    if (!can(access.projectRole, "content.edit")) return { ok: false, status: 403, detail: DOCUMENT_EDIT_FORBIDDEN };

    const { data: rows, error } = await db
        .from("document_versions")
        .select("id, version_number, source, deleted_at, created_at")
        .eq("document_id", documentId)
        .in("id", [fromVersionId, restoreVersionId]);
    if (error) return { ok: false, status: 500, detail: "Could not read the versions", error };
    const byId = new Map(((rows ?? []) as { id: string; version_number: number | null; source: string | null; deleted_at: string | null; created_at?: string | null }[]).map((r) => [r.id, r]));
    const from = byId.get(fromVersionId);
    const to = byId.get(restoreVersionId);
    if (!from || from.deleted_at) return { ok: false, status: 404, detail: "Version not found" };
    if (from.source !== "assistant_edit")
        return { ok: false, status: 422, detail: "Only what the assistant wrote can be undone this way.", code: NOT_AN_ASSISTANT_VERSION_CODE };
    if (!to || to.deleted_at || (to.version_number ?? 0) >= (from.version_number ?? 0))
        return { ok: false, status: 409, detail: "The previous version no longer exists.", code: PREVIOUS_VERSION_GONE_CODE };

    const current = (access.doc as { current_version_id?: string | null }).current_version_id ?? null;
    if (current === restoreVersionId)
        return { ok: true, restored_version_id: restoreVersionId, restored_version_number: to.version_number, already: true, edits_withdrawn: 0 };
    if (current !== fromVersionId)
        return {
            ok: false,
            status: 409,
            detail: "The document was edited or saved after this turn; going back would discard that work. Open the version history to choose a version.",
            code: DOCUMENT_EDITED_SINCE_CODE,
        };

    // The pointer did not move, but the turn's version can be replaced IN PLACE (same row, new
    // bytes): the upload-processing path rewrites a version and stamps its `created_at` anew, which
    // the assistant's own edits never do. A row stamped after the newest edit of the turn is no
    // longer what the turn wrote: going back would drop that work, the same refusal as above.
    if (from.created_at) {
        const { data: newest, error: newestError } = await db
            .from("document_edits")
            .select("created_at")
            .eq("document_id", documentId)
            .eq("version_id", fromVersionId)
            .order("created_at", { ascending: false })
            .limit(1);
        if (newestError) return { ok: false, status: 500, detail: "Could not read the turn's edits", error: newestError };
        const last = (Array.isArray(newest) ? newest[0] : null) as { created_at?: string | null } | null;
        if (last?.created_at && Date.parse(from.created_at) > Date.parse(last.created_at))
            return {
                ok: false,
                status: 409,
                detail: "The document was edited or saved after this turn; going back would discard that work. Open the version history to choose a version.",
                code: DOCUMENT_EDITED_SINCE_CODE,
            };
    }

    const activation = await activateDocumentVersion(db, documentId, restoreVersionId, fromVersionId);
    if (activation.error && isVersionConflict(activation.error))
        return { ok: false, status: 409, detail: "The document changed while going back.", code: DOCUMENT_EDITED_SINCE_CODE };
    if (activation.error || !activation.activated) return { ok: false, status: 500, detail: "Could not go back to the previous version", error: activation.error };

    // The turn's changes are no longer in the file: they cannot stay pending.
    const { data: withdrawn } = await db
        .from("document_edits")
        .update({ status: "rejected", resolved_at: new Date().toISOString(), resolved_by: userId, resolved_via: "web" })
        .eq("document_id", documentId)
        .eq("version_id", fromVersionId)
        .eq("status", "pending")
        .select("id");
    return {
        ok: true,
        restored_version_id: restoreVersionId,
        restored_version_number: to.version_number,
        already: false,
        edits_withdrawn: Array.isArray(withdrawn) ? withdrawn.length : 0,
    };
}
