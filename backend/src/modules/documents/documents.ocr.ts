// Scan reading (layer 6, docs/document-ocr.md): a PDF with pages that have no
// text layer is read with the owner's own LandingAI key, in the background, and
// the reading is merged into the text the assistant, the search and the
// Markdown conversion already use.
import { currentConfirmedEmail } from "../../lib/confirmedEmail";
import { assertAuthorizationStamp, readAuthorizationStamp } from "../../lib/authorizationEpoch";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import { continueSummaryAfterScan } from "../../lib/documentSummaryQueue";
import { NonRetryableJobError } from "../../lib/dbq/runner";
import { DbJobDeferredError, type DbJob } from "../../lib/dbq/types";
import { loadActiveVersion, type ActiveVersion } from "../../lib/documentVersions";
import { ExtractionBusyError, withBackgroundExtraction } from "../../lib/extraction/isolated";
import { resolveScanKey } from "../../lib/ocr/key";
import { recordLandingAiUsage } from "../../lib/ocr/usage";
import { OcrError, parsePdfWithLandingAi, LANDINGAI_MODEL, type OcrErrorCode } from "../../lib/ocr/landingai";
import { boundOcrReading, boundOcrWords, estimateOcrCostUsd, type OcrPageWords } from "../../lib/ocr/pages";
import { scanReadingStoreLimits } from "../../lib/runtimeConfig";
import { reportError, setOperation } from "../../lib/observability/report";
import { can, DOCUMENT_EDIT_FORBIDDEN } from "../../lib/permissions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { downloadFile } from "../../lib/storage";
import { assertVersionReleasable } from "../../lib/trainingRelease";
import { ensureDocumentAccess } from "./documents.access";
import { extractAndPublishText } from "./documents.indexing";
import { loadScanState, loadScanWords, type ScanState } from "./documents.ocr.state";
import type { Db } from "./documents.shared";

export const OCR_KEY_MISSING_CODE = "ocr_key_missing";
export const OCR_NOT_SUPPORTED_CODE: OcrErrorCode = "ocr_not_supported";
export const OCR_TOO_LARGE_CODE: OcrErrorCode = "ocr_too_large";
export const DOCUMENT_OCR_JOB = "document.ocr";
/**
 * A reading of a file this big holds its bytes in this process (download, the
 * parser child's copy, the streamed send): one at a time, or API + parser children
 * overrun the backend's 1 GiB (measured 884 MiB for one 100 MiB reading, 1051 MiB
 * for two). 25 MiB: below it the peak stays near the baseline, so small readings
 * keep running in parallel.
 */
export const OCR_LARGE_READING_BYTES = 25 * 1024 * 1024;
const OCR_LARGE_RETRY_MS = 15_000;
let largeReadingActive = false;

/** A retry after a timeout can bill the same pages twice, so one is all a job gets. */
const OCR_MAX_ATTEMPTS = 2;

export type ScanReadingStatus = "none" | "processing" | "ready" | "failed";

export type ScanReadingState = {
  /** The version this state is about (the document's current one). */
  version_id: string;
  /** A PDF that a reading could apply to at all. */
  applicable: boolean;
  status: ScanReadingStatus;
  /** An OcrErrorCode (or ocr_key_missing) when status is failed. */
  error_code: string | null;
  /** A key is saved and on for this person in this document's context. */
  key_available: boolean;
  can_edit: boolean;
  /** Pages without text remain unread and no reading is running. */
  needs_reading: boolean;
  page_count: number | null;
  textless_page_count: number | null;
  /** The service's estimate while a reading runs, whole percent; null when it gives none. */
  progress: number | null;
  /** The reading kept the words with their boxes (readings made before they were kept did not). */
  has_words: boolean;
  /** Opening the document starts a reading by itself: none yet (or one without boxes) and everything needed is in place. */
  auto_start: boolean;
  estimated_cost_usd: number | null;
  /** What the last finished reading cost, in LandingAI credits. */
  credits: number | null;
};

