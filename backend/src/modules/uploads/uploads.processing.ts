import {
  createDocumentVersion,
  isPendingChangesMoved,
  isUploadJobNotHeld,
  isVersionConflict,
  queueScanReadingOnUpload,
  updateDocumentVersion,
  writeOverPendingChanges,
  type OutsideFile,
  type PendingChangesAsRead,
} from "../documents/documents.service";
// Background processing for sealed upload-session files.
//
// The upload protocol has two halves: the HTTP control plane in
// uploads.routes.ts / uploads.sessions.ts, which hands the browser signed URLs
// and seals what it uploads, and this file, which turns a sealed object into
// the document, version, or replacement the session asked for. It runs on the
// worker (see workerRuntime.ts, which reaches it through uploads.service.ts),
// not on a request, so everything here is DB + storage orchestration with no
// req/res in sight.

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { accountErasureRequested, resolveContentOrgId } from "../../lib/access";
import { AppError } from "../../lib/appError";
import { recordAudit } from "../../lib/audit";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { enqueueStorageCleanup } from "../../lib/dbq/enqueue";
import { currentConfirmedEmail } from "../../lib/confirmedEmail";
import { runIsolated } from "../../lib/dbq/jobScope";
import { convertedPdfKey, officeFileToPdf } from "../../lib/convert";
import {
  markStage,
  reportError,
  setOperation,
} from "../../lib/observability/report";
import { createPollFailureGate } from "../../lib/observability/pollFailureGate";
import { asReportableError, withResponseStatus } from "../../lib/httpError";
import {
  isMarkdownDocumentType,
  isMediaDocumentType,
  requiresLibreOfficeTextExtraction,
} from "../../lib/documentTypes";
import { mediaFitsItsType } from "../../lib/media/signatures";
import { uploadJobWallClockMs } from "../../lib/runtimeConfig";
import {
  copyFile,
  createFileReadStream,
  deleteFileBestEffort,
  deleteFilesBestEffort,
  StorageOperationError,
  storageKey,
  uploadFileFromPath,
  versionStorageKey,
} from "../../lib/storage";
import { currentDocumentName, keptFilename } from "../../lib/documentVersions";
import { createServerSupabase, type Db } from "../../lib/supabase";
import { ExtractionBusyError, ExtractionLimitError, withBackgroundExtraction } from "../../lib/extraction/isolated";
import { isAllocationFailure } from "../../lib/extraction/limits";
import { isLargeFile, tryClaimLargeFile, wholeArrayBuffer, withLargeClaim, withLargeFileTurn } from "../../lib/extraction/largeFile";
import { PersonalWorkspaceDisabledError } from "../../lib/managedAccounts";
import { sessionDestinationWritable } from "./uploads.access";
import { indexUploadedMatter } from "./uploads.matterIndex";
import { MAX_UPLOAD_SIZE_BYTES, UPLOAD_VERIFICATION_LEASE_SECONDS } from "./uploads.manifest";
import { isEditorSave } from "./uploads.shared";
import { startClaimLoop } from "./uploads.claimLoop";
import { notifyUploadJobDueAt, onUploadJobQueued } from "./uploads.wake";

type UploadSessionRow = {
  id: string;
  user_id: string;
  user_email: string | null;
  purpose:
    | "document_create"
    | "document_version_create"
    | "document_version_replace"
    | "skill_reference_create"
    | "skill_reference_replace";
  destination: Record<string, unknown>;
  status: string;
  /** The connected application that opened the session; null for the web. */
  via_client_id?: string | null;
};

type UploadFileRow = {
  id: string;
  session_id: string;
  resource_id: string;
  client_id: string;
  filename: string;
  file_type: string;
  content_type: string;
  expected_size_bytes: number;
  sealed_storage_path: string;
  target_folder_id: string | null;
  status: string;
  error_code: string | null;
  /**
   * When the worker wrote the destination documents row for this file. Null
   * until then, so a retry can tell "never created" from "created, then
   * deleted by the user" — the attempt counter cannot make that distinction.
   */
  document_created_at: string | null;
};

type UploadJobRow = {
  id: string;
  session_id: string;
  file_id: string;
  attempts: number;
  locked_by: string | null;
};

export const UPLOAD_JOB_MAX_ATTEMPTS = 3;
// A running job renews its lease every minute (UPLOAD_WORKER_HEARTBEAT_MS),
// so the lease only has to outlast a few missed renewals. It is how long a
// job whose worker died waits before another worker takes it over.
export const UPLOAD_JOB_LEASE_SECONDS = 5 * 60;
// Same bounds as the background text jobs (documents.textJobs.ts): wait up
// to a minute for the parser, then try again later without spending one of
// the job's attempts.
const PARSER_SLOT_WAIT_MS = 60_000;
const PARSER_BUSY_RETRY_MS = 30_000;
// An empty queue is polled at 1 s. A worker that hears the queue signal
// (uploads.wake.ts) is told about every job its own process queues or
// requeues, so its idle poll is only a backstop and doubles to this ceiling.
const UPLOAD_WORKER_POLL_MS = 1_000;
const UPLOAD_WORKER_MAX_IDLE_POLL_MS = 15_000;
/** Ceiling for the idle poll interval while every iteration keeps failing. */
const UPLOAD_WORKER_MAX_BACKOFF_MS = 30_000;
const UPLOAD_WORKER_HEARTBEAT_MS = 60_000;
const UPLOAD_SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
// Outlasts the longest a job may run (UPLOAD_JOB_WALL_CLOCK_MS, at most an
// hour), so a running job's files are never removed from under it.
const UPLOAD_TEMP_RETENTION_MS = 60 * 60 * 1000;
// A job that has not renewed its lease for this long lost its worker, or ran
// past its wall-clock budget.
const UPLOAD_JOB_SILENT_MS = 3 * UPLOAD_WORKER_HEARTBEAT_MS;
/** Jobs this process has reported as abandoned, so each is reported once. */
const reportedAbandonedJobs = new Set<string>();
const TERMINAL_UPLOAD_ERROR_CODES = new Set([
  "direct_upload_failed",
  "size_mismatch",
  "content_type_mismatch",
  "invalid_pdf_file",
  "invalid_markdown_file",
  "invalid_media_file",
  "invalid_docx_package",
  "document_too_large",
  // The destination document no longer exists. Retrying cannot make it exist
  // again — it can only put it back, which is the bug this code prevents.
  "document_deleted",
  "document_changed",
  // The owner may no longer write to the destination. Retrying cannot change
  // that, and a retry is exactly what must not write.
  "destination_unavailable",
]);

/**
 * The document this upload was destined for was deleted while it processed.
 *
 * Less a failure of the upload than a race the user already resolved: they
 * asked for the document to go, and it went. The only correct outcome is to
 * stop, mark the file failed, and clean up whatever bytes this job wrote —
 * never to recreate the row.
 */
class DeletedDocumentError extends AppError {
  constructor(documentId: string) {
    super("upload.document_deleted", `document_deleted:${documentId}`);
  }
}

class ChangedDocumentError extends AppError {
  constructor() {
    super("upload.document_changed", "document_changed");
  }
}

/**
 * The session's owner may no longer write to its destination (membership,
 * matter wall, role, or the destination is gone). Terminal: the job writes
 * nothing, and the bytes it already copied are handed to cleanup when the
 * job ends.
 */
class DestinationUnavailableError extends AppError {
  constructor() {
    super("upload.destination_unavailable", "upload_destination_unavailable");
  }
}

/** Resolves while this attempt still holds its job; throws once it does not. */
type HoldsJob = () => Promise<void>;

/**
 * The attempt's job. Versions are written through it: the database proves the
 * job is held and writes the version in one transaction, and refuses once the
 * job has ended or moved to another worker.
 */
type HeldUploadJob = { jobId: string; workerId: string };

/** The write was refused because the job is no longer held: a lost job, as `holdsJob` reports it. */
function requireJobHeld(error: unknown): void {
  if (isUploadJobNotHeld(error)) throw leaseLost();
}

