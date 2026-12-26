import { createHash } from "node:crypto";
import { selectAllByKey, selectInBatches } from "./batchedQuery";
import { ALLOWED_UPLOAD_TYPES, documentSuffix } from "./documentTypes";
import type { Db } from "./supabase";
import { heldVersionIdsOrSealed, type SealStage } from "./trainingRelease";

type Supa = Db;

/**
 * SHA-256 hex digest of a version's file bytes. Stored on
 * `document_versions.content_sha256` at write time so an export manifest can
 * prove a file matches the bytes the workspace held. Recompute whenever the
 * stored bytes change — a new version row, or an in-place overwrite.
 *
 * Accepts a typed-array view as well as a raw ArrayBuffer;
 * several call sites pass views into a larger backing buffer, so the offset
 * and length must be respected rather than hashing the whole buffer.
 */
export function contentSha256(bytes: ArrayBuffer | ArrayBufferView): string {
    const buf = ArrayBuffer.isView(bytes)
        ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : Buffer.from(bytes);
    return createHash("sha256").update(buf).digest("hex");
}

interface DocRow {
    id: string;
    latest_version_number?: number | null;
    [k: string]: unknown;
}

interface VersionPathRow extends DocRow {
    /** API/client alias for document_versions.filename of the active version. */
    filename?: string | null;
    /** Source revision, included only for callers that request it. */
    text_revision?: string | null;
    /** Set from document_versions.storage_path of the active version. */
    storage_path?: string | null;
    /** Set from document_versions.pdf_storage_path of the active version. */
    pdf_storage_path?: string | null;
    current_version_id?: string | null;
    /** Content hash of the active version, including in-place byte updates. */
    content_sha256?: string | null;
    /** The active version's pasante seal (docs/training.md), or null. */
    training_stage?: SealStage;
    /** Sealed and not approved for its current bytes: it may not leave LiTT. */
    training_held?: boolean;
    /** Set from document_versions.version_number of the active version. */
    active_version_number?: number | null;
    /** Active-version file metadata. */
    source?: string | null;
    file_type?: string | null;
    size_bytes?: number | null;
    page_count?: number | null;
    textless_page_count?: number | null;
    /** "processing" while a scan reading of the active version is running; null otherwise (the list row says so). */
    scan_reading?: "processing" | null;
}

export interface ActiveVersion {
    text_revision?: string;
    id: string;
    storage_path: string;
    pdf_storage_path: string | null;
    version_number: number | null;
    filename: string | null;
    source: string | null;
    file_type: string | null;
    size_bytes: number | null;
    page_count: number | null;
    textless_page_count: number | null;
    /** Current bytes' hash and pasante seal: what lib/trainingRelease reads. */
    content_sha256: string | null;
    training_stage: SealStage;
}

/**
 * Resolve storage paths for a document. Prefers the version pointed to by
 * `versionId` (if it belongs to this document); else falls back to
 * `documents.current_version_id`. Returns null if no usable version exists.
 *
 * After the storage_path/pdf_storage_path columns moved off `documents`,
 * every read-from-storage path goes through here.
 */
export async function loadActiveVersion(
    documentId: string,
    db: Supa,
    versionId?: string | null,
): Promise<ActiveVersion | null> {
    const { data: doc } = await db
        .from("documents")
        .select("current_version_id")
        .eq("id", documentId)
        .single();
    const targetVersionId =
        (typeof versionId === "string" && versionId) ||
        (doc?.current_version_id as string | undefined) ||
        null;
    if (!targetVersionId) return null;

    const { data: v } = await db
        .from("document_versions")
        .select(
            "id, document_id, storage_path, pdf_storage_path, version_number, filename, source, file_type, size_bytes, page_count, textless_page_count, content_sha256, training_stage, text_revision",
        )
        .eq("id", targetVersionId)
        .is("deleted_at", null)
        .single();
    if (!v || v.document_id !== documentId || !v.storage_path) return null;
    return {
        id: v.id as string,
        ...(typeof v.text_revision === "string" ? { text_revision: v.text_revision } : {}),
        storage_path: v.storage_path as string,
        pdf_storage_path: (v.pdf_storage_path as string | null) ?? null,
        version_number: (v.version_number as number | null) ?? null,
        filename: (v.filename as string | null) ?? null,
        source: (v.source as string | null) ?? null,
        file_type: (v.file_type as string | null) ?? null,
        size_bytes: (v.size_bytes as number | null) ?? null,
        page_count: (v.page_count as number | null) ?? null,
        textless_page_count:
            (v.textless_page_count as number | null) ?? null,
        content_sha256: (v.content_sha256 as string | null) ?? null,
        training_stage: (v.training_stage as SealStage) ?? null,
    };
}

