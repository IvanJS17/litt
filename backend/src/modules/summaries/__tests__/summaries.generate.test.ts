import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";
import type { DbJob } from "../../../lib/dbq/types";

// No model, no storage and no queue is real here: the model, the key resolution and the queue are mocks.
const mocks = vi.hoisted(() => ({
  access: vi.fn(), readable: vi.fn(), active: vi.fn(), released: vi.fn(), enqueue: vi.fn(), complete: vi.fn(),
  savedModel: vi.fn(), validate: vi.fn(), scanState: vi.fn(), scanStart: vi.fn(), textState: vi.fn(),
  stamp: vi.fn(), assertStamp: vi.fn(), reserve: vi.fn(), download: vi.fn(), live: vi.fn(),
}));
vi.mock("../../../lib/storage", () => ({ downloadFile: mocks.download }));
vi.mock("../../../lib/firmKeyJobs", () => ({ reserveIfModelOnFirmKey: mocks.reserve }));
vi.mock("../../../lib/access", () => ({ ensureDocAccess: mocks.access, keepReadableDerived: mocks.readable }));
vi.mock("../../../lib/documentVersions", () => ({ loadActiveVersion: mocks.active }));
vi.mock("../../../lib/trainingRelease", () => ({ assertVersionReleasable: mocks.released }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueue, liveDbJobDedupeKeys: mocks.live }));
vi.mock("../../../lib/authorizationEpoch", () => ({ readAuthorizationStamp: mocks.stamp, assertAuthorizationStamp: mocks.assertStamp }));
vi.mock("../../../lib/confirmedEmail", () => ({ currentConfirmedEmail: async () => "a@example.test" }));
vi.mock("../../../lib/documentTextCache", () => ({ loadVersionTextState: mocks.textState, cachedTextForModel: (s: { text: string | null }) => s.text ?? "" }));
vi.mock("../../../lib/llm", () => ({ completeText: mocks.complete }));
vi.mock("../../documents/documents.service", () => ({ getScanReadingState: mocks.scanState, requestScanReading: mocks.scanStart }));
vi.mock("../../tabular/tabular.service", async () => ({
  savedTabularModel: mocks.savedModel,
  validateSelectedModel: mocks.validate,
  createTextQuoteCheck: (await vi.importActual<typeof import("../../tabular/tabular.citationSupport")>("../../tabular/tabular.citationSupport")).createTextQuoteCheck,
}));
import { continueSummaryAfterScan } from "../../../lib/documentSummaryQueue";
import { tryClaimLargeFile } from "../../../lib/extraction/largeFile";
import { getDocumentSummary, handleDocumentSummary, requestDocumentSummary } from "../summaries.generate";

const args = { documentId: "d1", userId: "u1", userEmail: "a@example.test" };
const version = (id: string, n: number, rev: string) => ({
  id, version_number: n, text_revision: rev, file_type: "pdf", filename: "escritura.pdf", storage_path: `p/${id}`,
  size_bytes: 1000, page_count: 3, textless_page_count: 0, content_sha256: null, training_stage: null,
});
const TEXT = "[Page 1]\nEscritura pública número 4,872 otorgada ante la notaria 214.\n[Page 2]\nEl precio pactado es de $1,800,000.00 pesos.";
const MODEL_ANSWER = JSON.stringify({
  about: [{ text: "Escritura de compraventa.", citations: [{ page: 1, quote: "Escritura pública número 4,872" }] }],
  key_data: [{ field: "amount", label: null, value: "$1,800,000.00", citation: { page: 2, quote: "El precio pactado es de $1,800,000.00 pesos" } }],
  points: [
    { section: null, title: "Precio", text: "Se pactó un precio.", citations: [{ page: 2, quote: "El precio pactado es de" }] },
    { section: null, title: "Inventado", text: "No está en el texto.", citations: [{ page: 2, quote: "la vendedora renuncia a todo" }] },
  ],
});

/** What the row keeps from the request: the model and whose key pays. */
const asked = { model: "claude-sonnet-5-5", key_source: "org" };

