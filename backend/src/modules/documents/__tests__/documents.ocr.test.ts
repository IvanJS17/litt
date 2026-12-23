import { beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";
import type { DbJob } from "../../../lib/dbq/types";

// LandingAI is never called: its client is a mock. Nothing here touches a real key.
const mocks = vi.hoisted(() => ({
  access: vi.fn(), active: vi.fn(), key: vi.fn(), released: vi.fn(), enqueue: vi.fn(),
  stamp: vi.fn(), assertStamp: vi.fn(), download: vi.fn(), parse: vi.fn(), publish: vi.fn(), extract: vi.fn(), continueSummary: vi.fn(), usage: vi.fn(),
}));
// The summary a person was waiting for starts after the reading is published (its own tests: summaries.generate.test.ts).
vi.mock("../../../lib/documentSummaryQueue", () => ({ continueSummaryAfterScan: mocks.continueSummary }));
vi.mock("../documents.access", () => ({ ensureDocumentAccess: mocks.access }));
vi.mock("../../../lib/documentVersions", () => ({ loadActiveVersion: mocks.active }));
vi.mock("../../../lib/ocr/key", () => ({ resolveScanKey: mocks.key }));
vi.mock("../../../lib/ocr/usage", () => ({ recordLandingAiUsage: mocks.usage }));
vi.mock("../../../lib/trainingRelease", () => ({ assertVersionReleasable: mocks.released }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueue }));
vi.mock("../../../lib/authorizationEpoch", () => ({ readAuthorizationStamp: mocks.stamp, assertAuthorizationStamp: mocks.assertStamp }));
vi.mock("../../../lib/storage", () => ({ downloadFile: mocks.download }));
vi.mock("../documents.indexing", () => ({ extractAndPublishText: mocks.publish }));
vi.mock("../../../lib/extraction/isolated", async () => {
  class ExtractionBusyError extends Error {}
  return { ExtractionBusyError, withBackgroundExtraction: (_: unknown, work: (e: unknown) => unknown) => work(mocks.extract) };
});
vi.mock("../../../lib/ocr/landingai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/ocr/landingai")>()),
  parsePdfWithLandingAi: mocks.parse,
}));
import { OcrError } from "../../../lib/ocr/landingai";
import { estimateOcrCostUsd } from "../../../lib/ocr/pages";
import {
  awaitScanReading, getScanReadingState, getScanWords, handleDocumentOcr, markDocumentOcrFailed, queueScanReadingOnUpload, requestScanReading,
} from "../documents.ocr";

const args = { documentId: "d1", userId: "u1", userEmail: "a@example.test" };
const scanned = { id: "v1", file_type: "pdf", text_revision: "r1", textless_page_count: 3, page_count: 10, size_bytes: 1000, storage_path: "p", content_sha256: null };
const okResult = { ok: true as const, data: undefined };
const allowed = { ok: true, doc: { id: "d1", org_id: "o1" }, isCreator: true, projectRole: "owner" };
const row = (patch: Record<string, unknown> = {}) => ({ version_id: "v1", source_revision: "r1", status: "processing", pages: null, failed_pages: [], credits: null, page_count: null, error_code: null, ...patch });
// What the database function gives for a reading's state: the columns, and how many pages were read, never their text.
const asState = (r: ReturnType<typeof row>) => { const { pages, ...rest } = r as { pages: unknown[] | null } & Record<string, unknown>; return { ...rest, pages_read: Array.isArray(pages) ? pages.length : null }; };
const job = { id: "j", kind: "document.ocr", status: "running", attempts: 1, max_attempts: 2, payload: { documentId: "d1", versionId: "v1", revision: "r1", userId: "u1", userEmail: "a@example.test", authorization: { orgId: "o1", epoch: 3 } } } as unknown as DbJob;

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  mocks.access.mockResolvedValue(allowed);
  mocks.active.mockResolvedValue(scanned);
  mocks.key.mockResolvedValue("synthetic-key");
  mocks.released.mockResolvedValue(okResult);
  mocks.stamp.mockResolvedValue({ orgId: "o1", epoch: 3 });
  mocks.download.mockResolvedValue(new ArrayBuffer(8));
  mocks.publish.mockResolvedValue({ textlessPageCount: 0 });
  // Pages 2, 5 and 9 of a 10-page PDF have no text layer.
  mocks.extract.mockResolvedValue({ pages: [2, 5, 9], total: 10 });
});