type Target = {
  doc: { id: string; org_id: string | null };
  version: ActiveVersion;
  canEdit: boolean;
};

async function openTarget(
  db: Db,
  args: { documentId: string; userId: string; userEmail: string | undefined },
): Promise<ServiceResult<Target>> {
  const access = await ensureDocumentAccess(args.documentId, args.userId, args.userEmail, db, {
    select: "id, user_id, project_id, org_id, skill_id, current_version_id, archived_at",
  });
  if (!access.ok) {
    if (access.kind === "error") return internalFailure(access.error);
    return failure("not_found", "Document not found");
  }
  const version = await loadActiveVersion(args.documentId, db);
  if (!version) return failure("not_found", "No file available");
  return ok({
    doc: { id: access.doc.id, org_id: access.doc.org_id ?? null },
    version,
    canEdit: can(access.projectRole, "content.edit"),
  });
}

const isPdf = (version: ActiveVersion) => (version.file_type ?? "").toLowerCase() === "pdf";
const isScannedPdf = (version: ActiveVersion) => isPdf(version) && (version.textless_page_count ?? 0) > 0;

async function describeState(db: Db, userId: string, target: Target): Promise<ScanReadingState> {
  const { version } = target;
  const isPdf = (version.file_type ?? "").toLowerCase() === "pdf";
  const row = isPdf ? await loadScanState(db, version.id) : null;
  const current = row && row.source_revision === version.text_revision ? row : null;
  const status: ScanReadingStatus = current ? current.status : "none";
  const keyAvailable = isPdf ? (await resolveScanKey(db, userId, target.doc.org_id)) !== null : false;
  const textless = version.textless_page_count ?? null;
  const pages = version.page_count ?? null;
  const credits = current?.credits === null || current?.credits === undefined ? null : Number(current.credits);
  const processing = status === "processing";
  const canQueue = isPdf && keyAvailable && target.canEdit && !processing;
  const hasWords = current?.has_words === true;
  const autoStart = canQueue
    && ((!current && (textless ?? 0) > 0) || (current?.status === "ready" && !hasWords && (current.pages_read ?? 0) > 0));
  return {
    version_id: version.id,
    applicable: isPdf,
    status,
    error_code: current?.status === "failed" ? current.error_code : null,
    key_available: keyAvailable,
    can_edit: target.canEdit,
    needs_reading: isPdf && (textless ?? 0) > 0 && status !== "processing",
    page_count: pages,
    textless_page_count: textless,
    progress: processing && typeof current?.progress === "number" && current.progress > 0 ? current.progress : null,
    has_words: hasWords,
    auto_start: autoStart,
    // Only the pages without a text layer are sent and billed. After a partial reading
    // `textless` counts just the pages still unread, but reading again sends every scanned
    // page of the file again: the ones already read plus the ones still unread.
    estimated_cost_usd: textless ? estimateOcrCostUsd(textless + (current?.pages_read ?? 0)) : null,
    credits: credits !== null && Number.isFinite(credits) ? credits : null,
  };
}

