import { createHash } from "node:crypto";
import { downloadFile, storageEnabled } from "../../lib/storage";
import { EXTRACTION_MAX_BYTES, ExtractionLimitError, ExtractionBusyError, ExtractionParseError, withBackgroundExtraction } from "../../lib/extraction/isolated";
import { requiresLibreOfficeTextExtraction } from "../../lib/documentTypes";
import { isLargeFile, tryClaimLargeFile, withLargeClaim } from "../../lib/extraction/largeFile";
import { DbJobDeferredError, type Db, type DbJob } from "../../lib/dbq/types";
import { NonRetryableJobError } from "../../lib/dbq/runner";
import { AppError } from "../../lib/appError";
import type { ExtractInSlot } from "../../lib/extraction/isolated";
import { loadReadScan } from "./documents.ocr.state";
import { DOCUMENT_IN_PAPELERA, documentStillWorkable } from "./documents.jobStanding";
import { markErrorHandled, reportError, setOperation } from "../../lib/observability/report";
import { runIsolated } from "../../lib/dbq/jobScope";

export { extractDocumentText } from "../../lib/extraction/documentText";

/**
 * The version names a file that storage does not hold. No retry brings it
 * back, so the text job fails once on it; any other failure to read the file
 * (a store that is down, denied or timing out) is thrown as it is and retried.
 */
class SourceMissingError extends Error {
  constructor() {
    super("document_text_source_unavailable");
    this.name = "SourceMissingError";
  }
}

/** Extract and publish only while the queued version revision still matches. */
export async function handleDocumentExtractText(db: Db, job: DbJob): Promise<void> {
  setOperation("documents.extract");
  const { versionId, revision } = job.payload;
  if (typeof versionId !== "string" || typeof revision !== "string") return;
  try {
    await withBackgroundExtraction({ waitMs: job.status === "running" ? 60_000 : undefined }, async (extract) => {
      const { data: version, error } = await db.from("document_versions")
        .select("id,document_id,storage_path,file_type,filename,content_sha256,text_revision,size_bytes")
        .eq("id", versionId).eq("text_revision", revision).is("deleted_at", null).maybeSingle();
      if (error) throw error;
      if (!version?.storage_path) return; // superseded/deleted work is a successful no-op
      if (!(await documentStillWorkable(db, version.document_id))) return;
      const fileType = version.file_type || version.filename?.split(".").pop() || "";
      // Retrying cannot shrink the file, so too large is final, not a retry.
      if ((version.size_bytes ?? 0) > EXTRACTION_MAX_BYTES) {
        await markDocumentTextFailed(db, job, "too_large");
        return;
      }
      // One large file or LibreOffice conversion at a time (lib/extraction/largeFile.ts): a busy one is deferred before anything is downloaded.
      const release = isLargeFile(version.size_bytes) || requiresLibreOfficeTextExtraction(fileType) ? tryClaimLargeFile() : undefined;
      if (release === null) throw new ExtractionBusyError();
      await withLargeClaim(release, async () => {
        const { data: claim, error: claimError } = await db.from("document_version_texts")
          .update({ status: "processing", error_code: null, updated_at: new Date().toISOString() })
          .eq("version_id", versionId).eq("source_revision", revision)
          .in("status", ["pending", "processing", "failed"]).select("version_id").maybeSingle();
        if (claimError) throw claimError;
        if (!claim) return; // already published, replaced, or deleted
        let outcome: Awaited<ReturnType<typeof extractAndPublishText>>;
        try {
          outcome = await extractAndPublishText(db, { ...version, versionId, revision, fileType }, extract);
        } catch (err) {
          if (!(err instanceof SourceMissingError)) throw err;
          // Fail once, with a code an operator can find and re-queue
          // (backfill:document-text --retry-failed) after restoring the file,
          // and one warning under its own kind rather than three reports that
          // read like a parser bug. A version replaced or deleted since the
          // claim may have had its file removed: its text row has moved on, so
          // this work is obsolete, not failed.
          if (!(await markTextFailed(db, job, "source_unavailable"))) return;
          throw new NonRetryableJobError("document_text_source_unavailable", {
            cause: new AppError("extraction.source_unavailable", "document source file is not in storage"),
            reportLevel: "warning",
          });
        }
        if (outcome === "too_large") await markDocumentTextFailed(db, job, "too_large");
      });
    });
  } catch (error) {
    if (error instanceof ExtractionBusyError) {
      // Existing DB-queue deferral refunds the claim attempt and preserves its fence.
      throw new DbJobDeferredError(new Date(Date.now() + 30_000).toISOString(), "document_extraction_busy");
    }
    throw error;
  }
}