function world(versions = [version("v1", 1, "r1")], current = "v1") {
  const tables = {
    documents: [{ id: "d1", user_id: "u1", project_id: null, org_id: "o1", skill_id: null, current_version_id: current, archived_at: null, trashed_at: null }],
    document_versions: versions.map((v) => ({ ...v, document_id: "d1", deleted_at: null })),
    document_version_summaries: [] as Record<string, unknown>[],
  };
  mocks.active.mockImplementation(async (_doc: string, _db: unknown, id?: string | null) => versions.find((v) => v.id === (id ?? current)) ?? null);
  return { ...tableDb(tables, { unique: { document_version_summaries: [["version_id"]] } }), tables };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ ok: true, projectRole: "owner", isCreator: true });
  mocks.readable.mockImplementation(async (_db: unknown, _r: unknown, items: unknown[]) => items);
  mocks.released.mockResolvedValue({ ok: true, data: undefined });
  mocks.savedModel.mockResolvedValue("claude-sonnet-5-5");
  mocks.validate.mockImplementation(async (model: string) => ({ ok: true, model, apiKeys: { claude: "synthetic-key", keySources: { claude: "org" } } }));
  mocks.live.mockResolvedValue(new Set());
  mocks.stamp.mockResolvedValue({ orgId: "o1", epoch: 1 });
  mocks.reserve.mockResolvedValue({ ok: true });
  mocks.textState.mockResolvedValue({ revision: "r1", text: TEXT, textlessPageCount: 0 });
});

describe("who gets a summary", () => {
  it("serves nothing to a reader who can no longer open the document", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "ready", content: { about: [{ text: "SECRETO", citations: [] }], key_data: [], points: [], truncated: null }, model: "m", key_source: "user", error_kind: null, requested_by: "u1", generated_at: "2026-12-22T00:00:00Z" });
    mocks.readable.mockResolvedValue([]);
    const result = await getDocumentSummary(db, args);
    expect(result).toMatchObject({ ok: false, kind: "not_found" });
    expect(JSON.stringify(result)).not.toContain("SECRETO");
  });

  it("never lets a reader who may not edit start a summary, by opening or by asking", async () => {
    const { db, tables } = world();
    mocks.access.mockResolvedValue({ ok: true, projectRole: "viewer", isCreator: false });
    const started = await requestDocumentSummary(db, { ...args, auto: true });
    expect(started).toMatchObject({ ok: true, data: { status: "none", blocked: "no_permission", can_generate: false } });
    expect(await requestDocumentSummary(db, args)).toMatchObject({ ok: false, kind: "forbidden" });
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(tables.document_version_summaries).toEqual([]);
  });
});

describe("opening a document", () => {
  it.each([
    ["without a key", { ok: false, status: 422, body: { code: "missing_api_key" } }],
    ["with only the installation's key", { ok: true, model: "claude-sonnet-5-5", apiKeys: { claude: "synthetic-key", keySources: { claude: "env" } } }],
  ])("%s says so as a state and calls no model", async (_case, resolved) => {
    mocks.validate.mockResolvedValue(resolved);
    const { db, tables } = world();
    const result = await requestDocumentSummary(db, { ...args, auto: true });
    expect(result).toMatchObject({ ok: true, data: { status: "none", blocked: "key_required" } });
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(tables.document_version_summaries).toEqual([]);
  });

  it("starts the summary once, however many times (or windows) open it", async () => {
    const { db } = world();
    await Promise.all([requestDocumentSummary(db, { ...args, auto: true }), requestDocumentSummary(db, { ...args, auto: true })]);
    await requestDocumentSummary(db, { ...args, auto: true });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue.mock.calls[0][1]).toMatchObject({ kind: "document.summary", dedupeKey: "document.summary:v1:r1", maxAttempts: 1 });
    expect(JSON.stringify(mocks.enqueue.mock.calls[0][1])).not.toContain("apiKeys");
  });

  it("a new version starts its own summary and shows the earlier one, marked, until then", async () => {
    const { db, tables } = world([version("v1", 1, "r1"), version("v2", 2, "r2")], "v2");
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "ready", content: { about: [], key_data: [], points: [{ section: null, title: "t", text: "viejo", citations: [] }], truncated: null }, model: "m", key_source: "user", error_kind: null, requested_by: "u1", generated_at: null });
    const result = await requestDocumentSummary(db, { ...args, auto: true });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue.mock.calls[0][1]).toMatchObject({ payload: { versionId: "v2", revision: "r2" } });
    expect(result).toMatchObject({ ok: true, data: { version_id: "v2", status: "generating", summary: null, previous: { version_id: "v1", version_number: 1 } } });
  });
});

