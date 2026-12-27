// Re-authorize and build a durable export artifact. Retried requests overwrite the same path.
import { recordAudit } from "../../lib/audit";
import { assertAuthorizationStamp } from "../../lib/authorizationEpoch";
import {
    buildUserAccountExport,
    buildUserChatsExport,
    buildUserFunctionExport,
    buildUserTabularReviewsExport,
    userExportFilename,
} from "./buildJsonExport";
import { buildEverythingArchive } from "./buildEverythingArchive";
import { AUDIT_CSV_FILENAME, buildAuditCsv, type AuditQuery } from "../../lib/auditExport";
import { accountErasureRequested, createDocumentAccessChecker } from "../../lib/access";
import { currentConfirmedEmail } from "../../lib/confirmedEmail";
import { selectInBatches } from "../../lib/batchedQuery";
import { mapWithConcurrency } from "../../lib/concurrency";
import { attachActiveVersionPaths } from "../../lib/documentVersions";
import { createDownloadNamer } from "../../lib/downloadNamer";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { deleteFile, headFile, openFileStream, uploadFile, uploadFileFromPath } from "../../lib/storage";
import { ARCHIVE_FILENAME, EXPORT_TEMP_PREFIX } from "./exportTempFiles";
import { assertVersionReleasable, type SealStage } from "../../lib/trainingRelease";
import type { Db } from "../../lib/supabase";
import type { ExportBuildRequest } from "./exportContracts";
import { buildMemoryArchive } from "../../lib/memory/archive";
import { NonRetryableJobError } from "../../lib/dbq/runner";
import { uniqueArchiveFilename, zipExportLimitDetail } from "../../lib/zipExport";
import { memberDataActionAllowed } from "../../modules/orgs/orgs.service";
import { recordDocumentDownload, type DownloadedVersion } from "../../modules/documents/documents.service";
import {
    JsonExportType,
    MAX_ZIP_EXPORT_DOCUMENTS,
    ExportType,
    EXPORT_TYPES,
    isWorkspaceExportType,
} from "./exportContracts";
/** One finished artifact, ready to park in storage. */
type ExportArtifact = {
    /** Held in memory, or (a large archive) written to a file that is uploaded from disk. */
    body: Buffer | { filePath: string; remove: () => Promise<void> };
    filename: string;
    /** Stored on the object and replayed as the download's Content-Type. */
    contentType: string;
    /** The documents a "documents-zip" export put in the archive. */
    documents?: DownloadedVersion[];
};
const JSON_EXPORT_AUDIT_ACTIONS: Record<JsonExportType, string> = {
    account: "export.account",
    chats: "export.chats",
    "tabular-reviews": "export.tabular",
    projects: "export.projects",
    library: "export.library",
    playbooks: "export.playbooks",
    skills: "export.skills",
};
const EVERYTHING_EXPORT_AUDIT_ACTION = "export.everything";
async function buildJsonExport(
    db: Db,
    userId: string,
    userEmail: string | null,
    type: JsonExportType,
    orgId: string | null,
): Promise<ExportArtifact> {
    const data =
        type === "account"
            ? await buildUserAccountExport(db, userId, userEmail, orgId)
            : type === "chats"
              ? await buildUserChatsExport(db, userId, userEmail, orgId)
              : type === "tabular-reviews"
                ? await buildUserTabularReviewsExport(db, userId, userEmail, orgId)
                : await buildUserFunctionExport(db, userId, userEmail, orgId, type);
    return {
        body: Buffer.from(JSON.stringify(data, null, 2), "utf8"),
        filename: userExportFilename(type, userId, orgId),
        contentType: "application/json",
    };
}
async function buildAuditCsvExport(db: Db, job: ExportBuildRequest, userId: string, userEmail: string | null): Promise<ExportArtifact> {
    // The route validated these params through parseQuery before enqueuing,
    // so a job without them is malformed rather than retryable.
    const query = job.payload.query as AuditQuery | undefined;
    if (!query || typeof query !== "object") {
        throw new Error(`[export.build] malformed payload on job ${job.id}`);
    }
    const csv = await buildAuditCsv(db, userId, userEmail ?? undefined, query);
    return {
        body: Buffer.from(csv, "utf8"),
        filename: query.orgId ? "organization-audit.csv" : AUDIT_CSV_FILENAME,
        contentType: "text/csv; charset=utf-8",
    };
}