/** The write's options when it runs for a job or carries the pending changes; none otherwise. */
const forJob = (job?: HeldUploadJob, overPendingChanges?: PendingChangesAsRead | null) =>
  job || overPendingChanges
    ? ([{ ...(job ? { job } : {}), ...(overPendingChanges ? { overPendingChanges } : {}) }] as const)
    : ([] as const);

/** The uploaded file as what is about to be current, read from its local copy only when searched. */
const uploadedFile = (storagePath: string, file: UploadFileRow, artifact: SealedFileArtifact): OutsideFile => ({
  storagePath,
  fileType: file.file_type,
  size: artifact.size,
  read: () => readFile(artifact.filePath),
});

const LEASE_LOST_MESSAGE = "upload_job_lease_lost";

/**
 * The storage keys a file's job writes under, recomputed from the session and
 * file rows the way the copy builds them (every attempt of the job writes the
 * same ones), so no attempt has to remember what it copied.
 */
function uploadJobKeys(session: UploadSessionRow, file: UploadFileRow): string[] {
  const user = session.user_id;
  switch (session.purpose) {
    case "document_create":
    case "skill_reference_create":
      return [
        storageKey(user, file.resource_id, file.filename),
        convertedPdfKey(user, file.resource_id),
      ];
    case "document_version_create":
    case "document_version_replace":
    case "skill_reference_replace": {
      const documentId = (
        session.purpose === "skill_reference_replace"
          ? session.destination.reference_id
          : session.destination.document_id
      ) as string;
      const slug = file.resource_id.replace(/-/g, "");
      return [
        versionStorageKey(user, documentId, slug, file.filename),
        convertedPdfKey(user, documentId, slug),
      ];
    }
  }
}

/**
 * Called only by whoever has just ended the job, so nothing can store under
 * these keys any more (an attempt that is still running is refused at its
 * next job check). The cleanup keeps every object a stored version uses, is
 * decided when it runs, and runs no sooner than the period after which a
 * running job would have been reclaimed. A job that is still alive never
 * queues one: its next attempt writes the same keys.
 */
async function queueEndedJobObjects(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
): Promise<void> {
  await enqueueStorageCleanup(db, uploadJobKeys(session, file), [], {
    unlessUsedByVersion: true,
    notBefore: new Date(Date.now() + UPLOAD_JOB_LEASE_SECONDS * 1000).toISOString(),
  });
}

/**
 * The worker acts on the session owner's authority, so it proves that
 * authority again right before it writes: the answer at the opening, or at
 * the completion, is not the answer now.
 */
async function requireWritableDestination(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
  holdsJob?: HoldsJob,
): Promise<void> {
  // An attempt whose job was taken over writes nothing: the live attempt owns
  // the same keys. Ending here is not a refusal, so no cleanup is queued; the
  // attempt that ends the job queues it.
  await holdsJob?.();
  // Nothing is written for an account whose erasure was requested. A failed
  // lookup is not a verdict: the job retries it.
  if (await accountErasureRequested(db, session.user_id))
    throw new DestinationUnavailableError();
  let writable;
  try {
    // Direct shares are matched by address: ask with the one the account has
    // now, not the one copied when the session was opened.
    writable = await sessionDestinationWritable(
      db,
      { ...session, user_email: (await currentConfirmedEmail(db, session.user_id)) || null },
      [file],
    );
  } catch (error) {
    // A personal workspace closed by the person's firm is a refusal, not a
    // fault to retry.
    if (error instanceof PersonalWorkspaceDisabledError)
      throw new DestinationUnavailableError();
    throw error;
  }
  if (writable.ok) return;
  // A lookup that failed is not a verdict: let the job retry it.
  if (writable.kind === "internal") throw writable.error;
  throw new DestinationUnavailableError();
}

class InvalidPdfFileError extends Error {
  constructor() {
    super("invalid_pdf_file");
    this.name = "InvalidPdfFileError";
  }
}

class InvalidMarkdownFileError extends Error {
  constructor() {
    super("invalid_markdown_file");
    this.name = "InvalidMarkdownFileError";
  }
}

// A .md has no signature. Its only structural rule is that the bytes are
// UTF-8: it is stored, indexed and served exactly as uploaded, so a file in
// another encoding is refused rather than silently altered.
// Read in pieces: the whole text is never in memory, so it needs no large-file claim.
async function validateMarkdownFile(filePath: string): Promise<void> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for await (const chunk of createReadStream(filePath) as AsyncIterable<Buffer>) decoder.decode(chunk, { stream: true });
    decoder.decode();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error; // a read that failed is retried, not a refusal
    throw new InvalidMarkdownFileError();
  }
}

class InvalidMediaFileError extends Error {
  constructor() {
    super("invalid_media_file");
    this.name = "InvalidMediaFileError";
  }
}

// A picture or a recording must start with the bytes its type has (docs/media.md); a renamed file is refused
// before anything is stored for it. Only the first bytes are read: the content is never decoded here.
async function validateMediaFile(filePath: string, fileType: string): Promise<void> {
  const handle = await open(filePath, "r");
  try {
    const head = Buffer.alloc(16);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (!mediaFitsItsType(fileType, head.subarray(0, bytesRead))) throw new InvalidMediaFileError();
  } finally {
    await handle.close();
  }
}

class DocxValidationError extends AppError {
  constructor(
    readonly code: "invalid_docx_package" | "document_too_large" | "processing_failed",
    cause?: unknown,
  ) {
    super("upload.docx_validation_failed", code, { cause });
  }
}

async function validateDocxFile(artifact: SealedFileArtifact): Promise<void> {
  // Bound the compressed source before reading it. Reuse the parser's
  // existing admission and OS budgets.
  if (artifact.size > MAX_UPLOAD_SIZE_BYTES) throw new DocxValidationError("invalid_docx_package");
  try {
    // Wait for the parser as the background text jobs do; a validation queued
    // behind another file's parse is not a failure. The background gate lets
    // one upload at a time into the parser's own queue, so a batch of
    // UPLOAD_PROCESSING_CONCURRENCY workers cannot fill it and turn away
    // interactive parses. Only that one upload holds its (size-bounded)
    // bytes while it waits; the rest wait outside the gate holding nothing.
    await withLargeFileTurn(artifact.size, () => withBackgroundExtraction({ waitMs: PARSER_SLOT_WAIT_MS }, async (extract) => {
      const bytes = await readFile(artifact.filePath);
      const result = await extract("validateDocxPackage", wholeArrayBuffer(bytes));
      if (!result.valid) throw new DocxValidationError("invalid_docx_package");
    }), PARSER_SLOT_WAIT_MS);
  } catch (error) {
    // Still busy after the wait: processUploadJob requeues without charging
    // an attempt, so it must arrive unwrapped.
    if (error instanceof DocxValidationError || error instanceof ExtractionBusyError) throw error;
    // Unexpected child/I/O failures remain retryable, not malformed.
    throw new DocxValidationError(
      error instanceof ExtractionLimitError || isAllocationFailure(error)
        ? "document_too_large" : "processing_failed",
      error,
    );
  }
}

const PDF_HEADER_SIGNATURE = Buffer.from("%PDF-");
// ISO 32000 lets a reader accept the header anywhere in the first 1024 bytes
// (Annex H, implementation note 13), and pdf.js — which renders and page-counts
// these files downstream — scans exactly that window.
const PDF_HEADER_SEARCH_WINDOW_BYTES = 1024;

async function hasPdfSignature(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const window = Buffer.alloc(PDF_HEADER_SEARCH_WINDOW_BYTES);
    const { bytesRead } = await handle.read(window, 0, window.length, 0);
    return window.subarray(0, bytesRead).indexOf(PDF_HEADER_SIGNATURE) !== -1;
  } finally {
    await handle.close();
  }
}