describe("an earlier version whose file was replaced in place", () => {
  it("no longer lends its summary to the new version", async () => {
    const { db, tables } = world([version("v1", 1, "r1-new"), version("v2", 2, "r2")], "v2");
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "ready", content: { about: [], key_data: [], points: [], truncated: null }, model: "m", key_source: "user", error_kind: null, requested_by: "u1", generated_at: null });
    expect(await getDocumentSummary(db, args)).toMatchObject({ ok: true, data: { previous: null } });
  });
});

describe("the job", () => {
  const job = { id: "j", kind: "document.summary", status: "running", attempts: 1, max_attempts: 1, payload: { documentId: "d1", versionId: "v1", revision: "r1", userId: "u1", authorization: { orgId: "o1", epoch: 1 } } } as unknown as DbJob;

  it("keeps only what the text proves, on the person's model, recorded as its own feature", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked });
    mocks.complete.mockResolvedValue(MODEL_ANSWER);
    await handleDocumentSummary(db, job);
    const call = mocks.complete.mock.calls[0][0];
    expect(call).toMatchObject({ model: "claude-sonnet-5-5", usage: { userId: "u1", orgId: "o1", surface: "document_summary" } });
    expect(call.user).toContain("document-text");
    const saved = tables.document_version_summaries[0];
    expect(saved).toMatchObject({ status: "ready", model: "claude-sonnet-5-5", key_source: "org" });
    expect((saved.content as { points: unknown[] }).points).toHaveLength(1);
    expect(JSON.stringify(saved.content)).not.toContain("la vendedora");
  });

  it("saves nothing when the reader lost the document during the model call (the second access check, alone)", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked });
    mocks.complete.mockResolvedValue(MODEL_ANSWER);
    // The job never opens the document through the routes: its only readable check is the one after the model answered.
    mocks.readable.mockResolvedValue([]);
    await handleDocumentSummary(db, job);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "failed", error_kind: "summary_forbidden", content: null });
  });

  it("counts against the member's monthly limit on the firm's key and calls no model once it is reached", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked });
    mocks.reserve.mockResolvedValue({ ok: false, status: 409, code: "firm_key_monthly_limit", detail: "límite" });
    await handleDocumentSummary(db, job);
    expect(mocks.reserve).toHaveBeenCalledWith(db, expect.objectContaining({ orgId: "o1", userId: "u1", kind: "document_summary", jobRef: "j", model: "claude-sonnet-5-5" }));
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "failed", error_kind: "summary_firm_limit" });
    expect(await getDocumentSummary(db, args)).toMatchObject({ ok: true, data: { status: "failed", blocked: "firm_limit", summary: null } });
  });

  it.each([
    ["large file", { size_bytes: 100 * 1024 * 1024 }],
    ["small .doc (LibreOffice reads it)", { file_type: "doc" }],
  ])("defers, without downloading it, a %s with no text yet while another large one is being read", async (_label, file) => {
    const { db, tables } = world([{ ...version("v1", 1, "r1"), ...file }]);
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked });
    mocks.textState.mockResolvedValue({ revision: "r1", text: null, textlessPageCount: 0 });
    const release = tryClaimLargeFile()!;
    try {
      await expect(handleDocumentSummary(db, job)).rejects.toMatchObject({ name: "DbJobDeferredError" });
      expect(mocks.download).not.toHaveBeenCalled();
    } finally {
      release();
    }
  });

  it("runs on the model the person had when they asked, not on one chosen while it was queued", async () => {
    const { db, tables } = world();
    await requestDocumentSummary(db, { ...args, auto: true });
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "generating", ...asked });
    mocks.savedModel.mockResolvedValue("claude-opus-5-5");
    mocks.complete.mockResolvedValue(MODEL_ANSWER);
    await handleDocumentSummary(db, job);
    expect(mocks.complete).toHaveBeenCalledWith(expect.objectContaining({ model: "claude-sonnet-5-5" }));
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "ready", ...asked });
  });

  it.each([
    ["another key than the one of the request", "user", "org", "summary_unavailable"],
    ["the installation's key", "env", "env", "summary_key_required"],
  ])("is refused, with no model call, when %s would pay", async (_case, requested, current, error_kind) => {
    const { db, tables } = world();
    mocks.validate.mockResolvedValue({ ok: true, model: asked.model, apiKeys: { claude: "synthetic-key", keySources: { claude: current } } });
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked, key_source: requested });
    await handleDocumentSummary(db, job);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "failed", error_kind });
  });

  it("says it could not start when its version cannot be read", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked });
    mocks.active.mockResolvedValue(null);
    await handleDocumentSummary(db, job);
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "failed", error_kind: "summary_unavailable" });
  });

  it("is refused, with no model call, when the person's model or key cannot run", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked });
    mocks.validate.mockResolvedValue({ ok: false, status: 409, body: { code: "model_required" } });
    await handleDocumentSummary(db, job);
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "failed", error_kind: "summary_model_required" });
  });
});