export async function getScanReadingState(
  db: Db,
  args: { documentId: string; userId: string; userEmail: string | undefined },
): Promise<ServiceResult<ScanReadingState>> {
  try {
    const opened = await openTarget(db, args);
    if (!opened.ok) return opened;
    return ok(await describeState(db, args.userId, opened.data));
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Mark the version as being read and queue the job. Key and permission were
 * already checked. A reading already saved for these same bytes stays in
 * place (and in force) until the new one finishes; if the job cannot be
 * queued the row is failed, never left "processing" with nothing to run.
 */
async function queueReading(
  db: Db,
  target: Target,
  actor: { userId: string; userEmail: string | undefined },
  previous: Pick<ScanState, "source_revision"> | null,
): Promise<void> {
  const { version, doc } = target;
  const revision = version.text_revision;
  if (!revision) throw new Error("document_version_without_revision");
  const now = new Date().toISOString();
  if (previous?.source_revision === revision) {
    const { error } = await db.from("document_version_ocr")
      .update({ status: "processing", error_code: null, progress: null, requested_by: actor.userId, updated_at: now })
      .eq("version_id", version.id).eq("source_revision", revision);
    if (error) throw error;
  } else {
    const { error } = await db.from("document_version_ocr").upsert({
      version_id: version.id,
      source_revision: revision,
      provider: "landingai",
      status: "processing",
      pages: null,
      words: null,
      progress: null,
      model: null,
      credits: null,
      page_count: null,
      failed_pages: [],
      error_code: null,
      requested_by: actor.userId,
      updated_at: now,
    }, { onConflict: "version_id" });
    if (error) throw error;
  }
  try {
    await enqueueDbJob(db, {
      kind: DOCUMENT_OCR_JOB,
      // No key and no document content: the job resolves the key again when it runs.
      payload: {
        documentId: doc.id,
        versionId: version.id,
        revision,
        userId: actor.userId,
        userEmail: actor.userEmail ?? null,
        authorization: await readAuthorizationStamp(db, doc.org_id),
      },
      dedupeKey: `document.ocr:${version.id}:${revision}`,
      maxAttempts: OCR_MAX_ATTEMPTS,
    });
  } catch (error) {
    await finishRow(db, version.id, revision, { status: "failed", error_code: "ocr_unavailable" }).catch(() => false);
    throw error;
  }
}

/**
 * POST: start a reading. `auto` is the document being opened (or read by the
 * assistant) for the first time: it starts the reading only when none was ever
 * made for these bytes, or the one made kept no word boxes, and otherwise
 * answers with the state without starting anything and without an error (a
 * missing key, a view-only person or a version held for training simply start
 * nothing). A reading that failed is never started again by itself: that is
 * the person's "Volver a intentar". A reading already running is never queued
 * a second time, so opening the same document twice bills once.
 */
export async function requestScanReading(
  db: Db,
  args: { documentId: string; userId: string; userEmail: string | undefined; auto?: boolean },
): Promise<ServiceResult<ScanReadingState>> {
  try {
    const opened = await openTarget(db, args);
    if (!opened.ok) return opened;
    const target = opened.data;
    const auto = args.auto === true;
    if (!target.canEdit) return auto ? ok(await describeState(db, args.userId, target)) : failure("forbidden", DOCUMENT_EDIT_FORBIDDEN);
    // A version held for training is not sent anywhere until it is approved.
    const releasable = await assertVersionReleasable(db, target.version);
    if (!releasable.ok) return auto ? ok(await describeState(db, args.userId, target)) : releasable;
    if (auto) {
      const current = isPdf(target.version) ? await loadScanState(db, target.version.id) : null;
      const same = current?.source_revision === target.version.text_revision ? current : null;
      const unread = !same && isScannedPdf(target.version);
      const withoutBoxes = same?.status === "ready" && same.has_words !== true && (same.pages_read ?? 0) > 0;
      const keyed = (unread || withoutBoxes)
        && (await resolveScanKey(db, args.userId, target.doc.org_id)) !== null;
      if (keyed) await queueReading(db, target, args, current);
      return ok(await describeState(db, args.userId, target));
    }
    if (!isScannedPdf(target.version))
      return failure("validation", "This document has no scanned pages to read.", OCR_NOT_SUPPORTED_CODE);
    if ((await resolveScanKey(db, args.userId, target.doc.org_id)) === null)
      return failure(
        "conflict",
        "Add a LandingAI key in Settings to read scanned documents.",
        OCR_KEY_MISSING_CODE,
      );
    const current = await loadScanState(db, target.version.id);
    const running = current?.status === "processing" && current.source_revision === target.version.text_revision;
    if (!running) await queueReading(db, target, args, current);
    return ok(await describeState(db, args.userId, target));
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * The words of a version's reading with their boxes, for the viewer's selectable
 * text layer. Same access as opening the document; null `pages` while there are
 * none (no reading, an older one, or one in progress that has none yet).
 */
export async function getScanWords(
  db: Db,
  args: { documentId: string; userId: string; userEmail: string | undefined; versionId?: string | null },
): Promise<ServiceResult<{ version_id: string; pages: OcrPageWords[] | null }>> {
  try {
    const access = await ensureDocumentAccess(args.documentId, args.userId, args.userEmail, db, {
      select: "id, user_id, project_id, org_id, skill_id, current_version_id, archived_at",
    });
    if (!access.ok) return access.kind === "error" ? internalFailure(access.error) : failure("not_found", "Document not found");
    const version = await loadActiveVersion(args.documentId, db, args.versionId ?? null);
    if (!version?.text_revision || !isPdf(version)) return failure("not_found", "No file available");
    return ok({ version_id: version.id, pages: await loadScanWords(db, version.id, version.text_revision) });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * After an upload: read the scan by itself when a key is available, however many
 * pages it has and however large the file (an upload is at most 100 MiB). Never throws and never
 * blocks the upload; whatever it skips, opening the document tries again.
 */
export async function queueScanReadingOnUpload(
  db: Db,
  args: { documentId: string; versionId: string; userId: string; userEmail: string | undefined },
): Promise<void> {
  try {
    const version = await loadActiveVersion(args.documentId, db, args.versionId);
    if (!version || !isScannedPdf(version)) return;
    const { data: doc, error } = await db.from("documents").select("id, org_id").eq("id", args.documentId).maybeSingle();
    if (error || !doc) return;
    const releasable = await assertVersionReleasable(db, version);
    if (!releasable.ok) return;
    const orgId = (doc as { org_id: string | null }).org_id ?? null;
    if ((await resolveScanKey(db, args.userId, orgId)) === null) return;
    await queueReading(db, { doc: { id: args.documentId, org_id: orgId }, version, canEdit: true }, args, await loadScanState(db, version.id));
  } catch (error) {
    reportError(error, { level: "warning", tags: { component: "documents", stage: "ocr-queue" } });
  }
}

export type ScanWait = "ready" | "waiting" | "not_applicable";

/**
 * For a tool that is about to read a document for the assistant: a scan being
 * read is waited for (polling its state, at most `waitMs`), so the assistant
 * never answers "there is no text" while the text is on its way. A scan nobody
 * has read yet is started first, like opening it. "ready": use the text now;
 * "waiting": still being read when the time ran out (say so plainly);
 * "not_applicable": nothing to wait for (not a scan, no key, failed). Never throws.
 */
export async function awaitScanReading(
  db: Db,
  args: { documentId: string; versionId: string; userId: string; userEmail: string | undefined },
  options: { waitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<ScanWait> {
  try {
    const version = await loadActiveVersion(args.documentId, db, args.versionId);
    if (!version || !isPdf(version) || !version.text_revision) return "not_applicable";
    const waitMs = options.waitMs ?? 120_000;
    const pollMs = options.pollMs ?? 3_000;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const stateOf = async () => {
      const row = await loadScanState(db, version.id);
      return row && row.source_revision === version.text_revision ? row : null;
    };
    let current = await stateOf();
    if (!current && isScannedPdf(version) && version.id === (await loadActiveVersion(args.documentId, db))?.id) {
      // First time anyone reads it: the same start as opening it (it checks access, edit rights, key and training hold).
      // Only the current version: opening a document never reads another one, so an older version is not started.
      await requestScanReading(db, { ...args, auto: true });
      current = await stateOf();
    }
    // A reading that is only being repeated for its word boxes leaves the text it already has in force.
    if (!current || (current.status === "processing" && (current.pages_read ?? 0) > 0)) return "not_applicable";
    const deadline = Date.now() + waitMs;
    for (;;) {
      if (!current || current.status === "failed") return "not_applicable";
      if (current.status === "ready") {
        // The text the reading is merged into is published right after the reading is saved.
        if (current.text_updated_at && Date.parse(current.text_updated_at) >= Date.parse(current.updated_at)) return "ready";
      }
      if (Date.now() >= deadline) return "waiting";
      await sleep(pollMs);
      current = await stateOf();
    }
  } catch {
    return "not_applicable";
  }
}

// --- the job ----------------------------------------------------------------

async function finishRow(db: Db, versionId: string, revision: string, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await db.from("document_version_ocr")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("version_id", versionId).eq("source_revision", revision).eq("status", "processing")
    .select("version_id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

export async function handleDocumentOcr(db: Db, job: DbJob): Promise<void> {
  setOperation("documents.ocr");
  const { documentId, versionId, revision, userId } = job.payload;
  if (typeof documentId !== "string" || typeof versionId !== "string" || typeof revision !== "string" || typeof userId !== "string")
    return;
  // The account's address now: the one copied into the job may belong to somebody else by now.
  const userEmail = await currentConfirmedEmail(db, userId);

  const { data: version, error } = await db.from("document_versions")
    .select("id,document_id,storage_path,file_type,content_sha256,size_bytes,training_stage,text_revision")
    .eq("id", versionId).eq("document_id", documentId).eq("text_revision", revision).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  if (!version?.storage_path) return; // replaced or deleted while queued: nothing to read

  // Same standing as the request had, checked again now. An organization's
  // membership changes advance its epoch; a project share is read live.
  const { data: doc, error: docError } = await db.from("documents").select("id,org_id,archived_at").eq("id", documentId).maybeSingle();
  if (docError) throw docError;
  if (!doc || (doc as { archived_at: string | null }).archived_at) return;
  const orgId = (doc as { org_id: string | null }).org_id ?? null;
  await assertAuthorizationStamp(db, orgId, job.payload.authorization);
  const access = await ensureDocumentAccess(documentId, userId, userEmail, db);
  if (!access.ok || !can(access.projectRole, "content.edit")) throw new NonRetryableJobError("ocr_forbidden");
  const releasable = await assertVersionReleasable(db, version as never);
  if (!releasable.ok) throw new NonRetryableJobError("ocr_held_for_training");

  const existing = await loadScanState(db, versionId);
  if (!existing || existing.source_revision !== revision) return;
  // Only a reading in progress is worked on. A finished one (failed or ready) is never read again by a
  // job that was claimed late or twice: the person's "Volver a intentar" puts the row back in
  // "processing" before it queues the job. A "ready" one only has the merge left: never pay twice.
  if (existing.status !== "processing" && existing.status !== "ready") return;
  // The check and the claim happen with no await between them, so two jobs never both pass.
  // A queued one is deferred (no attempt used, nothing counted against the reading's total
  // time; its row stays "processing") and tries again shortly. A size that is not known counts as large.
  const large = version.size_bytes == null || !(Number(version.size_bytes) <= OCR_LARGE_READING_BYTES);
  if (large) {
    if (largeReadingActive) throw new DbJobDeferredError(new Date(Date.now() + OCR_LARGE_RETRY_MS).toISOString(), "ocr_large_reading_busy");
    largeReadingActive = true;
  }
  // The claim covers every step that holds the file's bytes: the scan, the polling (the bytes stay
  // referenced until the reading returns) and the merge, which downloads the file again.
  // Released once, in finally, never another job's.
  try {
    if (existing.status === "processing") {
      const key = await resolveScanKey(db, userId, orgId);
      if (key === null) {
        await finishRow(db, versionId, revision, { status: "failed", error_code: OCR_KEY_MISSING_CODE });
        return;
      }
      const raw = await downloadFile(version.storage_path);
      if (!raw) throw new Error("ocr_source_unavailable");
      // Only the pages without a text layer are sent (and billed); a PDF that
      // is scanned throughout goes whole, without the page selection.
      const scanned = await scannedPages(raw);
      if (scanned.pages.length === 0) {
        await finishRow(db, versionId, revision, { status: "failed", error_code: OCR_NOT_SUPPORTED_CODE });
        return;
      }
      try {
        const result = await parsePdfWithLandingAi(key, raw, {
          ...(scanned.pages.length < scanned.total ? { pages: scanned.pages } : {}),
          onProgress: progressWriter(db, versionId, revision),
        });
        // Spent once LandingAI answers, whatever becomes of the reading here.
        await recordLandingAiUsage(db, { userId, orgId, surface: "scan_reading", model: result.model, credits: result.credits });
        const stored = boundOcrReading(result, scanReadingStoreLimits());
        if (!stored) {
          // more pages than a reading may store: nothing of it is kept, and it is the same ending as a file too large to read
          await finishRow(db, versionId, revision, { status: "failed", error_code: OCR_TOO_LARGE_CODE });
          return;
        }
        const saved = await finishRow(db, versionId, revision, {
          status: "ready",
          pages: stored.pages,
          model: result.model || LANDINGAI_MODEL,
          credits: result.credits,
          page_count: result.pageCount || null,
          failed_pages: stored.failedPages,
          // Always a list (maybe empty), so a reading that has no boxes is not read again just to look for them.
          words: boundOcrWords(result.words ?? []),
          progress: null,
          error_code: null,
        });
        if (!saved) return; // superseded by a newer request
      } catch (error) {
        // After LandingAI took the file, a retry would bill the same pages again: end it here ("Volver a intentar" is the person's call).
        if (error instanceof OcrError && (!error.retryable || error.submitted)) {
          await finishRow(db, versionId, revision, { status: "failed", error_code: error.code });
          return;
        }
        throw error instanceof OcrError ? new Error(error.code) : error;
      }
    }
    await publishReading(db, { versionId, revision, storage_path: version.storage_path, content_sha256: version.content_sha256 ?? null });
  } finally {
    if (large) largeReadingActive = false;
  }
  // A summary the person asked for by opening this scan was waiting for its text (docs/document-summary.md).
  await continueSummaryAfterScan(db, versionId);
}

/** Saves the service's progress estimate as a whole percent, when it moved by five points: a few writes per reading, none of them touching the text. */
function progressWriter(db: Db, versionId: string, revision: string): (progress: number) => void {
  let last = 0;
  return (progress) => {
    const percent = Math.min(99, Math.max(1, Math.round(progress * 100)));
    if (percent - last < 5) return;
    last = percent;
    void Promise.resolve(db.from("document_version_ocr").update({ progress: percent })
      .eq("version_id", versionId).eq("source_revision", revision).eq("status", "processing"))
      .catch(() => undefined);
  };
}

async function scannedPages(raw: ArrayBuffer): Promise<{ pages: number[]; total: number }> {
  try {
    return await withBackgroundExtraction({ waitMs: 60_000 }, (extract) => extract("pdfTextlessPages", raw, { fileType: "pdf" }));
  } catch (error) {
    if (error instanceof ExtractionBusyError)
      throw new DbJobDeferredError(new Date(Date.now() + 30_000).toISOString(), "document_extraction_busy");
    throw error;
  }
}

/** Merge the saved reading into the version's text and clear the scanned-page warning for what it read. */
export async function publishReading(
  db: Db,
  version: { versionId: string; revision: string; storage_path: string; content_sha256: string | null },
): Promise<void> {
  try {
    await withBackgroundExtraction({ waitMs: 60_000 }, async (extract) => {
      const outcome = await extractAndPublishText(db, { ...version, fileType: "pdf" }, extract);
      if (outcome === "too_large") return;
      const { error } = await db.from("document_versions")
        .update({ textless_page_count: outcome.textlessPageCount })
        .eq("id", version.versionId).eq("text_revision", version.revision).is("deleted_at", null);
      if (error) throw error;
    });
  } catch (error) {
    if (error instanceof ExtractionBusyError)
      throw new DbJobDeferredError(new Date(Date.now() + 30_000).toISOString(), "document_extraction_busy");
    throw error;
  }
}

/** The job ran out of attempts: say so on the version, so the person sees an error and can retry. */
export async function markDocumentOcrFailed(db: Db, job: DbJob): Promise<void> {
  const { versionId, revision } = job.payload;
  if (typeof versionId !== "string" || typeof revision !== "string") return;
  await finishRow(db, versionId, revision, { status: "failed", error_code: "ocr_unavailable" });
}