// Refuse bytes that cannot be a PDF (a renamed .txt, a ZIP, a truncated or
// empty file) before anything is written for them. The signature search is
// the cheap path; when it misses, the decision is handed to the same parser
// that renders the file downstream, because pdf.js keeps going without a
// header and rebuilds the cross-reference table by scanning, so a file it
// can open must never be refused here as "not a PDF".
async function validatePdfFile(filePath: string): Promise<void> {
  if (await hasPdfSignature(filePath)) return;
  if ((await readPdfCounts(filePath)) !== null) return;
  throw new InvalidPdfFileError();
}

/**
 * create_document_version raises document_not_found (P0002) when the parent
 * row is gone. Before the lifecycle RPCs the same race surfaced as a foreign
 * key violation (23503) on the versions insert; both are recognised so this
 * still holds if a caller ever inserts directly again.
 */
function isMissingDocumentError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  if (code === "P0002" || code === "23503") return true;
  return typeof message === "string" && message.includes("document_not_found");
}

type SealedFileArtifact = {
  directory: string;
  filePath: string;
  size: number;
  sha256: string;
};

// Measured once at upload so the document list can flag scanned PDFs without
// re-reading them. The file is parsed once, in the parser process (never here,
// where a PDF with very many pages would hold the worker thread), and both numbers
// come from that one parse. Null when the PDF cannot be parsed or the parser's
// limits stop it: the counts are then unknown and the upload goes on. A parser
// that stays busy through the whole wait is not a verdict on the file, so that
// one reaches the job, which requeues without charging an attempt.
type PdfCounts = { pageCount: number; textlessPageCount: number };

async function readPdfCounts(filePath: string): Promise<PdfCounts | null> {
  try {
    const { size } = await stat(filePath);
    return await withLargeFileTurn(size, () => withBackgroundExtraction({ waitMs: PARSER_SLOT_WAIT_MS }, async (extract) => {
      const bytes = await readFile(filePath);
      const { pages, total } = await extract("pdfTextlessPages", wholeArrayBuffer(bytes));
      return { pageCount: total, textlessPageCount: pages.length };
    }), PARSER_SLOT_WAIT_MS);
  } catch (error) {
    if (error instanceof ExtractionBusyError) throw error;
    return null;
  }
}

async function buildPdfRendition(args: {
  sourceFilePath: string;
  workingDirectory: string;
  fileType: string;
  userId: string;
  documentId: string;
  versionSlug?: string;
  sourceStoragePath: string;
}): Promise<string | null> {
  if (args.fileType === "pdf") return args.sourceStoragePath;
  if (!requiresLibreOfficeTextExtraction(args.fileType)) return null;
  try {
    markStage("conversion");
    // LibreOffice holds a large source outside this process: not beside another large reading. Busy requeues the upload.
    const { size } = await stat(args.sourceFilePath);
    const release = isLargeFile(size) ? tryClaimLargeFile() : undefined;
    if (release === null) throw new ExtractionBusyError();
    const pdfPath = await withLargeClaim(release, () =>
      officeFileToPdf(args.sourceFilePath, args.workingDirectory),
    );
    const key = convertedPdfKey(
      args.userId,
      args.documentId,
      args.versionSlug,
    );
    await uploadFileFromPath(key, pdfPath, "application/pdf");
    return key;
  } catch (error) {
    // A busy converter is retry-later, not a failed conversion: the job is
    // requeued without charging an attempt.
    if (error instanceof ExtractionBusyError) throw error;
    // Non-fatal for the upload (the original stays usable) but a conversion
    // that fails is either a LibreOffice regression or a malformed file we
    // should know about — the log line names the file type so a format-wide
    // break is visible at a glance.
    reportError(error, {
      level: "warning",
      tags: {
        component: "upload-worker",
        stage: "conversion",
        file_type: args.fileType,
      },
      extra: { document_id: args.documentId },
      fingerprint: ["upload-conversion-failed", args.fileType],
    });
    console.error("[upload-worker] document conversion failed", {
      documentId: args.documentId,
      fileType: args.fileType,
      error,
    });
    return null;
  }
}

async function removeTemporaryArtifact(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true }).catch((error) => {
    console.error("[upload-worker] temporary file cleanup failed", {
      directory,
      error,
    });
  });
}

function uploadProcessingTempRoot(): string {
  return process.env.UPLOAD_PROCESSING_TEMP_DIR?.trim() || tmpdir();
}

export async function cleanupUploadProcessingTempFiles(
  now = Date.now(),
): Promise<void> {
  const root = uploadProcessingTempRoot();
  await mkdir(root, { recursive: true });
  const entries = await readdir(root, { withFileTypes: true });
  await Promise.all(
    entries
      .filter(
        (entry) => entry.isDirectory() && entry.name.startsWith("mike-upload-"),
      )
      .map(async (entry) => {
        const directory = join(root, entry.name);
        const metadata = await stat(directory).catch(() => null);
        if (!metadata || now - metadata.mtimeMs < UPLOAD_TEMP_RETENTION_MS) {
          return;
        }
        await removeTemporaryArtifact(directory);
      }),
  );
}

async function requireSealedFile(
  file: UploadFileRow,
): Promise<SealedFileArtifact> {
  const temporaryRoot = uploadProcessingTempRoot();
  await mkdir(temporaryRoot, { recursive: true });
  const directory = await mkdtemp(join(temporaryRoot, "mike-upload-"));
  const extension = /^[a-z0-9]{1,16}$/.test(file.file_type)
    ? file.file_type
    : "bin";
  const filePath = join(directory, `source.${extension}`);
  const hash = createHash("sha256");
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.byteLength;
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      createFileReadStream(file.sealed_storage_path),
      meter,
      createWriteStream(filePath, { flags: "wx" }),
    );
    if (size !== file.expected_size_bytes) {
      throw new Error("sealed_upload_size_mismatch");
    }
    return {
      directory,
      filePath,
      size,
      sha256: hash.digest("hex"),
    };
  } catch (error) {
    await removeTemporaryArtifact(directory);
    if (error instanceof StorageOperationError) {
      throw new AppError("upload.sealed_missing", "sealed_upload_not_found", {
        cause: error,
      });
    }
    throw error;
  }
}