/**
 * Takes the pending text row of a version for a job that publishes the text itself (a picture or a voice note, read by
 * the media module): false when it is already published, replaced or deleted, so the job does nothing.
 */
export async function claimVersionText(db: Db, versionId: string, revision: string): Promise<boolean> {
  const { data, error } = await db.from("document_version_texts")
    .update({ status: "processing", error_code: null, updated_at: new Date().toISOString() })
    .eq("version_id", versionId).eq("source_revision", revision)
    .in("status", ["pending", "processing", "failed"]).select("version_id").maybeSingle();
  if (error) throw error;
  return !!data;
}

type PublishableVersion = {
  versionId: string; revision: string; fileType: string;
  storage_path: string; content_sha256: string | null;
};

/**
 * Read the stored file, extract its text and publish it for `revision`. A scan
 * reading saved for this exact revision is merged into a PDF's own text (the
 * pages with no text layer take the reading), which is how the assistant, the
 * search and the Markdown conversion all see it. Shared by the extraction job
 * and by the scan-reading job, so both produce identical text.
 */
export async function extractAndPublishText(
  db: Db, version: PublishableVersion, extract: ExtractInSlot,
): Promise<{ textlessPageCount: number | null } | "too_large"> {
  const { versionId, revision, fileType } = version;
  const raw = await downloadFile(version.storage_path);
  if (!raw) {
    // The facade answers null both for a missing object (the S3 adapter
    // translates NoSuchKey, and only that) and for storage that is not
    // configured on this worker. With no storage no lookup took place:
    // another worker, or this one once configured, can still read the file.
    if (!storageEnabled) throw new Error("document_text_storage_unconfigured");
    throw new SourceMissingError();
  }
  const hash = createHash("sha256").update(Buffer.from(raw)).digest("hex");
  if (version.content_sha256 && version.content_sha256 !== hash) throw new Error("document_text_source_changed");
  const isPdf = fileType.toLowerCase() === "pdf";
  // The scan reading can be saved while this runs (the upload's extraction and
  // the reading's own publish race). So after publishing, read it again: if it
  // changed, extract and publish once more, which makes the last write the one
  // that includes it.
  let ocr = isPdf ? await loadReadScan(db, versionId, revision) : null;
  for (let attempt = 0; ; attempt++) {
    let extracted: { text: string; textlessPageCount: number | null };
    try {
      extracted = await extract("documentText", raw, ocr ? { fileType, ocr } : { fileType });
    } catch (err) {
      // The source hash matched, so the parser saw the same bytes it will
      // see on every retry: an unreadable file fails once, not three times.
      // The runner's failure hook marks the text failed.
      if (err instanceof ExtractionParseError) throw new NonRetryableJobError("document_text_unreadable", { cause: err, reportLevel: "warning" });
      if (!(err instanceof ExtractionLimitError)) throw err;
      return "too_large";
    }
    const { text, textlessPageCount } = extracted;
    const { error: publishError } = await db.rpc("publish_document_text", {
      p_version_id: versionId, p_revision: revision,
      // PostgreSQL text cannot contain NUL; do not truncate otherwise.
      p_text: text.replaceAll("\0", ""), p_sha256: hash, p_textless_pages: textlessPageCount,
    });
    if (publishError) throw publishError;
    if (!isPdf) return { textlessPageCount };
    const latest = await loadReadScan(db, versionId, revision);
    if (attempt >= 2 || JSON.stringify(latest) === JSON.stringify(ocr)) return { textlessPageCount };
    ocr = latest;
  }
}

/**
 * Mark exhausted work failed without overwriting a newer revision or ready
 * text. Answers whether the current revision's text was marked.
 */
