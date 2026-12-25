import { readingSteps } from "../../../__tests__/helpers/scanReadingRpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { scriptedDb as scripted } from "../../../__tests__/helpers/scriptedDb";
import { withLiveDocument } from "../../../__tests__/helpers/liveDocument";
import type { DbJob } from "../../../lib/dbq/types";
const scriptedDb = (...args: Parameters<typeof scripted>) => withLiveDocument(scripted(...args));
const mocks = vi.hoisted(() => ({ download: vi.fn(), docx: vi.fn(), pdf: vi.fn(), convert: vi.fn(), sheet: vi.fn(), slides: vi.fn(), mammoth: vi.fn(), storageEnabled: true }));
vi.mock("../../../lib/storage", () => ({
  downloadFile: mocks.download,
  get storageEnabled() { return mocks.storageEnabled; },
}));
vi.mock("../../../lib/docxTrackedChanges", () => ({ extractDocxBodyText: mocks.docx, extractDocxReadingText: mocks.docx }));
vi.mock("../../../lib/pdfText", () => ({ extractPdfTextForIndex: mocks.pdf }));
vi.mock("../../../lib/convert", () => ({ docxToPdf: mocks.convert }));
vi.mock("../../../lib/spreadsheet", () => ({ spreadsheetToLLMText: mocks.sheet }));
vi.mock("../../../lib/officeText", () => ({ extractPresentationText: mocks.slides }));
vi.mock("mammoth", () => ({ extractRawText: mocks.mammoth }));
import { NonRetryableJobError, processClaimedJob } from "../../../lib/dbq/runner";
import { ExtractionLimitError, withBackgroundExtraction } from "../../../lib/extraction/isolated";
const reports = vi.hoisted(() => ({ reportError: vi.fn(), setOperation: vi.fn() }));
vi.mock("../../../lib/observability/report", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/observability/report")>();
  reports.reportError.mockImplementation(actual.reportError);
  return { ...actual, reportError: reports.reportError, setOperation: reports.setOperation };
});
import { tryClaimLargeFile } from "../../../lib/extraction/largeFile";
import { DbJobDeferredError } from "../../../lib/dbq/types";
import { diagnosticErrorTags } from "../../../lib/observability/diagnostics";
import { extractDocumentText, handleDocumentExtractText, markDocumentTextFailed, backfillDocumentText, processDocumentTextInline } from "../documents.indexing";
const job = { id: "job", kind: "document.extract_text", payload: { versionId: "v1", revision: "r1" }, status: "pending", attempts: 0, max_attempts: 3, run_at: "", claimed_at: null, finished_at: null, last_error: null, dedupe_key: null, result: null, created_at: "" } satisfies DbJob;
const bytes = new TextEncoder().encode("source bytes").buffer;
const version = { id: "v1", storage_path: "source", file_type: "docx", text_revision: "r1" };
beforeEach(() => { vi.resetAllMocks(); mocks.storageEnabled = true; mocks.download.mockResolvedValue(bytes); mocks.docx.mockResolvedValue("Complete clause\n\nAnother clause"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("version text extraction", () => {
  it("returns a busy claim to Postgres without download, terminal failure, or spending its last attempt", async () => {
    let release!: () => void;
    const held = withBackgroundExtraction({}, () => new Promise<void>((resolve) => { release = resolve; }));
    const fake = scriptedDb([{ table: "db_jobs", op: "update" }]);
    vi.useFakeTimers();
    const claimed = { ...job, status: "running" as const, attempts: 3, claimed_at: "2026-10-27T00:00:00Z" };
    try {
      const processing = processClaimedJob(fake.db, { "document.extract_text": handleDocumentExtractText }, claimed);
      await vi.advanceTimersByTimeAsync(60_000);
      await processing;
      expect(mocks.download).not.toHaveBeenCalled();
      expect(fake.calls[0].payload).toMatchObject({ status: "pending", attempts: 2 });
      expect(fake.calls[0].filters).toEqual(expect.arrayContaining([
        ["eq", "id", "job"], ["eq", "status", "running"], ["eq", "attempts", 3], ["eq", "claimed_at", claimed.claimed_at],
      ]));
      fake.done();
    } finally { release(); await held; }
  });
  it.each([["docx", 150 * 1024 * 1024], ["doc", 1024]])("defers a %s of %i bytes while the claim is busy, without downloading it", async (file_type, size_bytes) => {
    const release = tryClaimLargeFile()!;
    const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type, size_bytes } }]);
    try {
      await expect(handleDocumentExtractText(fake.db, job)).rejects.toBeInstanceOf(DbJobDeferredError);
      expect(mocks.download).not.toHaveBeenCalled();
    } finally { release(); }
  });
  it("waits for busy inline work and publishes it without a later sweep", async () => {
    vi.stubEnv("DB_JOBS_ENABLED", "false");
    let release!: () => void;
    const held = withBackgroundExtraction({}, () => new Promise<void>((resolve) => { release = resolve; }));
    const fake = scriptedDb([
      { table: "db_jobs", data: [job] },
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { rpc: "publish_document_text", data: true },
      { table: "db_jobs", op: "update" },
    ]);
    const processing = processDocumentTextInline(fake.db);
    try {
      await Promise.resolve();
      expect(mocks.download).not.toHaveBeenCalled();
    } finally { release(); await held; }
    await processing;
    expect(mocks.download).toHaveBeenCalledOnce();
    expect(fake.calls[4].payload).toMatchObject({ status: "done" });
    fake.done();
  });
  it("publishes complete text against the revision and source hash, removing only unsupported NUL", async () => {
    mocks.docx.mockResolvedValue("Full\0 text\n" + "x".repeat(100000));
    const fake = scriptedDb([{ table: "document_versions", data: version }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, { rpc: "publish_document_text", data: true }]);
    await handleDocumentExtractText(fake.db, job);
    expect(fake.calls[0].filters).toContainEqual(["eq", "text_revision", "r1"]);
    expect(fake.calls[2].args).toEqual({ p_version_id: "v1", p_revision: "r1", p_text: "Full text\n" + "x".repeat(100000), p_sha256: createHash("sha256").update(Buffer.from(bytes)).digest("hex"), p_textless_pages: null });
    fake.done();
  });
  // The version names a file the store does not hold (the S3 adapter answers
  // null for NoSuchKey only). It used to be a plain Error, so each version was
  // downloaded three times and reported three times.
  it("fails a version whose source file is not in storage once, as a warning with its own kind and code", async () => {
    mocks.download.mockResolvedValue(null);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = scriptedDb([
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { table: "document_version_texts", op: "update", data: [{ version_id: "v1" }] },
      { table: "db_jobs", op: "update" },
      { table: "document_version_texts", op: "update" },
    ]);
    await processClaimedJob(
      fake.db,
      { "document.extract_text": handleDocumentExtractText },
      { ...job, status: "running", attempts: 1 },
      { "document.extract_text": markDocumentTextFailed },
    );
    expect(mocks.download).toHaveBeenCalledOnce();
    expect(mocks.docx).not.toHaveBeenCalled();
    expect(fake.calls[2].payload).toMatchObject({ status: "failed", error_code: "source_unavailable" });
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", last_error: "document_text_source_unavailable" });
    // The failure hook's generic code must not replace the specific one.
    expect(fake.calls[4].payload).toMatchObject({ error_code: "extraction_failed" });
    expect(fake.calls[4].filters).toContainEqual(["in", "status", ["pending", "processing"]]);
    fake.done();
    expect(reports.reportError).toHaveBeenCalledOnce();
    const [reported, context] = reports.reportError.mock.calls[0]!;
    expect(diagnosticErrorTags(reported)).toMatchObject({ error_kind: "extraction.source_unavailable" });
    expect(context).toMatchObject({ level: "warning", tags: { job_kind: "document.extract_text", attempt: 1, terminal: true } });
  });
  it("finishes a superseded version whose source was removed after the claim as a no-op, without a report", async () => {
    mocks.download.mockResolvedValue(null);
    const fake = scriptedDb([
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      // The revision moved on: the guarded failure update matches no row.
      { table: "document_version_texts", op: "update", data: [] },
      { table: "db_jobs", op: "update" },
    ]);
    await processClaimedJob(fake.db, { "document.extract_text": handleDocumentExtractText }, { ...job, status: "running", attempts: 1 }, { "document.extract_text": markDocumentTextFailed });
    fake.done();
    expect(fake.calls[3].payload).toMatchObject({ status: "done" });
    expect(reports.reportError).not.toHaveBeenCalled();
  });
  it("keeps a null download retryable when this worker has no storage configured", async () => {
    mocks.download.mockResolvedValue(null);
    mocks.storageEnabled = false;
    const fake = scriptedDb([
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
    ]);
    const error = await handleDocumentExtractText(fake.db, job).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NonRetryableJobError);
    expect((error as Error).message).toBe("document_text_storage_unconfigured");
    fake.done();
  });
  it("keeps a download that threw retryable: the file is not known to be gone", async () => {
    mocks.download.mockRejectedValue(Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT" }));
    const fake = scriptedDb([
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
    ]);
    const error = await handleDocumentExtractText(fake.db, job).catch((err: unknown) => err);
    expect((error as Error).message).toBe("connect timeout");
    expect(error).not.toBeInstanceOf(NonRetryableJobError);
    fake.done();
  });
  it("does not download superseded or deleted work", async () => {
    const fake = scriptedDb([{ table: "document_versions", data: null }]);
    await handleDocumentExtractText(fake.db, job); expect(mocks.download).not.toHaveBeenCalled(); fake.done();
  });
  it("skips an already-published revision", async () => {
    const fake = scriptedDb([{ table: "document_versions", data: version }, { table: "document_version_texts", op: "update", data: null }]);
    await handleDocumentExtractText(fake.db, job); expect(mocks.download).not.toHaveBeenCalled(); fake.done();
  });
  it("rejects source bytes that disagree with the persisted hash", async () => {
    const fake = scriptedDb([{ table: "document_versions", data: { ...version, content_sha256: "different" } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }]);
    await expect(handleDocumentExtractText(fake.db, job)).rejects.toThrow("source_changed"); expect(mocks.docx).not.toHaveBeenCalled(); fake.done();
  });
  it("preserves successful empty extraction and OCR coverage", async () => {
    mocks.pdf.mockResolvedValue({ text: "", textlessPageCount: 4 });
    const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type: "pdf" } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, ...readingSteps(null), { rpc: "publish_document_text", data: true }, ...readingSteps(null)]);
    await handleDocumentExtractText(fake.db, job);
    expect(fake.calls[3].args).toMatchObject({ p_text: "", p_textless_pages: 4 }); fake.done();
  });
  it("merges a saved scan reading of this exact revision into a PDF's text", async () => {
    mocks.pdf.mockResolvedValue({ text: "read", textlessPageCount: 0 });
    const reading = { version_id: "v1", source_revision: "r1", status: "ready", pages: [{ page: 2, text: "Texto leído" }], failed_pages: [3], credits: 1, page_count: 4, error_code: null };
    const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type: "pdf" } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, ...readingSteps(reading), { rpc: "publish_document_text", data: true }, ...readingSteps(reading)]);
    await handleDocumentExtractText(fake.db, job);
    expect(mocks.pdf).toHaveBeenCalledWith(expect.anything(), { pages: [{ page: 2, text: "Texto leído" }], failedPages: [3] });
    expect(fake.calls[4].args).toMatchObject({ p_text: "read", p_textless_pages: 0 }); fake.done();
  });
  it("publishes again when the scan reading was saved while it extracted, so the last write includes it", async () => {
    mocks.pdf.mockResolvedValueOnce({ text: "", textlessPageCount: 2 }).mockResolvedValueOnce({ text: "read", textlessPageCount: 0 });
    const reading = { version_id: "v1", source_revision: "r1", status: "ready", pages: [{ page: 1, text: "Texto leído" }], failed_pages: [], credits: 1, page_count: 2, error_code: null };
    const fake = scriptedDb([
      { table: "document_versions", data: { ...version, file_type: "pdf" } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      ...readingSteps(null), { rpc: "publish_document_text", data: true },
      ...readingSteps(reading), { rpc: "publish_document_text", data: true }, ...readingSteps(reading),
    ]);
    await handleDocumentExtractText(fake.db, job);
    expect(mocks.pdf).toHaveBeenLastCalledWith(expect.anything(), { pages: [{ page: 1, text: "Texto leído" }], failedPages: [] });
    expect(fake.calls[6].args).toMatchObject({ p_text: "read", p_textless_pages: 0 }); fake.done();
  });
  it("keeps a previous reading in force while a new one is running or failed", async () => {
    mocks.pdf.mockResolvedValue({ text: "read", textlessPageCount: 0 });
    for (const status of ["processing", "failed"]) {
      const kept = { version_id: "v1", source_revision: "r1", status, pages: [{ page: 1, text: "viejo" }], failed_pages: [], credits: 1, page_count: 2, error_code: null };
      const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type: "pdf" } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, ...readingSteps(kept), { rpc: "publish_document_text", data: true }, ...readingSteps(kept)]);
      await handleDocumentExtractText(fake.db, job);
      expect(mocks.pdf).toHaveBeenLastCalledWith(expect.anything(), { pages: [{ page: 1, text: "viejo" }], failedPages: [] }); fake.done();
    }
  });
  it("ignores a reading made for other bytes or still running", async () => {
    mocks.pdf.mockResolvedValue({ text: "", textlessPageCount: 2 });
    for (const row of [{ status: "ready", source_revision: "old", pages: [{ page: 1, text: "x" }] }, { status: "processing", source_revision: "r1", pages: null }]) {
      const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type: "pdf" } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, ...readingSteps(row), { rpc: "publish_document_text", data: true }, ...readingSteps(row)]);
      await handleDocumentExtractText(fake.db, job);
      expect(mocks.pdf).toHaveBeenLastCalledWith(expect.anything(), undefined); fake.done();
    }
  });
  it("leaves a newer revision unchanged on terminal failure", async () => {
    const fake = scriptedDb([{ table: "document_version_texts", op: "update" }]);
    await markDocumentTextFailed(fake.db, job);
    expect(fake.calls[0].filters).toContainEqual(["eq", "source_revision", "r1"]);
    expect(fake.calls[0].payload).toMatchObject({ status: "failed", error_code: "extraction_failed" }); fake.done();
  });
  it("fails a file over the download backstop terminally without downloading it", async () => {
    const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type: "xlsx", size_bytes: 201 * 1024 * 1024 } }, { table: "document_version_texts", op: "update" }]);
    await handleDocumentExtractText(fake.db, job);
    expect(mocks.download).not.toHaveBeenCalled(); expect(mocks.sheet).not.toHaveBeenCalled();
    expect(fake.calls[1].payload).toMatchObject({ status: "failed", error_code: "too_large" }); fake.done();
  });
  it("fails a file that hits an extraction limit terminally instead of retrying", async () => {
    mocks.sheet.mockImplementation(() => { throw new ExtractionLimitError("took longer than 180s"); });
    const fake = scriptedDb([{ table: "document_versions", data: { ...version, file_type: "xlsx", size_bytes: 65 * 1024 * 1024 } }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, { table: "document_version_texts", op: "update" }]);
    await handleDocumentExtractText(fake.db, job);
    expect(fake.calls[2].payload).toMatchObject({ status: "failed", error_code: "too_large" }); fake.done();
  });
  it("propagates extraction failure for queue retries", async () => {
    mocks.docx.mockRejectedValue(new Error("invalid document"));
    const fake = scriptedDb([{ table: "document_versions", data: version }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }]);
    await expect(handleDocumentExtractText(fake.db, job)).rejects.toThrow("invalid document"); fake.done();
    // The runner reports the throw; the job named its operation for that event.
    expect(reports.setOperation).toHaveBeenCalledWith("documents.extract");
    expect(reports.reportError).not.toHaveBeenCalled();
  });
  // The other half of that pair: a converter that could not start says
  // nothing about the bytes. The next attempt may find it, so the job keeps
  // its retries instead of failing a valid document on its first attempt.
  it("retries a document whose converter failed to start", async () => {
    const { AppError } = await import("../../../lib/appError.js");
    const spawnFailure = Object.assign(new Error("spawn soffice ENOENT"), { code: "ENOENT", syscall: "spawn soffice" });
    mocks.convert.mockRejectedValue(new AppError("conversion.unavailable", "LibreOffice could not be started", { cause: spawnFailure }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fake = scriptedDb([
      { table: "document_versions", data: { ...version, file_type: "doc" } },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { table: "db_jobs", op: "update" },
    ]);
    await processClaimedJob(
      fake.db,
      { "document.extract_text": handleDocumentExtractText },
      { ...job, status: "running", attempts: 1 },
      { "document.extract_text": markDocumentTextFailed },
    );
    expect(fake.calls[2].payload).toMatchObject({ status: "pending" });
    expect(fake.calls[2].payload).not.toMatchObject({ status: "failed" });
    fake.done();
    expect(diagnosticErrorTags(reports.reportError.mock.calls[0]![0])).toMatchObject({ error_kind: "conversion.unavailable", failure_code: "ENOENT" });
  });
  // The source hash already matched, so a parser rejection repeats on every
  // attempt: max_attempts=3 used to parse the same corrupt file three times.
  it("fails an unreadable document once instead of spending its retries", async () => {
    // JSZip's own rejection of a .docx that is not a ZIP container.
    mocks.docx.mockRejectedValue(new Error("Can't find end of central directory : is this a zip file ?"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fake = scriptedDb([
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { table: "db_jobs", op: "update" },
      { table: "document_version_texts", op: "update" },
    ]);
    await processClaimedJob(
      fake.db,
      { "document.extract_text": handleDocumentExtractText },
      { ...job, status: "running", attempts: 1 },
      { "document.extract_text": markDocumentTextFailed },
    );
    expect(fake.calls[2].payload).toMatchObject({ status: "failed", last_error: "document_text_unreadable" });
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", error_code: "extraction_failed" });
    fake.done();
    // Reported once, named after the operation and the parser's own kind.
    expect(reports.setOperation).toHaveBeenCalledWith("documents.extract");
    expect(reports.reportError).toHaveBeenCalledOnce();
    expect(diagnosticErrorTags(reports.reportError.mock.calls[0]![0])).toMatchObject({ error_kind: "extraction.parse_failed" });
    // A corrupt upload is a handled outcome the user already sees, not an
    // application defect: it files a warning, not an error.
    expect(reports.reportError.mock.calls[0]![1]).toMatchObject({ level: "warning" });
  });
  it.each(["xlsx", "xlsm", "xls"])("uses the full spreadsheet reader for %s", async (type) => {
    mocks.sheet.mockReturnValue("Sheet and cell addresses");
    expect(await extractDocumentText(bytes, type)).toEqual({ text: "Sheet and cell addresses", textlessPageCount: null });
  });
  it.each(["doc", "ppt"])("converts legacy %s then uses strict PDF extraction", async (type) => {
    mocks.convert.mockResolvedValue(Buffer.from("pdf")); mocks.pdf.mockResolvedValue({ text: "Pages", textlessPageCount: 0 });
    expect(await extractDocumentText(bytes, type)).toEqual({ text: "Pages", textlessPageCount: 0 });
  });
  it("extracts slides and rejects unsupported formats", async () => {
    mocks.slides.mockResolvedValue("## Slide 1\nWords");
    expect((await extractDocumentText(bytes, "pptx")).text).toContain("Words");
    await expect(extractDocumentText(bytes, "exe")).rejects.toThrow("unsupported_format");
  });
  it("indexes a Markdown file as exactly its text, with no extractor and no page count", async () => {
    const source = "\uFEFF# Cláusula 1\r\n\r\n| a | b |\n|---|---|\n| ñ | 日本 😀 |\n";
    const raw = new TextEncoder().encode(source);
    expect(await extractDocumentText(raw.buffer as ArrayBuffer, "md")).toEqual({ text: source, textlessPageCount: null });
    expect(mocks.docx).not.toHaveBeenCalled();
    expect(mocks.mammoth).not.toHaveBeenCalled();
    expect(mocks.convert).not.toHaveBeenCalled();
  });
  it("schedules a bounded resumable backfill with explicit failure retries", async () => {
    const fake = scriptedDb([{ rpc: "backfill_document_text", data: 3 }]);
    expect(await backfillDocumentText(fake.db, { limit: 25, retryFailed: true })).toBe(3);
    expect(fake.calls[0].args).toEqual({ p_limit: 25, p_retry_failed: true }); fake.done();
  });
  it("processes saved content inline when the queue runner is disabled", async () => {
    vi.stubEnv("DB_JOBS_ENABLED", "false");
    const fake = scriptedDb([{ table: "db_jobs", data: [job] }, { table: "document_versions", data: version }, { table: "document_version_texts", op: "update", data: { version_id: "v1" } }, { rpc: "publish_document_text", data: true }, { table: "db_jobs", op: "update" }]);
    await processDocumentTextInline(fake.db, ["v1"]);
    expect(fake.calls[0].filters).toContainEqual(["in", "payload->>versionId", ["v1"]]);
    expect(fake.calls[4].payload).toMatchObject({ status: "done" }); fake.done();
  });
  // The inline path has no runner above it: a failure was logged through
  // safeError and reached the log (if at all) as a context-free console line.
  // It is now reported once, named after the job, with the extractor's error
  // as the cause, and the console line carries the same object.
  it("reports an inline extraction failure once, named after the job", async () => {
    vi.stubEnv("DB_JOBS_ENABLED", "false");
    const cause = Object.assign(new Error("PRIVATE_NAME.docx is corrupt"), { code: "ENOENT" });
    mocks.docx.mockRejectedValue(cause);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = scriptedDb([
      { table: "db_jobs", data: [job] },
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { table: "document_version_texts", op: "update" },
      { table: "db_jobs", op: "update" },
    ]);
    await processDocumentTextInline(fake.db, ["v1"]);
    expect(fake.calls[4].payload).toMatchObject({ status: "failed", last_error: "extraction_failed" }); fake.done();

    expect(reports.reportError).toHaveBeenCalledOnce();
    const [reported, context] = reports.reportError.mock.calls[0]!;
    // An errno is the environment, not the bytes: the extractor's own error
    // stays the cause, unwrapped, and the job keeps its retries.
    expect(diagnosticErrorTags(reported)).toEqual({ error_kind: "extraction.failed", failure_code: "ENOENT" });
    expect((reported as Error).cause).toBe(cause);
    expect(context).toMatchObject({ level: "error", tags: { component: "dbq", job_kind: "document.extract_text", terminal: true }, extra: { job_id: "job" } });
    expect(JSON.stringify(context)).not.toContain("PRIVATE_NAME");
    expect(log).toHaveBeenCalledWith(expect.any(String), reported);
    log.mockRestore();
  });
  // The inline path (DB_JOBS_ENABLED=false) reported a missing source as an
  // error while the job path reports it as a warning.
  it("reports a missing source inline with the job path's level and tags", async () => {
    mocks.download.mockResolvedValue(null);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const viaRunner = scriptedDb([
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { table: "document_version_texts", op: "update", data: [{ version_id: "v1" }] },
      { table: "db_jobs", op: "update" },
      { table: "document_version_texts", op: "update" },
    ]);
    await processClaimedJob(viaRunner.db, { "document.extract_text": handleDocumentExtractText }, { ...job, status: "running", attempts: 1 }, { "document.extract_text": markDocumentTextFailed });
    viaRunner.done();
    const [runnerError, runnerContext] = reports.reportError.mock.calls[0]!;
    reports.reportError.mockClear();

    vi.stubEnv("DB_JOBS_ENABLED", "false");
    const inline = scriptedDb([
      { table: "db_jobs", data: [job] },
      { table: "document_versions", data: version },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      { table: "document_version_texts", op: "update", data: [{ version_id: "v1" }] },
      { table: "document_version_texts", op: "update" },
      { table: "db_jobs", op: "update" },
    ]);
    await processDocumentTextInline(inline.db, ["v1"]);
    inline.done();
    expect(inline.calls[3].payload).toMatchObject({ status: "failed", error_code: "source_unavailable" });
    expect(reports.reportError).toHaveBeenCalledOnce();
    const [inlineError, inlineContext] = reports.reportError.mock.calls[0]!;
    expect(inlineContext.level).toBe("warning");
    expect(inlineContext.level).toBe(runnerContext.level);
    expect(diagnosticErrorTags(inlineError)).toEqual(diagnosticErrorTags(runnerError));
    const { attempt: _a, max_attempts: _m, ...runnerJobTags } = runnerContext.tags;
    expect(inlineContext.tags).toEqual(runnerJobTags);
  });
  it("keeps an extractor's own kind when the inline path reports it", async () => {
    vi.stubEnv("DB_JOBS_ENABLED", "false");
    const { AppError } = await import("../../../lib/appError.js");
    mocks.pdf.mockRejectedValue(new AppError("extraction.pdf_parse_failed", "document_text_pdf_unreadable"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = scriptedDb([
      { table: "db_jobs", data: [job] },
      { table: "document_versions", data: { ...version, file_type: "pdf" } },
      { table: "document_version_texts", op: "update", data: { version_id: "v1" } },
      ...readingSteps(null),
      { table: "document_version_texts", op: "update" },
      { table: "db_jobs", op: "update" },
    ]);
    await processDocumentTextInline(fake.db, ["v1"]);
    fake.done();
    const [reported] = reports.reportError.mock.calls[0]!;
    expect(diagnosticErrorTags(reported)).toEqual({ error_kind: "extraction.pdf_parse_failed" });
  });
});