describe("scan reading state", () => {
  it("offers the reading when pages lack text and a key is available, with the cost of the scanned pages only", async () => {
    const fake = scriptedDb([{ rpc: "document_ocr_state", data: null }]);
    const result = await getScanReadingState(fake.db, args);
    expect(result).toMatchObject({ ok: true, data: { applicable: true, status: "none", key_available: true, needs_reading: true, estimated_cost_usd: 0.03, auto_start: true, can_edit: true } });
    fake.done();
  });
  it("after a partial reading estimates every scanned page that is sent again, not only the unread ones", async () => {
    // 3 pages still unread, 7 already read: reading again sends 10.
    const read = Array.from({ length: 7 }, (_, i) => ({ page: i + 1, text: "x" }));
    const fake = scriptedDb([{ rpc: "document_ocr_state", data: asState(row({ status: "ready", pages: read, failed_pages: [2, 5, 9] })) }]);
    const result = await getScanReadingState(fake.db, args);
    expect(result).toMatchObject({ ok: true, data: { textless_page_count: 3, needs_reading: true, estimated_cost_usd: estimateOcrCostUsd(10) } });
    fake.done();
  });
  it("asks the database for the state without the text of the pages that were read", async () => {
    const read = Array.from({ length: 7 }, (_, i) => ({ page: i + 1, text: "x" }));
    const fake = scriptedDb([{ rpc: "document_ocr_state", data: asState(row({ status: "ready", pages: read, failed_pages: [2, 5, 9] })) }]);
    await getScanReadingState(fake.db, args);
    expect(fake.calls[0]).toMatchObject({ table: "document_ocr_state", op: "rpc", args: { p_version_id: "v1" } });
    expect(fake.calls.filter((c) => c.table === "document_version_ocr")).toEqual([]);
    fake.done();
  });
  it("reports a running reading and hides the button; a reading of other bytes counts as none", async () => {
    let fake = scriptedDb([{ rpc: "document_ocr_state", data: asState(row()) }]);
    expect(await getScanReadingState(fake.db, args)).toMatchObject({ data: { status: "processing", needs_reading: false } });
    fake = scriptedDb([{ rpc: "document_ocr_state", data: asState(row({ source_revision: "old", status: "ready", pages: [{ page: 1, text: "x" }] })) }]);
    expect(await getScanReadingState(fake.db, args)).toMatchObject({ data: { status: "none" } });
  });
  it("shows a failure code and says no key when none is saved", async () => {
    mocks.key.mockResolvedValue(null);
    const fake = scriptedDb([{ rpc: "document_ocr_state", data: asState(row({ status: "failed", error_code: "ocr_no_credits" })) }]);
    expect(await getScanReadingState(fake.db, args)).toMatchObject({ data: { status: "failed", error_code: "ocr_no_credits", key_available: false } });
  });
  it("is not applicable to a Word file and never looks for a key", async () => {
    mocks.active.mockResolvedValue({ ...scanned, file_type: "docx" });
    const fake = scriptedDb([]);
    expect(await getScanReadingState(fake.db, args)).toMatchObject({ data: { applicable: false, needs_reading: false } });
    expect(mocks.key).not.toHaveBeenCalled();
  });
  it("is a 404 without access", async () => {
    mocks.access.mockResolvedValue({ ok: false, kind: "forbidden" });
    expect(await getScanReadingState(scriptedDb([]).db, args)).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("requesting a reading", () => {
  it("marks the version as being read and queues a job without the key", async () => {
    const fake = scriptedDb([
      { rpc: "document_ocr_state", data: null },
      { table: "document_version_ocr", op: "upsert" },
      { rpc: "document_ocr_state", data: asState(row()) },
    ]);
    const result = await requestScanReading(fake.db, args);
    expect(result).toMatchObject({ ok: true, data: { status: "processing" } });
    expect(fake.calls[1].payload).toMatchObject({ version_id: "v1", source_revision: "r1", status: "processing", requested_by: "u1", provider: "landingai" });
    const queued = mocks.enqueue.mock.calls[0][1];
    expect(queued).toMatchObject({ kind: "document.ocr", dedupeKey: "document.ocr:v1:r1", maxAttempts: 2 });
    expect(JSON.stringify(queued)).not.toContain("synthetic-key");
    fake.done();
  });
  it("queues a PDF over 50 MiB too, by hand and on opening: the size an upload accepts is readable", async () => {
    mocks.active.mockResolvedValue({ ...scanned, size_bytes: 90 * 1024 * 1024 });
    const steps = () => [
      { rpc: "document_ocr_state", data: null },
      { table: "document_version_ocr", op: "upsert" },
      { rpc: "document_ocr_state", data: asState(row()) },
    ];
    const manual = scriptedDb(steps());
    expect(await requestScanReading(manual.db, args)).toMatchObject({ ok: true, data: { status: "processing" } });
    const opened = scriptedDb(steps());
    expect(await requestScanReading(opened.db, { ...args, auto: true })).toMatchObject({ ok: true, data: { status: "processing" } });
    expect(mocks.enqueue).toHaveBeenCalledTimes(2);
    const state = scriptedDb([{ rpc: "document_ocr_state", data: null }]);
    expect(await getScanReadingState(state.db, args)).toMatchObject({ data: { needs_reading: true, auto_start: true } });
  });
  it("does not queue twice while one is running", async () => {
    const fake = scriptedDb([{ rpc: "document_ocr_state", data: asState(row()) }, { rpc: "document_ocr_state", data: asState(row()) }]);
    expect(await requestScanReading(fake.db, args)).toMatchObject({ ok: true });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("reading again keeps the previous reading until the new one finishes", async () => {
    const previous = row({ status: "ready", pages: [{ page: 2, text: "viejo" }], credits: 1, page_count: 10, failed_pages: [5] });
    const fake = scriptedDb([
      { rpc: "document_ocr_state", data: asState(previous) },
      { table: "document_version_ocr", op: "update" },
      { rpc: "document_ocr_state", data: asState(row({ ...previous, status: "processing" })) },
    ]);
    expect(await requestScanReading(fake.db, args)).toMatchObject({ ok: true, data: { status: "processing" } });
    expect(fake.calls[1].payload).toMatchObject({ status: "processing", error_code: null });
    expect(fake.calls[1].payload).not.toHaveProperty("pages");
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    fake.done();
  });
  it("does not leave the version processing when the job cannot be queued", async () => {
    mocks.enqueue.mockRejectedValue(new Error("queue down"));
    const fake = scriptedDb([
      { rpc: "document_ocr_state", data: null },
      { table: "document_version_ocr", op: "upsert" },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
    ]);
    expect(await requestScanReading(fake.db, args)).toMatchObject({ ok: false });
    expect(fake.calls[2].payload).toMatchObject({ status: "failed", error_code: "ocr_unavailable" });
    expect(fake.calls[2].filters).toContainEqual(["eq", "status", "processing"]);
    fake.done();
  });
  it.each([
    ["needs edit rights", () => mocks.access.mockResolvedValue({ ...allowed, projectRole: "viewer" }), "forbidden", undefined],
    ["is refused for a version held for training", () => mocks.released.mockResolvedValue({ ok: false, kind: "conflict", detail: "held", code: "training_approval_required" }), "conflict", "training_approval_required"],
    ["needs a scanned PDF", () => mocks.active.mockResolvedValue({ ...scanned, textless_page_count: 0 }), "validation", "ocr_not_supported"],
    ["needs a key", () => mocks.key.mockResolvedValue(null), "conflict", "ocr_key_missing"],
  ])("%s", async (_name, arrange, kind, code) => {
    arrange();
    const result = await requestScanReading(scriptedDb([]).db, args);
    expect(result).toMatchObject({ ok: false, kind, ...(code ? { code } : {}) });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe("reading on upload", () => {
  const upload = { documentId: "d1", versionId: "v1", userId: "u1", userEmail: undefined };
  const steps = () => [
    { table: "documents", data: { id: "d1", org_id: null } },
    { rpc: "document_ocr_state", data: null },
    { table: "document_version_ocr", op: "upsert" },
  ];
  it("starts by itself whatever the number of pages when a key is available (a 60-page scan too)", async () => {
    mocks.active.mockResolvedValue({ ...scanned, page_count: 60, textless_page_count: 60 });
    const fake = scriptedDb(steps());
    await queueScanReadingOnUpload(fake.db, upload);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    fake.done();
  });
  it("starts for a PDF over 50 MiB as for any other", async () => {
    mocks.active.mockResolvedValue({ ...scanned, size_bytes: 90 * 1024 * 1024 });
    await queueScanReadingOnUpload(scriptedDb(steps()).db, upload);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["with text", () => mocks.active.mockResolvedValue({ ...scanned, textless_page_count: 0 })],
    ["without a key", () => mocks.key.mockResolvedValue(null)],
    ["held for training", () => mocks.released.mockResolvedValue({ ok: false, kind: "conflict", detail: "x" })],
  ])("does nothing %s", async (_name, arrange) => {
    arrange();
    const fake = scriptedDb([{ table: "documents", data: { id: "d1", org_id: null } }]);
    await queueScanReadingOnUpload(fake.db, upload);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("never fails the upload", async () => {
    mocks.active.mockRejectedValue(new Error("db down"));
    await expect(queueScanReadingOnUpload(scriptedDb([]).db, upload)).resolves.toBeUndefined();
  });
});

describe("opening an unread scan", () => {
  it("starts the reading once: opening it again while it runs, or reading it by the assistant, does not queue (or bill) a second one", async () => {
    // First open: no reading yet -> queued. Second open: the reading is running -> only the state comes back.
    const first = scriptedDb([
      { rpc: "document_ocr_state", data: null },
      { table: "document_version_ocr", op: "upsert" },
      { rpc: "document_ocr_state", data: asState(row()) },
    ]);
    expect(await requestScanReading(first.db, { ...args, auto: true })).toMatchObject({ ok: true, data: { status: "processing" } });
    const second = scriptedDb([{ rpc: "document_ocr_state", data: asState(row()) }, { rpc: "document_ocr_state", data: asState(row()) }]);
    expect(await requestScanReading(second.db, { ...args, auto: true })).toMatchObject({ ok: true, data: { status: "processing" } });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    // A reading that failed is not started again by opening the document: that is "Volver a intentar".
    const failed = scriptedDb([{ rpc: "document_ocr_state", data: asState(row({ status: "failed", error_code: "ocr_no_credits" })) }, { rpc: "document_ocr_state", data: asState(row({ status: "failed", error_code: "ocr_no_credits" })) }]);
    await requestScanReading(failed.db, { ...args, auto: true });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });
  it("reads once more a reading made before word boxes were kept, and without a key starts nothing and fails nothing", async () => {
    const old = asState(row({ status: "ready", pages: [{ page: 2, text: "viejo" }], failed_pages: [] }));
    const fake = scriptedDb([{ rpc: "document_ocr_state", data: old }, { table: "document_version_ocr", op: "update" }, { rpc: "document_ocr_state", data: asState(row()) }]);
    await requestScanReading(fake.db, { ...args, auto: true });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    mocks.key.mockResolvedValue(null);
    const none = scriptedDb([{ rpc: "document_ocr_state", data: null }, { rpc: "document_ocr_state", data: null }]);
    expect(await requestScanReading(none.db, { ...args, auto: true })).toMatchObject({ ok: true, data: { status: "none", key_available: false } });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });
});

describe("the assistant reading a scan", () => {
  const version = { ...scanned, page_count: 3 };
  const arg = { documentId: "d1", versionId: "v1", userId: "u1", userEmail: undefined };
  it("waits while the reading is processing and answers ready once its text is published", async () => {
    mocks.active.mockResolvedValue(version);
    const done = { ...asState(row({ status: "ready", pages: [{ page: 1, text: "x" }], updated_at: "2026-12-17T10:00:00Z" })), text_updated_at: "2026-12-17T10:00:05Z" };
    const fake = scriptedDb([
      { rpc: "document_ocr_state", data: asState(row()) },
      { rpc: "document_ocr_state", data: asState(row()) },
      { rpc: "document_ocr_state", data: done },
    ]);
    const sleep = vi.fn().mockResolvedValue(undefined);
    await expect(awaitScanReading(fake.db, arg, { sleep, pollMs: 1 })).resolves.toBe("ready");
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    fake.done();
  });
  it("gives up after the wait and says it is still being read", async () => {
    mocks.active.mockResolvedValue(version);
    const fake = scriptedDb(Array.from({ length: 4 }, () => ({ rpc: "document_ocr_state", data: asState(row()) })));
    await expect(awaitScanReading(fake.db, arg, { waitMs: 0, sleep: async () => undefined })).resolves.toBe("waiting");
    // An older version nobody has read (a search hit) is not started: opening reads the current one, not that one.
    mocks.active.mockImplementation(async (_doc: string, _db: unknown, versionId?: string) => ({ ...version, id: versionId ?? "v1" }));
    const older = scriptedDb([{ rpc: "document_ocr_state", data: null }]);
    await expect(awaitScanReading(older.db, { ...arg, versionId: "v0" }, { sleep: async () => undefined })).resolves.toBe("not_applicable");
    expect(mocks.enqueue).not.toHaveBeenCalled();
    older.done();
  });
});

describe("the word boxes", () => {
  const head = () => [
    { table: "document_versions", data: { id: "v1", document_id: "d1", storage_path: "p", file_type: "pdf", content_sha256: null, text_revision: "r1" } },
    { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } },
  ];
  it("are stored bounded and served to the viewer", async () => {
    const words = (n: number) => Array.from({ length: n }, (_, i): [number, number, number, number, string] => [0.1, 0.1, 0.2, 0.2, `w${i}`]);
    mocks.parse.mockResolvedValue({ pages: [{ page: 2, text: "dos" }], words: [{ page: 2, words: words(3_500) }], pageCount: 10, failedPages: [], credits: 1, model: "dpt-3-pro-20261111" });
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }, { table: "document_versions", op: "update" }]);
    await handleDocumentOcr(fake.db, job);
    const stored = (fake.calls[3].payload as { words: Array<{ page: number; words: unknown[] }> }).words;
    expect(stored).toHaveLength(1);
    expect(stored[0].words).toHaveLength(3_000);
    // The viewer gets exactly what was stored, for the version it shows.
    mocks.active.mockResolvedValue(scanned);
    const serve = scriptedDb([{ rpc: "document_ocr_words", data: stored }]);
    expect(await getScanWords(serve.db, { ...args, versionId: "v1" })).toEqual({ ok: true, data: { version_id: "v1", pages: stored } });
    serve.done();
  });
});

describe("the job", () => {
  const versionRow = { id: "v1", document_id: "d1", storage_path: "p", file_type: "pdf", content_sha256: null, text_revision: "r1", size_bytes: 1000 };
  const read = { pages: [{ page: 1, text: "# Hola" }], pageCount: 3, failedPages: [2], credits: 1.5, model: "dpt-3-pro-20260710" };
  const head = () => [
    { table: "document_versions", data: versionRow },
    { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } },
  ];
  it("checks access for the address the account has when the job runs, not the one copied into it", async () => {
    mocks.access.mockResolvedValue({ ok: false });
    const fake = scriptedDb([...head()], "now@example.test");
    await expect(handleDocumentOcr(fake.db, job)).rejects.toThrow("ocr_forbidden");
    expect(mocks.access).toHaveBeenCalledWith("d1", "u1", "now@example.test", fake.db);
  });
  it("reads, saves the reading with its provenance, then merges it into the text and clears the warning", async () => {
    mocks.parse.mockResolvedValue(read);
    mocks.publish.mockResolvedValue({ textlessPageCount: 1 });
    const fake = scriptedDb([
      ...head(),
      { rpc: "document_ocr_state", data: asState(row()) },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
      { table: "document_versions", op: "update" },
    ]);
    await handleDocumentOcr(fake.db, job);
    expect(mocks.assertStamp).toHaveBeenCalledWith(fake.db, "o1", { orgId: "o1", epoch: 3 });
    expect(mocks.extract).toHaveBeenCalledWith("pdfTextlessPages", expect.anything(), { fileType: "pdf" });
    // Only the scanned pages are sent.
    expect(mocks.parse).toHaveBeenCalledWith("synthetic-key", expect.anything(), expect.objectContaining({ pages: [2, 5, 9] }));
    expect(fake.calls[3].payload).toMatchObject({ status: "ready", pages: [{ page: 1, text: "# Hola" }], credits: 1.5, page_count: 3, failed_pages: [2], model: "dpt-3-pro-20260710" });
    expect(fake.calls[4].payload).toEqual({ textless_page_count: 1 });
    expect(mocks.continueSummary).toHaveBeenCalledWith(fake.db, "v1");
    // The credits are filed with the use of AI keys (docs/ai-key-usage.md).
    expect(mocks.usage).toHaveBeenCalledExactlyOnceWith(fake.db, { userId: "u1", orgId: "o1", surface: "scan_reading", model: "dpt-3-pro-20260710", credits: 1.5 });
    fake.done();
  });
  it("stores the pages that fit whole and lists a page over the page bound as not read", async () => {
    vi.stubEnv("OCR_PAGE_MAX_BYTES", "1000");
    mocks.parse.mockResolvedValue({ ...read, pages: [{ page: 2, text: "dos" }, { page: 5, text: "x".repeat(1001) }, { page: 9, text: "ñ".repeat(500) }], failedPages: [] });
    const fake = scriptedDb([
      ...head(),
      { rpc: "document_ocr_state", data: asState(row()) },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
      { table: "document_versions", op: "update" },
    ]);
    await handleDocumentOcr(fake.db, job);
    expect(fake.calls[3].payload).toMatchObject({ status: "ready", pages: [{ page: 2, text: "dos" }, { page: 9, text: "ñ".repeat(500) }], failed_pages: [5] });
    fake.done();
  });
  it("stores the pages that fit the reading bound, in page order, and lists the rest", async () => {
    vi.stubEnv("OCR_READING_MAX_BYTES", "100000");
    mocks.parse.mockResolvedValue({ ...read, pages: [{ page: 2, text: "a".repeat(60000) }, { page: 5, text: "b".repeat(60000) }, { page: 9, text: "c" }], failedPages: [3] });
    const fake = scriptedDb([
      ...head(),
      { rpc: "document_ocr_state", data: asState(row()) },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
      { table: "document_versions", op: "update" },
    ]);
    await handleDocumentOcr(fake.db, job);
    expect(fake.calls[3].payload).toMatchObject({ status: "ready", pages: [{ page: 2, text: "a".repeat(60000) }], failed_pages: [3, 5, 9] });
    fake.done();
  });
  it("ends a reading with more pages than the bound as too large: no pages and no failed pages are written", async () => {
    vi.stubEnv("OCR_READING_MAX_PAGES", "3");
    mocks.parse.mockResolvedValue({ ...read, pages: [1, 2, 3, 4].map((page) => ({ page, text: "" })), failedPages: [] });
    const fake = scriptedDb([
      ...head(),
      { rpc: "document_ocr_state", data: asState(row()) },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
    ]);
    await handleDocumentOcr(fake.db, job);
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", error_code: "ocr_too_large" });
    expect(fake.calls[3].payload).not.toHaveProperty("pages");
    expect(fake.calls[3].payload).not.toHaveProperty("failed_pages");
    expect(mocks.publish).not.toHaveBeenCalled();
    fake.done();
  });
  it("sends a PDF scanned throughout whole, without a page selection", async () => {
    mocks.extract.mockResolvedValue({ pages: [1, 2, 3], total: 3 });
    mocks.parse.mockResolvedValue(read);
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }, { table: "document_versions", op: "update" }]);
    await handleDocumentOcr(fake.db, job);
    expect(mocks.parse).toHaveBeenCalledWith("synthetic-key", expect.anything(), { onProgress: expect.any(Function) });
  });
  it("never has two large readings holding their bytes at once: the second is deferred until the first has ended, without using an attempt", async () => {
    const big = { ...versionRow, size_bytes: 90 * 1024 * 1024 };
    const script = () => scriptedDb([
      { table: "document_versions", data: big },
      { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } },
      { rpc: "document_ocr_state", data: asState(row()) },
    ]);
    let fail: (e: unknown) => void = () => undefined;
    mocks.parse.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    const first = handleDocumentOcr(script().db, job);
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
    // A second large reading while the first holds its bytes: deferred, nothing downloaded or sent.
    mocks.download.mockClear();
    await expect(handleDocumentOcr(script().db, job)).rejects.toMatchObject({ code: "ocr_large_reading_busy", runAt: expect.any(String) });
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.parse).toHaveBeenCalledTimes(1);
    // Still deferred while the first only polls: its bytes are still held.
    await expect(handleDocumentOcr(script().db, job)).rejects.toMatchObject({ code: "ocr_large_reading_busy" });
    // The first has ended: the next large one may start.
    fail(new OcrError("ocr_key_invalid"));
    await first.catch(() => undefined);
    mocks.parse.mockRejectedValueOnce(new OcrError("ocr_key_invalid"));
    const secondDb = scriptedDb([
      { table: "document_versions", data: big },
      { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } },
      { rpc: "document_ocr_state", data: asState(row()) },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
    ]);
    await expect(handleDocumentOcr(secondDb.db, job)).resolves.toBeUndefined();
    expect(mocks.parse).toHaveBeenCalledTimes(2);
  });
  it("a small reading is never held back by a large one", async () => {
    const big = { ...versionRow, size_bytes: 90 * 1024 * 1024 };
    let finish: (r: unknown) => void = () => undefined;
    mocks.parse.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = handleDocumentOcr(scriptedDb([
      { table: "document_versions", data: big },
      { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } },
      { rpc: "document_ocr_state", data: asState(row()) },
      { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] },
      { table: "document_versions", op: "update" },
    ]).db, job);
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
    mocks.parse.mockRejectedValueOnce(new OcrError("ocr_key_invalid"));
    await expect(handleDocumentOcr(scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }]).db, job)).resolves.toBeUndefined();
    expect(mocks.parse).toHaveBeenCalledTimes(2);
    finish({ ...read });
    await expect(first).resolves.toBeUndefined();
  });
  it("a version with no known size counts as large: it takes the claim too", async () => {
    let finish: (r: unknown) => void = () => undefined;
    mocks.parse.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const unknown = { ...versionRow, size_bytes: null };
    const script = () => scriptedDb([{ table: "document_versions", data: unknown }, { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } }, { rpc: "document_ocr_state", data: asState(row()) }]);
    const first = handleDocumentOcr(script().db, job);
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
    await expect(handleDocumentOcr(script().db, job)).rejects.toMatchObject({ code: "ocr_large_reading_busy" });
    finish(Object.assign(new Error("stop"), {}));
    await first.catch(() => undefined);
  });
  it("keeps the claim until the text merge is done: a second large reading is deferred meanwhile", async () => {
    const big = { ...versionRow, size_bytes: 90 * 1024 * 1024 };
    let endMerge: () => void = () => undefined;
    mocks.parse.mockResolvedValueOnce(read);
    mocks.publish.mockImplementationOnce(() => new Promise((resolve) => { endMerge = () => resolve({ textlessPageCount: 0 }); }));
    const script = (status = "processing") => scriptedDb([{ table: "document_versions", data: big }, { table: "documents", data: { id: "d1", org_id: "o1", archived_at: null } }, { rpc: "document_ocr_state", data: asState(row({ status })) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }, { table: "document_versions", op: "update" }]);
    const first = handleDocumentOcr(script().db, job);
    await vi.waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
    // The retry path (reading already saved) downloads for the merge as well: it is deferred too.
    await expect(handleDocumentOcr(script("ready").db, job)).rejects.toMatchObject({ code: "ocr_large_reading_busy" });
    endMerge();
    await first;
  });
  it.each(["failed", "ready"] as const)("a %s reading is never read again by a late or duplicate job: nothing is downloaded, scanned or sent", async (status) => {
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row({ status, pages: status === "ready" ? [{ page: 1, text: "x" }] : null })) }, ...(status === "ready" ? [{ table: "document_versions", op: "update" }] : [])]);
    await expect(handleDocumentOcr(fake.db, job)).resolves.toBeUndefined();
    if (status === "failed") {
      expect(mocks.download).not.toHaveBeenCalled();
      expect(mocks.extract).not.toHaveBeenCalled();
    }
    expect(mocks.parse).not.toHaveBeenCalled();
  });
  it("after LandingAI took the file, a timeout ends the reading as failed instead of retrying and billing again", async () => {
    const error = new OcrError("ocr_unavailable");
    error.submitted = true;
    mocks.parse.mockRejectedValue(error);
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }]);
    await expect(handleDocumentOcr(fake.db, job)).resolves.toBeUndefined();
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", error_code: "ocr_unavailable" });
  });
  it("does not call LandingAI when no page lacks text", async () => {
    mocks.extract.mockResolvedValue({ pages: [], total: 3 });
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }]);
    await handleDocumentOcr(fake.db, job);
    expect(mocks.parse).not.toHaveBeenCalled();
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", error_code: "ocr_not_supported" });
  });
  it("on a retry after the reading was saved, only merges: it never pays twice", async () => {
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row({ status: "ready", pages: [{ page: 1, text: "x" }] })) }, { table: "document_versions", op: "update" }]);
    await handleDocumentOcr(fake.db, job);
    expect(mocks.parse).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalled();
    fake.done();
  });
  it.each(["ocr_key_invalid", "ocr_no_credits", "ocr_too_large", "ocr_not_supported"] as const)("fails %s for good without retrying", async (code) => {
    mocks.parse.mockRejectedValue(new OcrError(code));
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{ version_id: "v1" }] }]);
    await expect(handleDocumentOcr(fake.db, job)).resolves.toBeUndefined();
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", error_code: code });
    expect(mocks.publish).not.toHaveBeenCalled();
    fake.done();
  });
  it("lets the queue retry when LandingAI is unavailable", async () => {
    mocks.parse.mockRejectedValue(new OcrError("ocr_unavailable"));
    const fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }]);
    await expect(handleDocumentOcr(fake.db, job)).rejects.toThrow("ocr_unavailable");
    const done = scriptedDb([{ table: "document_version_ocr", op: "update" }]);
    await markDocumentOcrFailed(done.db, job);
    expect(done.calls[0].payload).toMatchObject({ status: "failed", error_code: "ocr_unavailable" });
  });
  it("fails without a key and when the requester lost edit rights or the epoch moved", async () => {
    mocks.key.mockResolvedValue(null);
    let fake = scriptedDb([...head(), { rpc: "document_ocr_state", data: asState(row()) }, { table: "document_version_ocr", op: "update", data: [{}] }]);
    await handleDocumentOcr(fake.db, job);
    expect(fake.calls[3].payload).toMatchObject({ status: "failed", error_code: "ocr_key_missing" });
    expect(mocks.parse).not.toHaveBeenCalled();

    mocks.access.mockResolvedValue({ ...allowed, projectRole: "viewer" });
    await expect(handleDocumentOcr(scriptedDb(head()).db, job)).rejects.toThrow("ocr_forbidden");
    mocks.assertStamp.mockRejectedValue(new Error("stale_authorization_epoch"));
    await expect(handleDocumentOcr(scriptedDb(head()).db, job)).rejects.toThrow("stale_authorization_epoch");
    expect(mocks.parse).not.toHaveBeenCalled();
  });
  it("does nothing for a version that was replaced or deleted", async () => {
    const fake = scriptedDb([{ table: "document_versions", data: null }]);
    await handleDocumentOcr(fake.db, job);
    expect(mocks.key).not.toHaveBeenCalled();
    await handleDocumentOcr(scriptedDb([]).db, { ...job, payload: {} } as DbJob);
  });
});