async function markTextFailed(db: Db, job: DbJob, errorCode = "extraction_failed"): Promise<boolean> {
  const { versionId, revision } = job.payload;
  if (typeof versionId !== "string" || typeof revision !== "string") return false;
  // The generic code comes from the failure hook, which runs after the handler
  // and must not replace a specific code the handler already recorded.
  const replaceable = errorCode === "extraction_failed" ? ["pending", "processing"] : ["pending", "processing", "failed"];
  const { data, error } = await db.from("document_version_texts")
    .update({ status: "failed", text_content: null, error_code: errorCode, updated_at: new Date().toISOString() })
    .eq("version_id", versionId).eq("source_revision", revision).in("status", replaceable).select("version_id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/** The runner's failure hook for exhausted text work (and the handler's own specific codes). */
export async function markDocumentTextFailed(db: Db, job: DbJob, errorCode = "extraction_failed"): Promise<void> {
  await markTextFailed(db, job, errorCode);
}

/** Escape-hatch deployments still process durable text work without a runner. */
export async function processDocumentTextInline(db: Db, versionIds?: string[]) {
  if (process.env.DB_JOBS_ENABLED !== "false") return;
  let query = db.from("db_jobs").select("*").eq("kind", "document.extract_text").eq("status", "pending");
  if (versionIds?.length) query = query.in("payload->>versionId", versionIds);
  // By `run_at`, so work that was put off does not keep newer work out of the batch.
  const { data, error } = await query.order("run_at").limit(versionIds?.length ?? 5);
  if (error) throw error;
  for (const job of (data ?? []) as DbJob[]) {
    // Its own diagnostic scope, as the runner gives a job: the handler's
    // operation belongs to this job alone.
    await runIsolated(() => processInlineJob(db, job));
  }
}

async function processInlineJob(db: Db, job: DbJob): Promise<void> {
  try {
    await handleDocumentExtractText(db, job);
    const { error: doneError } = await db.from("db_jobs").update({ status: "done", finished_at: new Date().toISOString() })
      .eq("id", job.id).eq("status", "pending");
    if (doneError) throw doneError;
  } catch (err) {
    // A document in the Papelera is not a failed extraction: the job stays pending.
    if (err instanceof DbJobDeferredError && err.code === DOCUMENT_IN_PAPELERA) {
      const { error } = await db.from("db_jobs").update({ run_at: err.runAt }).eq("id", job.id).eq("status", "pending");
      if (error) throw error;
      return;
    }
    await markDocumentTextFailed(db, job);
    const { error: failedError } = await db.from("db_jobs").update({ status: "failed", last_error: "extraction_failed", finished_at: new Date().toISOString() })
      .eq("id", job.id).eq("status", "pending");
    if (failedError) throw failedError;
    // No runner reports this path: report it as the runner reports a
    // terminal failure (same level), name the job and the kind here, keep the
    // real error as the cause (its code reaches failure_code), and log the
    // same object so the console bridge files no second event.
    const failure = err instanceof AppError
      ? err
      : new AppError("extraction.failed", "document text extraction failed", { cause: err });
    const level = err instanceof NonRetryableJobError
      ? err.reportLevel
      : err instanceof ExtractionLimitError ? "warning" : "error";
    if (level === null) {
      markErrorHandled(failure);
      console.warn("[document-text-inline] extraction failed", { id: job.id, message: failure.message });
      return;
    }
    reportError(failure, {
      level,
      tags: { component: "dbq", job_kind: job.kind, terminal: true },
      extra: { job_id: job.id },
    });
    console.error("[document-text-inline] extraction failed", failure);
  }
}

/** Queue a bounded, resumable batch of missing text, optionally retrying failures. */
export async function backfillDocumentText(db: Db, options: { limit?: number; retryFailed?: boolean } = {}) {
  const { data, error } = await db.rpc("backfill_document_text", {
    p_limit: options.limit ?? 100, p_retry_failed: options.retryFailed ?? false,
  });
  if (error) throw error;
  await processDocumentTextInline(db);
  return Number(data ?? 0);
}