/**
 * The name the document shows: its current version's, which is the one a rename
 * changes, and the one it keeps when a version comes into it (an edit, an
 * upload, a replaced file or a copy of another document; renaming is an action
 * of its own). A version with no name gets a neutral placeholder, not the name of
 * another version. A failed read throws, so that a document is never renamed by
 * one: read it before anything is written.
 */
export async function currentDocumentName(db: Supa, documentId: string): Promise<string> {
  const { data: document, error: documentError } = await db
    .from("documents")
    .select("current_version_id")
    .eq("id", documentId)
    .maybeSingle();
  if (documentError) throw documentError;
  const versionId = (document as { current_version_id?: string | null } | null)?.current_version_id;
  if (!versionId) return "Untitled document";
  const { data: version, error } = await db
    .from("document_versions")
    .select("filename")
    .eq("id", versionId)
    .eq("document_id", documentId)
    .maybeSingle();
  if (error) throw error;
  return (version as { filename?: string | null } | null)?.filename?.trim() || "Untitled document";
}

/** That name, with the extension of the bytes that came in. */
export function keptFilename(current: string, incomingType: string): string {
  if (!incomingType) return current;
  const suffix = documentSuffix(current);
  const stem = ALLOWED_UPLOAD_TYPES.has(suffix) ? current.slice(0, -suffix.length - 1) : current;
  return `${stem}.${incomingType}`;
}

/**
 * For a list of documents, look up the active version for each and merge
 * `storage_path` + `pdf_storage_path` onto the row. One round-trip per
 * {@link ID_FILTER_BATCH_SIZE} versions; a failed lookup throws rather than
 * silently nulling paths. Documents with no current_version_id retain null
 * paths.
 */