async function processCreatedDocument(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
  artifact: SealedFileArtifact,
  holdsJob?: HoldsJob,
  job?: HeldUploadJob,
) {
  const destination = session.destination;
  const scope = destination.scope as
    | "standalone"
    | "project"
    | "library"
    | "skill";
  const projectId =
    scope === "project" ? (destination.project_id as string) : null;
  const folderId =
    scope === "project"
      ? (file.target_folder_id ??
        (destination.folder_id as string | null | undefined) ??
        null)
      : null;
  const libraryFolderId =
    scope === "library"
      ? (file.target_folder_id ??
        (destination.folder_id as string | null | undefined) ??
        null)
      : null;
  const libraryKind =
    scope === "skill"
      ? "skill_asset"
      : scope === "library"
        ? (destination.library_kind as "file" | "template")
        : "file";
  const skillId =
    scope === "skill" ? (destination.skill_id as string) : null;
  const documentId = file.resource_id;
  const versionId = file.id;

  await requireWritableDestination(db, session, file, holdsJob);

  // A document created inside an org project belongs to the organization —
  // the org_id stamp is an authorization input, so a failed lookup must fail
  // the job (the durable worker retries) rather than quietly filing a firm's
  // document as personal content.
  const resolvedOrg = await resolveContentOrgId(db, { projectId });
  if (!resolvedOrg.ok) throw new Error(resolvedOrg.detail);
  let orgId = resolvedOrg.orgId;
  if (!orgId && skillId) {
    // A skill asset belongs to its skill's tenant: an org skill's
    // assets must survive their uploader's account the way the skill does.
    const { data: skillRow, error: skillError } = await db
      .from("skills")
      .select("org_id")
      .eq("id", skillId)
      .maybeSingle();
    if (skillError) throw new Error(skillError.message);
    orgId = (skillRow as { org_id?: string | null } | null)?.org_id ?? null;
  }
  if (!orgId && (scope === "standalone" || scope === "library")) {
    // Uploaded on its own: the workspace the session named, which was
    // checked against the uploader's memberships when it was opened.
    orgId = (destination.org_id as string | null | undefined) ?? null;
  }

  // The insert below is what makes a retry idempotent — and, on a retry, what
  // would silently RESURRECT a document the user deleted while this job was
  // running. Only a row this job already wrote can have been deleted: the
  // marker on the file row is set right after a successful upsert, so
  // "marker set, row missing" means removed, while "marker unset, row
  // missing" means an earlier attempt failed before it got this far (a
  // storage read, the org lookup, the upsert itself) and the row is still
  // ours to create. The attempt counter cannot tell those two apart.
  if (file.document_created_at) {
    const { data: existing, error: existingError } = await db
      .from("documents")
      .select("id")
      .eq("id", documentId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existing)
      throw new DeletedDocumentError(documentId);
  }

  // Insert-only (ON CONFLICT DO NOTHING): the row is created if it is absent,
  // and a row an earlier attempt wrote is left exactly as it is now. Its
  // owner and placement may have changed since (the creator left, it was
  // archived, transferred or moved), and the session's snapshot of them must
  // never be written back over that.
  const { error: documentError } = await db.from("documents").upsert(
    {
      id: documentId,
      project_id: projectId,
      user_id: session.user_id,
      status: "processing",
      org_id: orgId,
      folder_id: folderId,
      library_kind: libraryKind,
      library_folder_id: libraryFolderId,
      skill_id: skillId,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (documentError) throw documentError;
  // The erasure request may have landed while the row was being written; its
  // sweep would not know this row if it came after the sweep's snapshot. The
  // request is committed before the sweep starts, so asking again now closes
  // that window: the row goes, and nothing else is written.
  if (await accountErasureRequested(db, session.user_id)) {
    // Only a row this attempt inserted and that holds nothing yet goes. A
    // document an earlier attempt finished (or that existed before) is left
    // for the erasure's own sweep to classify, and its objects stay.
    if (!file.document_created_at) {
      const { error: removeError } = await db
        .from("documents")
        .delete()
        .eq("id", documentId)
        .eq("user_id", session.user_id)
        .eq("status", "processing")
        .is("current_version_id", null);
      if (removeError) throw removeError;
    }
    throw new DestinationUnavailableError();
  }
  if (file.document_created_at) {
    // A retry finds the row the way an earlier failure left it. Put it back to
    // "processing" by id, touching nothing else.
    const { error: resumeError } = await db
      .from("documents")
      .update({ status: "processing", updated_at: new Date().toISOString() })
      .eq("id", documentId)
      .eq("status", "error");
    if (resumeError) throw resumeError;
  }

  // Remember that the row now exists before writing anything else, so a
  // retry after any later failure checks for deletion instead of recreating.
  // (Re-stamping on a retry that had the marker already is harmless.)
  if (!file.document_created_at) {
    const stampedAt = new Date().toISOString();
    const { error: markerError } = await db
      .from("upload_session_files")
      .update({ document_created_at: stampedAt, updated_at: stampedAt })
      .eq("id", file.id)
      .eq("session_id", session.id);
    if (markerError) throw markerError;
  }

  const sourcePath = storageKey(session.user_id, documentId, file.filename);
  await holdsJob?.();
  await copyFile(file.sealed_storage_path, sourcePath);
  const pdfPath = await buildPdfRendition({
    sourceFilePath: artifact.filePath,
    workingDirectory: artifact.directory,
    fileType: file.file_type,
    userId: session.user_id,
    documentId,
    sourceStoragePath: sourcePath,
  });
  const pdfCounts =
    file.file_type === "pdf" ? await readPdfCounts(artifact.filePath) : null;
  const pageCount = pdfCounts?.pageCount ?? null;
  const textlessPageCount = pdfCounts?.textlessPageCount ?? null;

  await requireWritableDestination(db, session, file, holdsJob);
  // The check above may have waited on the database: the job is proven held
  // once more immediately before the version is stored.
  await holdsJob?.();
  const { error: versionError } = await createDocumentVersion(db, {
    authorship: { kind: "author", userId: session.user_id },
    ...(session.via_client_id ? { via_client_id: session.via_client_id } : {}),
    id: versionId,
    document_id: documentId,
    storage_path: sourcePath,
    pdf_storage_path: pdfPath,
    source: "upload",
    version_number: 1,
    filename: file.filename,
    file_type: file.file_type,
    size_bytes: artifact.size,
    page_count: pageCount,
    textless_page_count: textlessPageCount,
    content_sha256: artifact.sha256,
  }, ...forJob(job));
  requireJobHeld(versionError);
  // The document went while we were converting: stop, and hand the bytes we
  // just uploaded to cleanup rather than leaving them for a retry to adopt.
  if (versionError && isMissingDocumentError(versionError))
    throw new DeletedDocumentError(documentId);
  if (versionError) throw versionError;

  const { data: document, error: updateError } = await db
    .from("documents")
    .update({
      status: "ready",
      updated_at: new Date().toISOString(),
    })
    .eq("id", documentId)
    .select("*")
    .maybeSingle();
  if (updateError) throw updateError;
  // The version above is committed and current, so its objects are not handed
  // to cleanup: only a document that is gone is reported as such.
  if (!document) throw new DeletedDocumentError(documentId);

  await queueScanReadingOnUpload(db, {
    documentId,
    versionId,
    userId: session.user_id,
    userEmail: session.user_email ?? undefined,
  });

  await recordAudit(db, {
    userId: session.user_id,
    userEmail: session.user_email,
    action: "document.uploaded",
    orgId: document.org_id ?? null,
    title: file.filename,
    surface: projectId ? "project" : "assistant",
    projectId,
    documentId,
  });

  // The same uploader label document listings carry, so the new row names
  // its uploader before the list is next reloaded.
  const uploader = (await loadCreatorProfiles(db, [document])).get(session.user_id);
  return {
    ...document,
    owner_email: null,
    owner_display_name: uploader?.display_name ?? null,
    filename: file.filename,
    storage_path: sourcePath,
    pdf_storage_path: pdfPath,
    folder_id:
      scope === "library"
        ? ((document.library_folder_id as string | null | undefined) ?? null)
        : ((document.folder_id as string | null | undefined) ?? null),
    file_type: file.file_type,
    size_bytes: artifact.size,
    page_count: pageCount,
    textless_page_count: textlessPageCount,
    active_version_number: 1,
  };
}

async function processNewDocumentVersion(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
  artifact: SealedFileArtifact,
  holdsJob?: HoldsJob,
  job?: HeldUploadJob,
) {
  const documentId = session.destination.document_id as string;
  const versionId = file.resource_id;
  const versionSlug = versionId.replace(/-/g, "");
  const sourcePath = versionStorageKey(
    session.user_id,
    documentId,
    versionSlug,
    file.filename,
  );
  await requireWritableDestination(db, session, file, holdsJob);
  // Read before anything is stored: a failed read leaves no object behind.
  const keptName = keptFilename(await currentDocumentName(db, documentId), file.file_type);
  await copyFile(file.sealed_storage_path, sourcePath);
  // An editor save, and a connected application's new version, name the
  // version they were made on.
  const baseVersionId = session.destination.base_version_id as
    | string
    | undefined;
  const label = session.destination.version_label as string | undefined;
  const pdfPath = await buildPdfRendition({
    sourceFilePath: artifact.filePath,
    workingDirectory: artifact.directory,
    fileType: file.file_type,
    userId: session.user_id,
    documentId,
    versionSlug,
    sourceStoragePath: sourcePath,
  });
  const pdfCounts =
    file.file_type === "pdf" ? await readPdfCounts(artifact.filePath) : null;
  const pageCount = pdfCounts?.pageCount ?? null;
  const textlessPageCount = pdfCounts?.textlessPageCount ?? null;

  const editorSave = isEditorSave(session.destination, session.via_client_id);
  const writeVersion = async (overPendingChanges: PendingChangesAsRead | null) => {
    await requireWritableDestination(db, session, file, holdsJob);
    await holdsJob?.();
    return createDocumentVersion(db, {
      authorship: { kind: "author", userId: session.user_id },
      id: versionId,
      document_id: documentId,
      storage_path: sourcePath,
      pdf_storage_path: pdfPath,
      source: editorSave ? "user_edit" : "user_upload",
      ...(session.via_client_id ? { via_client_id: session.via_client_id } : {}),

      filename: keptName,
      file_type: file.file_type,
      size_bytes: artifact.size,
      page_count: pageCount,
      textless_page_count: textlessPageCount,
      content_sha256: artifact.sha256,
      ...(baseVersionId ? { base_version_id: baseVersionId } : {}),
      ...(label ? { label } : {}),
    }, ...forJob(job, overPendingChanges));
  };
  // The web editor's save is not looked through: the person decides there, the file is saved first and
  // the decision recorded after it, so closing a change here would undo what they decided.
  const { data: version, error, changes } = editorSave
    ? await writeVersion(null)
    : await writeOverPendingChanges(
        db,
        { documentId, next: () => uploadedFile(sourcePath, file, artifact), background: { waitMs: PARSER_SLOT_WAIT_MS } },
        writeVersion,
      );
  requireJobHeld(error);
  // The document moved on while the upload was processed: the RPC refused the
  // version under the document lock. Nothing was written; drop these bytes.
  if ((baseVersionId && isVersionConflict(error)) || isPendingChangesMoved(error))
    throw new ChangedDocumentError();
  // Adding a version to a document that has been deleted is the same race as
  // the create path, with the same answer: stop, and clean up these bytes.
  if (error && isMissingDocumentError(error))
    throw new DeletedDocumentError(documentId);
  if (error || !version)
    throw error ?? new Error("version_insert_returned_no_data");

  await queueScanReadingOnUpload(db, {
    documentId,
    versionId,
    userId: session.user_id,
    userEmail: session.user_email ?? undefined,
  });

  const {
    id,
    version_number,
    source,
    created_at,
    filename,
    file_type,
    size_bytes,
    page_count,
    textless_page_count,
  } = version;
  return {
    id,
    version_number,
    source,
    created_at,
    filename,
    file_type,
    size_bytes,
    page_count,
    textless_page_count,
    ...changes,
  };
}

async function processReplacementDocumentVersion(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
  artifact: SealedFileArtifact,
  holdsJob?: HoldsJob,
  job?: HeldUploadJob,
) {
  const documentId = session.destination.document_id as string;
  const versionId = session.destination.version_id as string;
  await requireWritableDestination(db, session, file, holdsJob);
  const { data: current, error: currentError } = await db
    .from("document_versions")
    .select(
      "id, storage_path, pdf_storage_path, version_number, source, created_at, filename, file_type, size_bytes, page_count, content_sha256",
    )
    .eq("id", versionId)
    .eq("document_id", documentId)
    .is("deleted_at", null)
    .single();
  if (currentError || !current) {
    throw currentError ?? new Error("version_not_found");
  }

  const expectedHash = session.destination.expected_content_sha256 as string | undefined;
  if (expectedHash) {
    // A worker retry after committing the replacement must be idempotent.
    if (current.content_sha256 === artifact.sha256) return {
      id: current.id,
      version_number: current.version_number,
      source: current.source,
      created_at: current.created_at,
      filename: current.filename,
      file_type: current.file_type,
      size_bytes: current.size_bytes,
      page_count: current.page_count,
    };
    let currentHash = current.content_sha256 as string | null;
    if (!currentHash) {
      const hash = createHash("sha256");
      for await (const chunk of await createFileReadStream(current.storage_path)) hash.update(chunk);
      currentHash = hash.digest("hex");
    }
    if (currentHash !== expectedHash) throw new ChangedDocumentError();
  }

  const versionSlug = file.resource_id.replace(/-/g, "");
  const sourcePath = versionStorageKey(
    session.user_id,
    documentId,
    versionSlug,
    file.filename,
  );
  await holdsJob?.();
  await copyFile(file.sealed_storage_path, sourcePath);
  // The same update replaces or clears the previous rendition, so stale PDF
  // content is never served; lifecycle cleanup retires that object.
  const pdfPath = await buildPdfRendition({
    sourceFilePath: artifact.filePath,
    workingDirectory: artifact.directory,
    fileType: file.file_type,
    userId: session.user_id,
    documentId,
    versionSlug,
    sourceStoragePath: sourcePath,
  });
  const pdfCounts =
    file.file_type === "pdf" ? await readPdfCounts(artifact.filePath) : null;
  const pageCount = pdfCounts?.pageCount ?? null;
  const textlessPageCount = pdfCounts?.textlessPageCount ?? null;
  // A version with no name of its own stays without one.
  const keptName = current.filename ? keptFilename(current.filename as string, file.file_type) : current.filename;
  const writeReplacement = async (overPendingChanges: PendingChangesAsRead | null) => {
    await requireWritableDestination(db, session, file, holdsJob);
    await holdsJob?.();
    const written = await updateDocumentVersion(
      db,
      documentId,
      versionId,
      {
        storage_path: sourcePath,
        pdf_storage_path: pdfPath,
        filename: keptName,
        file_type: file.file_type,
        size_bytes: artifact.size,
        page_count: pageCount,
        textless_page_count: textlessPageCount,
        content_sha256: artifact.sha256,
        created_at: new Date().toISOString(),
      },
      {
        actorUserId: session.user_id,
        ...(expectedHash ? { expectedStoragePath: current.storage_path, expectedContentSha256: current.content_sha256 ?? null } : {}),
        ...(job ? { job } : {}),
        ...(overPendingChanges ? { overPendingChanges } : {}),
      },
    );
    requireJobHeld(written.error);
    if (!("sealed" in written && written.sealed))
      return {
        data: written.data as Record<string, unknown> | null,
        error: written.error as unknown,
        changes: "changes" in written ? written.changes : undefined,
        versionId,
      };
    // A sealed version keeps its content: the replacement is a new version
    // with its own approval, on top of the one it replaces.
    const created = await createDocumentVersion(db, {
      // The replacement stays held under the sealed version's training author.
      authorship: { kind: "copy", sourceVersionId: versionId },
      id: file.resource_id,
      document_id: documentId,
      storage_path: sourcePath,
      pdf_storage_path: pdfPath,
      source: "user_edit",
      filename: keptName,
      file_type: file.file_type,
      size_bytes: artifact.size,
      page_count: pageCount,
      textless_page_count: textlessPageCount,
      content_sha256: artifact.sha256,
      base_version_id: versionId,
    }, ...forJob(job, overPendingChanges));
    requireJobHeld(created.error);
    if (isVersionConflict(created.error))
      throw new ChangedDocumentError();
    return {
      data: created.data
        ? {
            id: created.data.id,
            version_number: created.data.version_number,
            source: created.data.source,
            created_at: created.data.created_at,
            filename: created.data.filename,
            file_type: created.data.file_type,
            size_bytes: created.data.size_bytes,
            page_count: created.data.page_count,
            textless_page_count: created.data.textless_page_count,
          } as Record<string, unknown>
        : null,
      error: created.error as unknown,
      changes: created.changes,
      versionId: created.data?.id ?? versionId,
    };
  };
  // Only the current version's file is what the pending changes are marked in.
  const { data: updated, error, changes, versionId: resultVersionId } = await writeOverPendingChanges(
    db,
    {
      documentId,
      next: (now) => (now.id === versionId ? uploadedFile(sourcePath, file, artifact) : null),
      background: { waitMs: PARSER_SLOT_WAIT_MS },
    },
    writeReplacement,
  );
  if (isPendingChangesMoved(error))
    throw new ChangedDocumentError();
  if (!error && !updated && expectedHash)
    throw new ChangedDocumentError();
  if (error || !updated)
    throw error ?? new Error("version_update_returned_no_data");

  await queueScanReadingOnUpload(db, {
    documentId,
    versionId: resultVersionId,
    userId: session.user_id,
    userEmail: session.user_email ?? undefined,
  });
  return { ...updated, ...changes };
}

export async function processUploadFile(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
  holdsJob?: HoldsJob,
  job?: HeldUploadJob,
) {
  const artifact = await requireSealedFile(file);
  try {
    if (file.file_type === "pdf") await validatePdfFile(artifact.filePath);
    if (isMarkdownDocumentType(file.file_type))
      await validateMarkdownFile(artifact.filePath);
    if (file.file_type === "docx") await validateDocxFile(artifact);
    if (isMediaDocumentType(file.file_type)) await validateMediaFile(artifact.filePath, file.file_type);
    switch (session.purpose) {
      case "document_create":
        return await processCreatedDocument(db, session, file, artifact, holdsJob, job);
      case "document_version_create":
        return await processNewDocumentVersion(db, session, file, artifact, holdsJob, job);
      case "document_version_replace":
        return await processReplacementDocumentVersion(
          db,
          session,
          file,
          artifact,
          holdsJob,
          job,
        );
      case "skill_reference_create":
        // Complete upload sessions created by the previous release using the
        // standard skill-asset document path.
        return await processCreatedDocument(
          db,
          {
            ...session,
            purpose: "document_create",
            destination: {
              scope: "skill",
              skill_id: session.destination.skill_id,
            },
          },
          file,
          artifact,
          holdsJob,
          job,
        );
      case "skill_reference_replace":
        // A former replacement is retained as a new version so history is not
        // destroyed during a rolling deployment.
        return await processNewDocumentVersion(
          db,
          {
            ...session,
            purpose: "document_version_create",
            destination: {
              document_id: session.destination.reference_id,
            },
          },
          file,
          artifact,
          holdsJob,
          job,
        );
    }
  } finally {
    await removeTemporaryArtifact(artifact.directory);
  }
}

async function heartbeatJob(db: Db, jobId: string, workerId: string) {
  const { data, error } = await db
    .from("upload_processing_jobs")
    .update({
      locked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId)
    .eq("status", "running")
    .eq("locked_by", workerId)
    .select("id")
    .maybeSingle();
  if (error || !data) throw error ?? leaseLost();
}

/**
 * The job row no longer says this worker holds it: another worker claimed
 * it after the lease aged out, or a sweep retired it. Named, so the error log files
 * it under its own kind (MIKE-BACKEND-M grouped every code-less iteration
 * failure as one anonymous "Failure in upload-worker / iteration").
 */
function leaseLost(): AppError {
  return new AppError("upload.lease_lost", LEASE_LOST_MESSAGE);
}

async function refreshUploadSessionStatus(
  db: Db,
  sessionId: string,
): Promise<unknown> {
  const { data, error } = await db.rpc("refresh_upload_session_status", {
    target_session_id: sessionId,
  });
  if (error) throw error;
  return data;
}

/** Purposes whose worker writes a documents row (the older one is still accepted). */
const createsDocument = (session: UploadSessionRow): boolean =>
  session.purpose === "document_create" || session.purpose === "skill_reference_create";

async function markCreatedDocumentFailed(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
): Promise<void> {
  if (!createsDocument(session)) return;
  const { error } = await db
    .from("documents")
    .update({ status: "error", updated_at: new Date().toISOString() })
    .eq("id", file.resource_id)
    .eq("status", "processing");
  if (error) throw error;
}

async function removeFailedCreatedDocument(
  db: Db,
  session: UploadSessionRow,
  file: UploadFileRow,
): Promise<void> {
  if (!createsDocument(session)) return;
  markStage("failed-document-remove");
  // The row goes first, and the objects only if the row went. An earlier
  // attempt of this job may have committed a version (which sets
  // current_version_id) and then lost its worker; the row survives this
  // delete, and its version still points at these same storage keys.
  const { data: removed, error } = await db
    .from("documents")
    .delete()
    .eq("id", file.resource_id)
    .eq("status", "error")
    .is("current_version_id", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!removed) return;
  await deleteFilesBestEffort(
    [
      storageKey(session.user_id, file.resource_id, file.filename),
      convertedPdfKey(session.user_id, file.resource_id),
    ],
    "failed-document-remove",
  );
}

/**
 * Put a claimed job back in the queue without spending an attempt: the claim
 * RPC charged one, and a busy parser says nothing about the file. Mirrors
 * DbJobDeferredError for db_jobs, which upload jobs (their own table) do not use.
 */
async function deferUploadJob(
  db: Db,
  job: UploadJobRow,
  sessionId: string,
  workerId: string,
): Promise<void> {
  const now = new Date();
  const { data: deferred, error: deferError } = await db
    .from("upload_processing_jobs")
    .update({
      status: "queued",
      attempts: Math.max(0, job.attempts - 1),
      available_at: new Date(now.getTime() + PARSER_BUSY_RETRY_MS).toISOString(),
      locked_at: null,
      locked_by: null,
      error_code: "document_extraction_busy",
      updated_at: now.toISOString(),
    })
    .eq("id", job.id)
    .eq("locked_by", workerId)
    .select("id")
    .maybeSingle();
  if (deferError || !deferred) throw deferError ?? leaseLost();
  notifyUploadJobDueAt(now.getTime() + PARSER_BUSY_RETRY_MS);
  const { error: fileError } = await db
    .from("upload_session_files")
    .update({ status: "uploaded", error_code: null, updated_at: now.toISOString() })
    .eq("id", job.file_id)
    .eq("session_id", sessionId)
    .eq("status", "processing");
  if (fileError) throw fileError;
  await refreshUploadSessionStatus(db, sessionId);
}

export async function processUploadJob(
  db: Db,
  jobId: string,
  workerId: string,
): Promise<void> {
  setOperation("documents.upload.complete");
  markStage("claim");
  // maybeSingle(): zero rows is a missing row, named below, not a PostgREST
  // PGRST116 error. Database failures still arrive on the error path.
  const { data: job, error: jobError } = await db
    .from("upload_processing_jobs")
    .select("id, session_id, file_id, attempts, locked_by")
    .eq("id", jobId)
    .eq("status", "running")
    .eq("locked_by", workerId)
    .maybeSingle();
  if (jobError || !job)
    throw jobError ?? new AppError("upload.job_missing", "upload_job_not_found");
  const typedJob = job as UploadJobRow;
  const { data: session, error: sessionError } = await db
    .from("upload_sessions")
    .select("id, user_id, user_email, purpose, destination, status, via_client_id")
    .eq("id", typedJob.session_id)
    .maybeSingle();
  if (sessionError || !session) {
    throw sessionError
      ?? new AppError("upload.session_missing", "upload_session_not_found");
  }
  const typedSession = session as UploadSessionRow;
  const { data: fileRow, error: filesError } = await db
    .from("upload_session_files")
    .select("*")
    .eq("session_id", typedSession.id)
    .eq("id", typedJob.file_id)
    .maybeSingle();
  if (filesError || !fileRow) {
    throw filesError
      ?? new AppError("upload.file_missing", "upload_session_file_not_found");
  }
  const file = fileRow as UploadFileRow;
  const terminalUploadFailure =
    file.status === "error" &&
    !!file.error_code &&
    TERMINAL_UPLOAD_ERROR_CODES.has(file.error_code);

  const startedAt = Date.now();
  const wallClockMs = uploadJobWallClockMs();
  const heartbeat: NodeJS.Timeout = setInterval(() => {
    // Past the wall-clock budget, stop renewing the lease. A wedged job then
    // ages out and claim_upload_processing_job can steal it for a retry
    // instead of the slot being held forever.
    if (Date.now() - startedAt >= wallClockMs) {
      clearInterval(heartbeat);
      return;
    }
    void heartbeatJob(db, jobId, workerId).catch((error) => {
      reportError(error, {
        level: "warning",
        tags: { component: "upload-worker", stage: "heartbeat" },
        extra: { job_id: jobId, worker_id: workerId },
      });
      console.error("[upload-worker] heartbeat failed", { jobId, error });
    });
  }, UPLOAD_WORKER_HEARTBEAT_MS);
  heartbeat.unref();

  let failed = false;
  let terminalProcessingFailure = false;
  try {
    if (file.status !== "completed" && !terminalUploadFailure) {
      await heartbeatJob(db, jobId, workerId);
      const { error: statusError } = await db
        .from("upload_session_files")
        .update({
          status: "processing",
          error_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", file.id)
        .eq("session_id", typedSession.id);
      if (statusError) throw statusError;

      let result: unknown;
      try {
        markStage("process-file");
        result = await processUploadFile(
          db,
          typedSession,
          file,
          () => heartbeatJob(db, jobId, workerId),
          { jobId, workerId },
        );
      } catch (error) {
        // A failed timer heartbeat makes ownership uncertain. Re-prove the
        // lease before recording even a failure result.
        await heartbeatJob(db, jobId, workerId);
        if (error instanceof ExtractionBusyError) {
          // Other files held the parser for the whole wait. Nothing is wrong
          // with this one: requeue it, give back the attempt the claim
          // charged, and report nothing.
          await deferUploadJob(db, typedJob, typedSession.id, workerId);
          return;
        }
        failed = true;
        // These failures cannot be fixed by retrying the same upload.
        terminalProcessingFailure =
          error instanceof DeletedDocumentError ||
          error instanceof ChangedDocumentError ||
          error instanceof DestinationUnavailableError ||
          error instanceof InvalidPdfFileError ||
          error instanceof InvalidMarkdownFileError ||
          error instanceof InvalidMediaFileError ||
          (error instanceof DocxValidationError && error.code !== "processing_failed");
        if (
          !(error instanceof ChangedDocumentError) &&
          !(error instanceof DestinationUnavailableError) &&
          !(error instanceof InvalidPdfFileError) &&
          !(error instanceof InvalidMarkdownFileError) &&
          !(error instanceof InvalidMediaFileError) &&
          !(error instanceof DocxValidationError && error.code === "invalid_docx_package")
        ) {
          reportError(error, {
            tags: {
              component: "upload-worker",
              stage: "process-file",
              purpose: typedSession.purpose,
            },
            extra: {
              job_id: jobId,
              session_id: typedSession.id,
              file_id: file.id,
            },
          });
          console.error("[upload-worker] file processing failed", {
            jobId,
            sessionId: typedSession.id,
            fileId: file.id,
            purpose: typedSession.purpose,
            error,
          });
        }
        const { error: updateError } = await db
          .from("upload_session_files")
          .update({
            status: "error",
            error_code: error instanceof ChangedDocumentError
              ? "document_changed"
              : error instanceof DeletedDocumentError ? "document_deleted"
              : error instanceof DestinationUnavailableError ? "destination_unavailable"
              : error instanceof InvalidPdfFileError ? "invalid_pdf_file"
              : error instanceof InvalidMarkdownFileError ? "invalid_markdown_file"
              : error instanceof InvalidMediaFileError ? "invalid_media_file"
              : error instanceof DocxValidationError ? error.code
              : "processing_failed",
            updated_at: new Date().toISOString(),
          })
          .eq("id", file.id)
          .eq("session_id", typedSession.id);
        if (updateError) throw updateError;
        await markCreatedDocumentFailed(db, typedSession, file);
        await heartbeatJob(db, jobId, workerId);
      }

      if (!failed) {
        // Long conversions may outlive a lease heartbeat. Re-prove ownership
        // before publishing the result or deleting the sealed source object.
        await heartbeatJob(db, jobId, workerId);
        const { error } = await db
          .from("upload_session_files")
          .update({
            status: "completed",
            result,
            error_code: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", file.id)
          .eq("session_id", typedSession.id);
        if (error) throw error;
        markStage("sealed-source-after-process");
        await deleteFileBestEffort(file.sealed_storage_path, "sealed-source-after-process");
        await heartbeatJob(db, jobId, workerId);
      }
    }
  } finally {
    clearInterval(heartbeat);
  }

  const now = new Date().toISOString();
  // Invalid files, deleted destinations, and stale saves cannot succeed on retry.
  if (
    failed &&
    !terminalProcessingFailure &&
    typedJob.attempts < UPLOAD_JOB_MAX_ATTEMPTS
  ) {
    const retryAtMs = Date.now() + typedJob.attempts * 5_000;
    const retryAt = new Date(retryAtMs).toISOString();
    const { data: retried, error: retryError } = await db
      .from("upload_processing_jobs")
      .update({
        status: "queued",
        available_at: retryAt,
        locked_at: null,
        locked_by: null,
        error_code: "file_processing_failed",
        updated_at: now,
      })
      .eq("id", jobId)
      .eq("locked_by", workerId)
      .select("id")
      .maybeSingle();
    if (retryError || !retried) {
      throw retryError ?? leaseLost();
    }
    notifyUploadJobDueAt(retryAtMs);
    const { error: fileRetryError } = await db
      .from("upload_session_files")
      .update({
        status: "uploaded",
        error_code: null,
        updated_at: now,
      })
      .eq("id", typedJob.file_id)
      .eq("session_id", typedSession.id)
      .eq("status", "error")
      .eq("error_code", "processing_failed");
    if (fileRetryError) throw fileRetryError;
    await refreshUploadSessionStatus(db, typedSession.id);
    return;
  }

  const partialFailure = failed || terminalUploadFailure;
  if (partialFailure) {
    if (failed) await removeFailedCreatedDocument(db, typedSession, file);
    const { data: failedFiles } = await db
      .from("upload_session_files")
      .select("sealed_storage_path")
      .eq("session_id", typedSession.id)
      .eq("status", "error");
    markStage("failed-file-sealed");
    for (const failedFile of failedFiles ?? []) {
      if (failedFile.sealed_storage_path) {
        await deleteFileBestEffort(failedFile.sealed_storage_path, "failed-file-sealed");
      }
    }
  }
  const { data: finished, error: finishError } = await db
    .from("upload_processing_jobs")
    .update({
      status: "completed",
      locked_at: null,
      locked_by: null,
      error_code: partialFailure ? "partial_failure" : null,
      updated_at: now,
    })
    .eq("id", jobId)
    .eq("locked_by", workerId)
    .select("id")
    .maybeSingle();
  if (finishError || !finished) {
    throw finishError ?? leaseLost();
  }
  // This attempt ended the job: nothing stores under its keys any more, so
  // what its attempts copied is handed to the cleanup queue (durable,
  // best-effort). A job that goes on queues nothing, and neither does an
  // attempt that lost the job before this point.
  if (partialFailure) await queueEndedJobObjects(db, typedSession, file);
  await indexUploadedMatter(
    db,
    typedSession,
    await refreshUploadSessionStatus(db, typedSession.id),
  );
}

export async function cleanupUploadSessions(db: Db): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const { error: expireError } = await db
    .from("upload_sessions")
    .update({
      status: "expired",
      error_code: "session_expired",
      updated_at: nowIso,
    })
    .eq("status", "pending_upload")
    .lt("expires_at", nowIso);
  if (expireError) throw expireError;

  const verificationCutoff = new Date(
    now.getTime() - UPLOAD_VERIFICATION_LEASE_SECONDS * 1000,
  ).toISOString();
  const { error: verificationError } = await db
    .from("upload_sessions")
    .update({
      status: "error",
      error_code: "verification_timeout",
      updated_at: nowIso,
    })
    .eq("status", "verifying")
    .lt("updated_at", verificationCutoff);
  if (verificationError) throw verificationError;

  const staleLease = new Date(
    now.getTime() - UPLOAD_JOB_LEASE_SECONDS * 1000,
  ).toISOString();
  const { data: exhaustedJobs, error: exhaustedError } = await db
    .from("upload_processing_jobs")
    .select("id, session_id, file_id")
    .eq("status", "running")
    .gte("attempts", UPLOAD_JOB_MAX_ATTEMPTS)
    .lt("locked_at", staleLease)
    .limit(20);
  if (exhaustedError) throw exhaustedError;
  for (const job of exhaustedJobs ?? []) {
    // Read before the job ends: a failed read leaves it for the next sweep.
    const { data: endedSession, error: endedSessionError } = await db
      .from("upload_sessions")
      .select("id, user_id, user_email, purpose, destination, status")
      .eq("id", job.session_id)
      .maybeSingle();
    if (endedSessionError) throw endedSessionError;
    const { data: endedFile, error: endedFileError } = await db
      .from("upload_session_files")
      .select("*")
      .eq("session_id", job.session_id)
      .eq("id", job.file_id)
      .maybeSingle();
    if (endedFileError) throw endedFileError;
    const { data: ended, error: jobError } = await db
      .from("upload_processing_jobs")
      .update({
        status: "error",
        locked_at: null,
        locked_by: null,
        error_code: "retry_limit_exceeded",
        updated_at: nowIso,
      })
      .eq("id", job.id)
      .eq("status", "running")
      .select("id")
      .maybeSingle();
    if (jobError) throw jobError;
    // This sweep ended the job: its attempts' copies go to the cleanup queue.
    if (ended && endedSession && endedFile)
      await queueEndedJobObjects(db, endedSession as UploadSessionRow, endedFile as UploadFileRow);
    const { error: fileError } = await db
      .from("upload_session_files")
      .update({
        status: "error",
        error_code: "processing_failed",
        updated_at: nowIso,
      })
      .eq("id", job.file_id)
      .eq("session_id", job.session_id)
      .eq("status", "processing");
    if (fileError) throw fileError;
    const sessionStatus = await refreshUploadSessionStatus(db, job.session_id);
    if (endedSession)
      await indexUploadedMatter(db, endedSession as UploadSessionRow, sessionStatus);
  }

  // Abandoned jobs are retried once their lease expires. Reported, so that
  // how often a worker dies mid-job, and what it costs, can be seen.
  const { data: abandonedJobs, error: abandonedError } = await db
    .from("upload_processing_jobs")
    .select("id, attempts, locked_at")
    .eq("status", "running")
    .lt("locked_at", new Date(now.getTime() - UPLOAD_JOB_SILENT_MS).toISOString())
    .limit(20);
  if (abandonedError) throw abandonedError;
  if (reportedAbandonedJobs.size > 1000) reportedAbandonedJobs.clear();
  for (const job of abandonedJobs ?? []) {
    if (reportedAbandonedJobs.has(job.id)) continue;
    reportedAbandonedJobs.add(job.id);
    reportError(new AppError("upload.job_abandoned", "upload_job_stopped_renewing"), {
      level: "warning",
      fingerprint: ["upload-job-abandoned"],
      tags: { component: "upload-worker", stage: "lease" },
      extra: {
        job_id: job.id,
        attempts: job.attempts,
        silent_seconds: Math.round((now.getTime() - Date.parse(job.locked_at)) / 1000),
      },
    });
  }

  const { data: sessions, error: sessionsError } = await db
    .from("upload_sessions")
    .select("id")
    .in("status", ["expired", "cancelled", "error"])
    .is("cleaned_at", null)
    .limit(20);
  if (sessionsError) throw sessionsError;
  for (const session of sessions ?? []) {
    const { data: files, error: filesError } = await db
      .from("upload_session_files")
      .select("status, staging_storage_path, sealed_storage_path")
      .eq("session_id", session.id);
    if (filesError) throw filesError;
    for (const file of files ?? []) {
      // A session can expire while an earlier file is already queued or being
      // processed. Never remove its sealed source out from under the worker.
      if (["uploaded", "processing", "completed"].includes(file.status)) {
        continue;
      }
      // Null/empty paths are skipped inside; one warning per file at most.
      markStage("session-expiry");
      await deleteFilesBestEffort(
        [file.staging_storage_path, file.sealed_storage_path],
        "session-expiry",
      );
    }
    const { error } = await db
      .from("upload_sessions")
      .update({ cleaned_at: nowIso, updated_at: nowIso })
      .eq("id", session.id)
      .is("cleaned_at", null);
    if (error) throw error;
  }

  const retentionCutoff = new Date(
    now.getTime() - UPLOAD_SESSION_RETENTION_MS,
  ).toISOString();
  const { data: retained, error: retentionError } = await db
    .from("upload_sessions")
    .select("id")
    .in("status", ["completed", "expired", "cancelled", "error"])
    .not("cleaned_at", "is", null)
    .lt("updated_at", retentionCutoff)
    .limit(20);
  if (retentionError) throw retentionError;
  const retainedIds = (retained ?? []).map((session) => session.id);
  if (retainedIds.length > 0) {
    const { error } = await db
      .from("upload_sessions")
      .delete()
      .in("id", retainedIds);
    if (error) throw error;
  }
}

async function claimNextUploadJob(
  db: Db,
  workerId: string,
  maxRunningPerUser: number,
) {
  const { data, error, status } = await db.rpc("claim_upload_processing_job", {
    target_worker_id: workerId,
    target_lease_seconds: UPLOAD_JOB_LEASE_SECONDS,
    target_max_running_per_user: maxRunningPerUser,
  });
  // A PostgREST error is a plain object: give it a stack here and keep its
  // `code` (PGRST202 = RPC missing, i.e. migrations not applied) on the
  // cause chain, where the diagnostic classifier reads it into failure_code.
  if (error) throw asReportableError(withResponseStatus(error, status), claimNextUploadJob);
  return typeof data === "string" && data ? data : null;
}

export function startUploadProcessingWorkers(options: {
  concurrency: number;
  maxRunningPerUser: number;
  /**
   * False in a standalone worker process: the API that queues jobs is in
   * another process, its signal never arrives, and polling is how jobs are
   * found. The idle poll then stays at one second.
   */
  hearsQueueSignal?: boolean;
}) {
  const concurrency = Math.max(1, Math.floor(options.concurrency));
  const maxRunningPerUser = Math.max(
    1,
    Math.min(concurrency, Math.floor(options.maxRunningPerUser)),
  );
  const workerId = `${hostname()}:${process.pid}:${randomUUID()}`;
  // One report per failure class per PROCESS, quiet repeats, backed-off
  // polling: a broken RPC fails every claim, and reporting each one filed an
  // event per tick for hours (MIKE-BACKEND-K: 2,451 events from one worker
  // thread).
  const failures = createPollFailureGate({
    label: "[upload-worker] iteration",
    baseDelayMs: UPLOAD_WORKER_POLL_MS,
    maxDelayMs: UPLOAD_WORKER_MAX_BACKOFF_MS,
  });
  let lastCleanupAt = 0;

  // One claim loop for all `concurrency` job slots; see uploads.claimLoop.ts
  // for why the slots do not each poll.
  const loop = startClaimLoop({
    concurrency,
    idleDelayMs: UPLOAD_WORKER_POLL_MS,
    maxIdleDelayMs:
      options.hearsQueueSignal === false
        ? UPLOAD_WORKER_POLL_MS
        : UPLOAD_WORKER_MAX_IDLE_POLL_MS,
    failures,
    claim: async () => {
      const db = createServerSupabase();
      if (Date.now() - lastCleanupAt >= 60_000) {
        // Own scope: the stages cleanup marks must not land on a later job.
        await Promise.all([
          runIsolated(() => cleanupUploadSessions(db)),
          cleanupUploadProcessingTempFiles(),
        ]);
        lastCleanupAt = Date.now();
      }
      return claimNextUploadJob(db, workerId, maxRunningPerUser);
    },
    // Each job in its own diagnostic scope: several run in this
    // process at once, and the operation/stages one job records must not
    // land on another's failure.
    run: (jobId) =>
      runIsolated(() => processUploadJob(createServerSupabase(), jobId, workerId)),
    onFailure: (thrown, verdict) => {
      // Nothing above this loop: an error here means claiming or the job
      // wrapper itself broke, and without a log line the worker just polls on.
      if (!verdict.report) return;
      const error = asReportableError(thrown);
      reportError(error, {
        tags: { component: "upload-worker", stage: "iteration" },
        extra: { worker_id: workerId },
      });
      // The Error object itself, not its message: the log keeps the stack
      // and the structured code.
      console.error("[upload-worker] iteration failed", { workerId, error });
    },
  });
  const stopListening = onUploadJobQueued(() => loop.wake());

  return () => {
    stopListening();
    loop.stop();
  };
}