/** The list of documents a "documents-zip" export left out, inside the zip. */
const OMITTED_LIST_FILENAME = "OMITIDOS.txt";

function omittedList(filenames: string[]): string {
    return [
        "Estos documentos no se incluyeron en la exportación:",
        "",
        ...filenames.map(
            (name) =>
                `- ${name}: borrador de pasante pendiente de aprobación.`,
        ),
        "",
        "Una persona que puede aprobar la versión debe aprobarla en LiTT antes de exportarla.",
        "",
    ].join("\n");
}

async function buildDocumentsZipExport(db: Db, job: ExportBuildRequest, userId: string, userEmail: string | null): Promise<ExportArtifact> {
    const documentIds = job.payload.document_ids as unknown;
    if (!Array.isArray(documentIds) ||
        documentIds.length === 0 ||
        documentIds.length > MAX_ZIP_EXPORT_DOCUMENTS ||
        documentIds.some((id) => typeof id !== "string" || !id)) {
        throw new Error(`[export.build] malformed payload on job ${job.id}`);
    }
    // org_id and skill_id are part of the verdict, not decoration:
    // ensureDocAccess resolves a skill asset through its skill and an
    // org document through its org. Selecting only project_id/user_id made
    // both branches unreachable, so an org colleague's document and every
    // detached document were silently dropped from the zip. The sync route
    // already selects the full set.
    type ExportDocument = {
        id: string;
        user_id: string;
        project_id: string | null;
        org_id?: string | null;
        skill_id?: string | null;
        trashed_at: string | null;
        current_version_id?: string | null;
        storage_path?: string | null;
        filename?: string | null;
        active_version_number?: number | null;
        content_sha256?: string | null;
        training_stage?: SealStage;
    };
    const rawDocs = await selectInBatches<ExportDocument>(
        "export documents",
        documentIds as string[],
        (batch) =>
            db
                .from("documents")
                .select(
                    // trashed_at: the access checker refuses a matter's Papelera document by it.
                    "id, current_version_id, user_id, project_id, org_id, skill_id, trashed_at",
                )
                .in("id", batch),
    );

    // Access is re-checked HERE, not at enqueue time: the payload's ids are
    // stale by definition (a share can be revoked while the job waits), so a
    // doc the user can no longer read is skipped. One checker shares each
    // project/skill verdict across its documents, and the active
    // versions are resolved in batches — 500 documents used to cost two
    // sequential round trips each before the first download.
    const check = createDocumentAccessChecker(userId, userEmail, db);
    const readable = (
        await mapWithConcurrency(rawDocs, 5, async (doc) => ((await check(doc)).ok ? doc : null))
    ).filter((doc): doc is ExportDocument => doc !== null);
    await attachActiveVersionPaths(db, readable);

    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    const included: DownloadedVersion[] = [];
    const usedNames = new Set<string>();
    const omitted: string[] = [];
    // Each object is read from storage as the archive consumes it and the
    // archive is written to a file as it is produced, so neither the files nor
    // the archive are held in memory. The limit is the direct download's.
    const sources: Readable[] = [];
    let archive: Readable | undefined;
    let recordedBytes = 0;
    let streamedBytes = 0;
    const refuseOverLimit = (bytes: number) => {
        const detail = zipExportLimitDetail(0, bytes);
        if (detail) throw new NonRetryableJobError(detail);
    };
    const withFile = readable.filter((doc) => doc.storage_path && doc.current_version_id);
    const names = await createDownloadNamer(db, userId)(
        withFile.map((doc) => ({
            versionId: doc.current_version_id,
            filename: doc.filename ?? "Untitled document",
            versionNumber: doc.active_version_number,
            projectId: doc.project_id,
            orgId: doc.org_id,
        })),
    );
    for (const [index, doc] of withFile.entries()) {
        const storagePath = doc.storage_path!;
        const filename = names[index]!;
        // A pasante's unapproved draft stays in LiTT (docs/training.md): it
        // is left out and named in OMITIDOS.txt. A failed check retries.
        const releasable = await assertVersionReleasable(db, {
            id: doc.current_version_id!,
            training_stage: doc.training_stage ?? null,
            content_sha256: doc.content_sha256 ?? null,
        });
        if (!releasable.ok) {
            if (releasable.kind !== "conflict")
                throw new Error(`[export.build] release check failed on job ${job.id}`);
            omitted.push(filename);
            continue;
        }
        const stored = await headFile(storagePath);
        if (!stored)
            continue;
        recordedBytes += stored.size;
        refuseOverLimit(recordedBytes);
        // The store's own size is a claim; the bytes that arrive are counted
        // too. Nothing is read until the archive reaches this entry. Whatever
        // goes wrong while reading it (a store error, a stalled read, bytes
        // past the limit) ends the whole archive with that error: the archive
        // library does not end by itself when one entry's source fails.
        const entry = Readable.from(
            (async function* () {
                try {
                    const stored = await openFileStream(storagePath);
                    sources.push(stored);
                    for await (const chunk of stored) {
                        streamedBytes += chunk.length;
                        refuseOverLimit(streamedBytes);
                        yield chunk;
                    }
                } catch (error) {
                    archive?.destroy(error as Error);
                    throw error;
                }
            })(),
        );
        sources.push(entry);
        zip.file(uniqueArchiveFilename(filename, usedNames), entry);
        included.push({ documentId: doc.id, versionId: doc.current_version_id!, projectId: doc.project_id, orgId: doc.org_id });
    }
    if (omitted.length > 0) zip.file(uniqueArchiveFilename(OMITTED_LIST_FILENAME, usedNames), omittedList(omitted));
    if (included.length === 0 && omitted.length === 0) {
        throw new Error(`[export.build] no accessible documents for job ${job.id}`);
    }
    const directory = await mkdtemp(join(tmpdir(), EXPORT_TEMP_PREFIX));
    const remove = () => rm(directory, { recursive: true, force: true });
    try {
        const filePath = join(directory, ARCHIVE_FILENAME);
        const stream = zip.generateNodeStream({ type: "nodebuffer", streamFiles: true, compression: "DEFLATE" }) as Readable;
        archive = stream;
        await pipeline(stream, createWriteStream(filePath));
        return {
            body: { filePath, remove },
            filename: "documents.zip",
            contentType: "application/zip",
            documents: included,
        };
    } catch (error) {
        for (const source of sources) source.destroy();
        await remove();
        throw error;
    }
}
async function buildMemoryZipExport(
    db: Db,
    userId: string,
    userEmail: string | null,
    orgId: string | null,
): Promise<ExportArtifact> {
    return {
        body: await buildMemoryArchive(db, userId, userEmail, orgId),
        filename: orgId
            ? `litt-memory-export-${orgId.slice(0, 8)}.zip`
            : "litt-memory-export.zip",
        contentType: "application/zip",
    };
}
async function buildEverythingExport(
    db: Db,
    userId: string,
    userEmail: string | null,
    orgId: string | null,
): Promise<ExportArtifact> {
    const built = await buildEverythingArchive(db, userId, userEmail, orgId);
    return {
        body: { filePath: built.filePath, remove: built.remove },
        filename: orgId ? `litt-everything-export-org-${orgId.slice(0, 8)}.zip` : "litt-everything-export.zip",
        contentType: "application/zip",
    };
}
export async function buildExport(db: Db, job: ExportBuildRequest): Promise<Record<string, unknown>> {
    // LiTT C4: an organization audit export runs only under the epoch it was
    // queued with. Personal exports carry no stamp — they are the caller's own
    // data, and every resource they read is re-authorized while building.
    const exportOrgId =
        (job.payload.query as AuditQuery | undefined)?.orgId ?? null;
    await assertAuthorizationStamp(
        db,
        exportOrgId,
        job.payload.authorization,
    );
    const userId = job.payload.userId as string | undefined;
    const type = job.payload.type as ExportType | undefined;
    if (!userId || !type || !EXPORT_TYPES.includes(type)) {
        throw new Error(`[export.build] malformed payload on job ${job.id}`);
    }
    // An export is built for the account as it is now: for a person whose
    // erasure was requested nothing is built, and the address that decides
    // what they may read is the one the account has now, not the one copied
    // into the job when it was asked for.
    if (await accountErasureRequested(db, userId)) {
        throw new NonRetryableJobError("[export.build] the account is being erased");
    }
    const userEmail = await currentConfirmedEmail(db, userId);
    // The workspace a Settings export covers. A job queued before exports
    // had one carries none and is built as Personal, never as every
    // workspace.
    const orgId = typeof job.payload.orgId === "string" ? job.payload.orgId : null;
    // Checked again now: membership, or the organization's policy, may have
    // changed while the job waited.
    if (orgId &&
        isWorkspaceExportType(type) &&
        !(await memberDataActionAllowed(db, userId, orgId, "export"))) {
        throw new NonRetryableJobError(`[export.build] exports are not allowed for this member in ${orgId}`);
    }
    const artifact = type === "audit-csv"
        ? await buildAuditCsvExport(db, job, userId, userEmail)
        : type === "documents-zip"
            ? await buildDocumentsZipExport(db, job, userId, userEmail)
            : type === "memory-zip"
                ? await buildMemoryZipExport(db, userId, userEmail, orgId)
                : type === "everything"
                  ? await buildEverythingExport(db, userId, userEmail, orgId)
                  : await buildJsonExport(db, userId, userEmail, type, orgId);
    // Path is namespaced under the user (account erasure purges the prefix)
    // and keyed by job id (a re-run overwrites its own artifact — idempotent).
    const storagePath = `exports/${userId}/${job.id}-${artifact.filename}`;
    const body = artifact.body;
    if (Buffer.isBuffer(body)) {
        await uploadFile(storagePath, body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer, artifact.contentType);
    } else {
        try {
            await uploadFileFromPath(storagePath, body.filePath, artifact.contentType);
        } finally {
            await body.remove();
        }
    }
    // The erasure request commits before its sweep of this person's exports
    // starts. Asked again now that the copy is stored: when it was requested
    // meanwhile, the sweep may already have passed, so the copy goes here.
    if (await accountErasureRequested(db, userId)) {
        await deleteFile(storagePath);
        throw new NonRetryableJobError("[export.build] the account is being erased");
    }
    // A documents ZIP records the documents in it as downloaded before the job
    // is done, which is when it can be fetched. With no record there is no
    // download: the stored copy goes and the job fails. An archive holding only
    // the list of what was left out has no document to record.
    if (artifact.documents?.length) {
        try {
            await recordDocumentDownload(db, { userId, userEmail, how: "zip_export", documents: artifact.documents });
        } catch (error) {
            // A removal that fails must not replace the reason: the copy is not offered while the job is not
            // done, and the next run writes over it.
            await deleteFile(storagePath).catch(() => undefined);
            throw error;
        }
    }
    // The completion audit row replaces the one the old sync route wrote.
    // The filtered exports have no such row: neither of their sync routes
    // recorded one, and inventing it here would change the history feed.
    if (type === "memory-zip") {
        await recordAudit(db, {
            userId,
            userEmail,
            action: "export.memory",
            surface: "account",
        });
    }
    else if (type === "everything") {
        await recordAudit(db, {
            userId,
            userEmail,
            action: EVERYTHING_EXPORT_AUDIT_ACTION,
            surface: "account",
        });
    }
    // "documents-zip" has its row above, per the documents in it.
    else if (type !== "audit-csv" && type !== "documents-zip") {
        await recordAudit(db, {
            userId,
            userEmail,
            action: JSON_EXPORT_AUDIT_ACTIONS[type],
            surface: "account",
        });
    }
    // No signed /download token here: that route only serves paths backed by
    // a live document_versions row, which an export artifact is not. The
    // client downloads through GET /user/exports/:id/download instead, which
    // re-checks ownership on every request and replays content_type.
    return {
        storage_path: storagePath,
        filename: artifact.filename,
        content_type: artifact.contentType,
    };
}