export async function attachActiveVersionPaths<T extends VersionPathRow>(
    db: Supa,
    docs: T[],
    includeTextRevision = false,
): Promise<T[]> {
    if (docs.length === 0) return docs;
    const versionIds = docs
        .map((d) => d.current_version_id)
        .filter((id): id is string => typeof id === "string");
    if (versionIds.length === 0) {
        for (const d of docs) {
            if (includeTextRevision) d.text_revision = null;
            d.scan_reading = null;
            d.filename = "Untitled document";
            d.storage_path = null;
            d.pdf_storage_path = null;
            d.source = null;
            d.file_type = null;
            d.size_bytes = null;
            d.page_count = null;
            d.textless_page_count = null;
            d.content_sha256 = null;
            d.training_stage = null;
            d.training_held = false;
        }
        return docs;
    }
    // Batched: one unbounded `.in()` used to exceed the gateway's URL limit
    // for large projects, and the ignored error left every storage_path null.
    const rows = await selectInBatches(
        "document version lookup",
        versionIds,
        (batch) =>
            db
                .from("document_versions")
                .select(
                    "id, storage_path, pdf_storage_path, version_number, filename, source, file_type, size_bytes, page_count, textless_page_count, content_sha256, training_stage, text_revision, document_version_ocr(status, source_revision)",
                )
                .in("id", batch)
                .is("deleted_at", null),
    );
    const byId = new Map<
        string,
        {
            storage_path: string | null;
            pdf_storage_path: string | null;
            version_number: number | null;
            filename: string | null;
            source: string | null;
            file_type: string | null;
            size_bytes: number | null;
            page_count: number | null;
            textless_page_count: number | null;
            text_revision?: string;
            content_sha256: string | null;
            training_stage: SealStage;
            scan_reading: "processing" | null;
        }
    >();
    for (const r of (rows ?? []) as {
        id: string;
        storage_path: string | null;
        pdf_storage_path: string | null;
        version_number: number | null;
        filename: string | null;
        source: string | null;
        file_type: string | null;
        size_bytes: number | null;
        page_count: number | null;
        textless_page_count: number | null;
        text_revision?: string;
        content_sha256: string | null;
        training_stage: SealStage;
        document_version_ocr?: { status?: string; source_revision?: string } | { status?: string; source_revision?: string }[] | null;
    }[]) {
        const reading = Array.isArray(r.document_version_ocr) ? r.document_version_ocr[0] : r.document_version_ocr;
        byId.set(r.id, {
            scan_reading: reading?.status === "processing" && reading.source_revision === r.text_revision ? "processing" : null,
            text_revision: r.text_revision,
            storage_path: r.storage_path ?? null,
            pdf_storage_path: r.pdf_storage_path ?? null,
            version_number: r.version_number ?? null,
            filename: r.filename ?? null,
            source: r.source ?? null,
            file_type: r.file_type ?? null,
            size_bytes: r.size_bytes ?? null,
            page_count: r.page_count ?? null,
            textless_page_count: r.textless_page_count ?? null,
            content_sha256: r.content_sha256 ?? null,
            training_stage: r.training_stage ?? null,
        });
    }
    const held = await heldVersionIdsOrSealed(
        db,
        ((rows ?? []) as { id: string; training_stage: SealStage; content_sha256: string | null }[]),
    );
    for (const d of docs) {
        const v = d.current_version_id ? byId.get(d.current_version_id) : null;
        if (includeTextRevision) d.text_revision = v?.text_revision ?? null;
        d.storage_path = v?.storage_path ?? null;
        d.pdf_storage_path = v?.pdf_storage_path ?? null;
        d.active_version_number = v?.version_number ?? null;
        d.filename = v?.filename?.trim() || "Untitled document";
        d.source = v?.source ?? null;
        d.file_type = v?.file_type ?? null;
        d.size_bytes = v?.size_bytes ?? null;
        d.page_count = v?.page_count ?? null;
        d.textless_page_count = v?.textless_page_count ?? null;
        // Always present (null when no reading runs) so a client that merges updates clears a finished reading.
        d.scan_reading = v?.scan_reading ?? null;
        d.content_sha256 = v?.content_sha256 ?? null;
        d.training_stage = v?.training_stage ?? null;
        d.training_held = !!d.current_version_id && held.has(d.current_version_id);
    }
    return docs;
}

/**
 * Given a list of document rows, attach `latest_version_number` — the
 * max `version_number` across all assistant_edit rows for that doc, or
 * null if none. Mutates rows in place and returns the same reference.
 * One query per {@link ID_FILTER_BATCH_SIZE} documents.
 */
export async function attachLatestVersionNumbers<T extends DocRow>(
    db: Supa,
    docs: T[],
): Promise<T[]> {
    if (docs.length === 0) return docs;
    // A batch of 50 documents can hold more assistant edits than max_rows;
    // a truncated read reported a stale maximum, so each batch is paged.
    // Only (id, document_id, version_number) travel.
    type EditVersion = { id: string; document_id: string; version_number: number | null };
    const rows = await selectInBatches<EditVersion>(
        "latest version lookup",
        docs.map((d) => d.id),
        (batch) =>
            selectAllByKey<EditVersion>("latest version lookup", () =>
                  db
                    .from("document_versions")
                    .select("id, document_id, version_number")
                    .in("document_id", batch)
                    .eq("source", "assistant_edit")
                    .is("deleted_at", null)
                    .not("version_number", "is", null)),
    );

    const latestByDoc = new Map<string, number>();
    for (const r of rows) {
        if (r.version_number == null) continue;
        const prev = latestByDoc.get(r.document_id) ?? 0;
        if (r.version_number > prev)
            latestByDoc.set(r.document_id, r.version_number);
    }
    for (const d of docs) {
        d.latest_version_number = latestByDoc.get(d.id) ?? null;
    }
    return docs;
}