describe("a row that says it is generating", () => {
  const claimedAgo = (ms: number) => new Date(Date.now() - ms).toISOString();
  it.each([
    ["ends as a start that failed when no job is behind it", 120_000, [], { status: "failed", error_kind: "summary_unavailable" }],
    ["is left alone while its job is live", 120_000, ["document.summary:v1:r1"], { status: "generating" }],
    ["is left alone while its job is being queued", 1_000, [], { status: "generating" }],
  ])("%s", async (_label, age, live, expected) => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked, updated_at: claimedAgo(age) });
    mocks.live.mockResolvedValue(new Set(live));
    expect(await getDocumentSummary(db, args)).toMatchObject({ ok: true, data: expected });
    expect(tables.document_version_summaries[0]).toMatchObject(expected);
  });

  it("is answered as it is now when its job finished while the job was looked for", async () => {
    const { db, tables } = world();
    tables.document_version_summaries.push({ version_id: "v1", source_revision: "r1", status: "generating", content: null, requested_by: "u1", ...asked, updated_at: claimedAgo(120_000) });
    mocks.live.mockImplementation(async () => {
      Object.assign(tables.document_version_summaries[0], { status: "failed", error_kind: "summary_failed", updated_at: claimedAgo(0) });
      return new Set();
    });
    expect(await getDocumentSummary(db, args)).toMatchObject({ ok: true, data: { status: "failed" } });
    expect(tables.document_version_summaries[0]).toMatchObject({ error_kind: "summary_failed" });
  });
});

describe("a scanned document", () => {
  it("never waits for a reading that was not started: the reason is a typed block and no row waits", async () => {
    const scanned = { ...version("v1", 1, "r1"), textless_page_count: 3 };
    const { db, tables } = world([scanned]);
    // Key and right are in place, yet the reading's start left nothing running (e.g. a file the reading refuses).
    mocks.scanState.mockResolvedValue({ ok: true, data: { status: "none", applicable: true, key_available: true, can_edit: true, progress: null } });
    const result = await requestDocumentSummary(db, { ...args, auto: true });
    expect(mocks.scanStart).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, data: { status: "none", blocked: "scan_not_started" } });
    expect(tables.document_version_summaries).toEqual([]);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    ["ocr_too_large", "scan_too_large"],
    ["ocr_unavailable", "scan_failed"],
  ])("says why a reading that ended in %s failed: %s", async (error_code, blocked) => {
    const { db } = world([{ ...version("v1", 1, "r1"), textless_page_count: 3 }]);
    mocks.scanState.mockResolvedValue({ ok: true, data: { status: "failed", error_code, applicable: true, key_available: true, can_edit: true, progress: null } });
    expect(await requestDocumentSummary(db, { ...args, auto: true })).toMatchObject({ ok: true, data: { status: "none", blocked } });
  });

  it("waits for its reading and the reading's last step starts the summary, but a scan nobody opened starts nothing", async () => {
    const scanned = { ...version("v1", 1, "r1"), textless_page_count: 3 };
    const { db, tables } = world([scanned]);
    mocks.scanState.mockResolvedValue({ ok: true, data: { status: "processing", key_available: true, progress: 40 } });
    const waiting = await requestDocumentSummary(db, { ...args, auto: true });
    expect(waiting).toMatchObject({ ok: true, data: { status: "waiting_scan", scan_progress: 40 } });
    expect(mocks.enqueue).not.toHaveBeenCalled();
    await continueSummaryAfterScan(db, "v1");
    expect(tables.document_version_summaries[0]).toMatchObject({ status: "generating" });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    // Read on upload, summary never opened: no row, no job.
    tables.document_version_summaries.length = 0;
    await continueSummaryAfterScan(db, "v1");
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });
});
