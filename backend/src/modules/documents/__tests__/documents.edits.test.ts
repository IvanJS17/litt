import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";

const storage = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  deleteFileBestEffort: vi.fn(),
  versionStorageKey: (_user: string, _doc: string, slug: string) => `new/${slug}.docx`,
  assertStorageConfigured: vi.fn(),
}));
const dbq = vi.hoisted(() => ({
  enqueueStorageCleanup: vi.fn(),
  requestDocumentCleanupDelivery: vi.fn(),
}));
const docx = vi.hoisted(() => ({ resolveTrackedChange: vi.fn() }));
const access = vi.hoisted(() => ({ ensureDocAccess: vi.fn() }));
const quota = vi.hoisted(() => ({ requireStorageRoom: vi.fn() }));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: quota.requireStorageRoom,
}));

vi.mock("../../../lib/storage", () => ({
  ...storage,
  extractedTextKey: (id: string) => `extracted-text/${id}.txt`,
}));
vi.mock("../../../lib/dbq/enqueue", () => dbq);
vi.mock("../../../lib/docxEditEngine", () => ({ resolveDocxRevisions: docx.resolveTrackedChange }));
vi.mock("../../../lib/access", () => access);
vi.mock("../../../lib/permissions", () => ({ can: () => true }));
vi.mock("../../../lib/downloadTokens", () => ({
  buildDownloadUrl: () => "https://example.test/download",
}));
vi.mock("../../../lib/documentVersions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadActiveVersion: vi.fn(async () => ({
    id: "v1",
    storage_path: "docs/v1.docx",
    filename: "Clause.docx",
    version_number: 2,
    source: "assistant_edit",
  })),
}));

import {
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../../lib/storageQuota";
import { loadActiveVersion } from "../../../lib/documentVersions";
import { resolveEdit } from "../documents.edits";
import { numberedSources } from "../../../__tests__/helpers/numberedSources";

const PENDING_EDIT = {
  id: "edit-1",
  document_id: "doc-1",
  change_id: "c1",
  del_w_id: "w-del",
  ins_w_id: "w-ins",
  status: "pending",
};
const DOC = {
  id: "doc-1",
  current_version_id: "v1",
  user_id: "user-1",
  project_id: null,
  org_id: null,
  workflow_id: null,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function arrange() {
  storage.downloadFile.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
  storage.uploadFile.mockResolvedValue(undefined);
  storage.deleteFile.mockResolvedValue(undefined);
  dbq.requestDocumentCleanupDelivery.mockResolvedValue(0);
  docx.resolveTrackedChange.mockResolvedValue({
    bytes: new Uint8Array([9, 9, 9]),
    found: true,
  });
  access.ensureDocAccess.mockResolvedValue({ ok: true, projectRole: "owner" });
}

const run = (db: Parameters<typeof resolveEdit>[5]) =>
  resolveEdit("accept", "doc-1", "edit-1", "user-1", "u@example.test", db);

describe("resolving a tracked edit", () => {
  it.each([
    ["the same size", 3, 0],
    ["a smaller file", 50, 0],
    ["a larger file", 1, 2],
  ])("asks only for what the rewrite adds: %s", async (_label, oldSize, asked) => {
    arrange();
    vi.mocked(loadActiveVersion).mockResolvedValueOnce({
      id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", version_number: 2, source: "assistant_edit", size_bytes: oldSize,
    } as never);
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "v1" } },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
    ]);
    expect((await run(fake.db)).ok).toBe(true);
    expect(quota.requireStorageRoom).toHaveBeenCalledWith(fake.db, expect.objectContaining({ purpose: "document_version_create" }), asked);
  });

  it("is refused with the upload refusal when the space is full, writing nothing", async () => {
    arrange();
    quota.requireStorageRoom.mockRejectedValueOnce(new StorageQuotaExceededError());
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
    ]);
    expect(await run(fake.db)).toEqual({
      ok: false,
      status: 413,
      code: STORAGE_QUOTA_EXCEEDED_CODE,
      detail: STORAGE_QUOTA_EXCEEDED_DETAIL,
    });
    expect(quota.requireStorageRoom).toHaveBeenCalledWith(
      fake.db,
      { purpose: "document_version_create", destination: { document_id: "doc-1" }, userId: "user-1" },
      3,
    );
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.op === "update")).toBe(false);
    fake.done();
  });

  it("publishes new immutable bytes and their hash in a single conditional update", async () => {
    arrange();
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "v1" } },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      // The card learns whether the new bytes may leave (lib/trainingRelease).
      { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
    ]);
    storage.uploadFile.mockImplementation(async (key) => {
      expect(key).not.toBe("docs/v1.docx");
      expect(fake.calls.filter(call => call.table === "document_versions")).toHaveLength(0);
    });
    expect((await run(fake.db)).ok).toBe(true);
    const writes = fake.calls.filter(call => call.table === "document_versions" && call.op === "update");
    expect(writes).toHaveLength(1);
    expect(writes[0].payload).toEqual({ storage_path: storage.uploadFile.mock.calls[0][0], content_sha256: expect.stringMatching(/^[a-f0-9]{64}$/), pdf_storage_path: null, size_bytes: 3 });
    expect(writes[0].filters).toEqual([["eq", "id", "v1"], ["eq", "document_id", "doc-1"], ["is", "deleted_at", null], ["is", "training_stage", null], ["eq", "storage_path", "docs/v1.docx"]]);
    fake.done();
  });

  it("redoes the resolution on the newer bytes when a concurrent review wins the swap", async () => {
    arrange();
    vi.mocked(loadActiveVersion)
      .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", version_number: 2, source: "assistant_edit" } as never)
      .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1-other.docx", filename: "Clause.docx", version_number: 2, source: "assistant_edit" } as never);
    storage.downloadFile.mockImplementation(async (key: string) =>
      new Uint8Array(key === "docs/v1-other.docx" ? [7, 7] : [1, 2, 3]).buffer);
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      // Accepting another card on the same document swapped the path first.
      { table: "document_versions", op: "update", data: null },
      // No row matched: the version is read to tell a sealed one from a lost comparison.
      { table: "document_versions", data: { training_stage: null } },
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "v1" } },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      // The card learns whether the new bytes may leave (lib/trainingRelease).
      { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
    ]);
    expect((await run(fake.db)).ok).toBe(true);
    expect(storage.downloadFile.mock.calls.map(([key]) => key)).toEqual(["docs/v1.docx", "docs/v1-other.docx"]);
    expect([...docx.resolveTrackedChange.mock.calls[1][0]]).toEqual([7, 7]);
    const writes = fake.calls.filter(call => call.table === "document_versions" && call.op === "update");
    expect(writes[1].filters).toContainEqual(["eq", "storage_path", "docs/v1-other.docx"]);
    expect(writes[1].payload).toMatchObject({ storage_path: storage.uploadFile.mock.calls[1][0] });
    expect(storage.deleteFileBestEffort.mock.calls).toEqual([[storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict"]]);
    fake.done();
  });

  it.each(["accept", "reject"] as const)("keeps the winner's bytes and status when a competing %s removed the change", async (mode) => {
    arrange();
    vi.mocked(loadActiveVersion)
      .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx" } as never)
      .mockResolvedValueOnce({ id: "v1", storage_path: "docs/winner.docx" } as never);
    docx.resolveTrackedChange
      .mockResolvedValueOnce({ bytes: new Uint8Array([9]), found: true })
      .mockResolvedValueOnce({ bytes: new Uint8Array([1]), found: false });
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: null },
      // No row matched: the version is read to tell a sealed one from a lost comparison.
      { table: "document_versions", data: { training_stage: null } },
      // The winner's byte swap is visible before its separate status write.
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
    ]);
    expect(await resolveEdit(mode, "doc-1", "edit-1", "user-1", undefined, fake.db))
      .toMatchObject({ ok: false, status: 409 });
    expect(storage.downloadFile.mock.calls.map(([key]) => key)).toEqual(["docs/v1.docx", "docs/winner.docx"]);
    expect(storage.uploadFile).toHaveBeenCalledOnce();
    expect(storage.deleteFileBestEffort).toHaveBeenCalledWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("returns the winner's recorded decision when the retry sees it resolved", async () => {
    arrange();
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: null },
      // No row matched: the version is read to tell a sealed one from a lost comparison.
      { table: "document_versions", data: { training_stage: null } },
      { table: "document_edits", data: { ...PENDING_EDIT, status: "rejected" } },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
    ]);
    expect(await run(fake.db)).toMatchObject({ ok: true, body: { already_resolved: true, status: "rejected" } });
    expect(docx.resolveTrackedChange).toHaveBeenCalledOnce();
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("answers 409 when every attempt loses the swap", async () => {
    arrange();
    // Another writer changed storage_path while each attempt's bytes uploaded.
    const lostAttempt = [
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: null },
      // No row matched: the version is read to tell a sealed one from a lost comparison.
      { table: "document_versions", data: { training_stage: null } },
    ] as const;
    const fake = scriptedDb(Array.from({ length: 5 }, () => lostAttempt).flat());
    expect(await run(fake.db)).toEqual({ ok: false, status: 409, detail: "This document changed. Reopen the latest version and try again." });
    expect(storage.uploadFile).toHaveBeenCalledTimes(5);
    expect(storage.deleteFileBestEffort.mock.calls).toEqual(storage.uploadFile.mock.calls.map(([key]) => [key, "edit-resolution-conflict"]));
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("tells the person a body that is too large to rewrite here, and writes nothing", async () => {
    arrange();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), found: false, tooLarge: true });
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
    ]);
    expect(await run(fake.db)).toEqual({ ok: false, status: 413, detail: "The document is too large to edit here." });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.op === "update")).toBe(false);
    fake.done();
  });

  it("keeps the original bytes intact on a database failure without deleting a possibly committed upload", async () => {
    arrange();
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", error: { message: "write failed" } },
    ]);
    expect(await run(fake.db)).toMatchObject({ ok: false, error: { message: "write failed" } });
    expect(storage.uploadFile.mock.calls[0][0]).not.toBe("docs/v1.docx");
    expect(storage.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });

  it("retires the old object, PDF and text cache inline when jobs are disabled", async () => {
    arrange(); vi.stubEnv("DB_JOBS_ENABLED", "false");
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", data: { storage_path: "docs/v1.docx", pdf_storage_path: "renditions/v1.pdf", content_sha256: "old" } },
      { table: "document_versions", op: "update", data: { id: "v1" } },
      { rpc: "document_cache_writer_active", data: false },
      { rpc: "document_cleanup_referenced_keys", data: [] },
      { table: "db_jobs", data: [] },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
    ]);
    expect((await run(fake.db)).ok).toBe(true);
    expect(storage.deleteFile.mock.calls.flat()).toEqual(expect.arrayContaining(["docs/v1.docx", "renditions/v1.pdf", "extracted-text/v1.txt"]));
    fake.done();
  });

  it.each([
    ["a pasante", [{ practice: null, stage: "pasante" }], { training_author_user_id: "user-1", training_stage: "pasante" }],
    ["a lawyer", [], {}],
  ])("seals the replaced version for %s only", async (_who, stages, seal) => {
    arrange();
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: { org_id: "org-1", project_id: null } },
      { table: "training_stages", data: stages },
      { table: "document_versions", op: "update", data: { id: "v1" } },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      ...("training_stage" in seal
        ? [
            { table: "document_versions", data: { training_stage: "pasante", content_sha256: "h" } },
            { table: "training_version_approvals", data: [] },
          ]
        : [{ table: "document_versions", data: { training_stage: null, content_sha256: "h" } }]),
    ]);
    const result = await run(fake.db);
    expect(result).toMatchObject({ ok: true, body: { training_held: "training_stage" in seal } });
    const payload = fake.calls.find(call => call.table === "document_versions")?.payload as Record<string, unknown>;
    expect(payload).toMatchObject(seal);
    if (!("training_stage" in seal)) {
      expect(payload).not.toHaveProperty("training_author_user_id");
      expect(payload).not.toHaveProperty("training_stage");
    }
    fake.done();
  });
});

// A sealed version (a pasante's draft, held until approved) keeps its stored
// content: accepting or rejecting a change makes a new version on top of it,
// sealed for the same training author whoever makes the change.
describe.each([
  ["accept", "a lawyer", "trainee-t"],
  ["reject", "a lawyer", "trainee-t"],
  ["accept", "the trainee", "user-1"],
  ["reject", "the trainee", "user-1"],
] as const)("%s by %s on a sealed version", (mode, _who, author) => {
  const SEALED_ACTIVE = { id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", version_number: 2, source: "assistant_edit", training_stage: "pasante" };
  const created = { id: "v2", version_number: 3, source: "user_edit" };
  // The refused conditional update, then the seal read from the sealed base.
  const refused = [
    { table: "documents", data: null },
    { table: "document_versions", op: "update", data: null },
    { table: "document_versions", data: { training_stage: "pasante", storage_path: "docs/v1.docx" } },
    { table: "document_versions", data: [{ training_author_user_id: author, training_stage: "pasante" }] },
    { table: "documents", data: { org_id: "org-1" } },
  ];

  it("writes a new version based on it, sealed for the same author, and leaves the old row's content alone", async () => {
    arrange();
    vi.mocked(loadActiveVersion).mockResolvedValueOnce(SEALED_ACTIVE as never);
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      ...refused,
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      { table: "document_versions", data: { training_stage: "pasante", content_sha256: "h" } },
      { table: "training_version_approvals", data: [] },
    ]);
    const rpc = vi.fn(async () => ({ data: created, error: null }));
    const result = await resolveEdit(mode, "doc-1", "edit-1", "user-1", "u@example.test", { ...fake.db, rpc } as never);
    expect(result).toMatchObject({ ok: true, body: { version_id: "v2", training_held: true, remaining_pending: 0 } });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("create_document_version", {
      p_document_id: "doc-1",
      p_version: expect.objectContaining({
        storage_path: storage.uploadFile.mock.calls[0][0],
        source: created.source,
        base_version_id: "v1",
        training_author_user_id: author,
        training_stage: "pasante",
        content_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
      p_activate: true,
    });
    const writes = fake.calls.filter(call => call.table === "document_versions" && call.op === "update");
    expect(writes).toHaveLength(1);
    expect(writes[0].filters).toContainEqual(["is", "training_stage", null]);
    // The database numbers this version: later versions of the document must not repeat its number.
    expect(numberedSources()).toContain((rpc.mock.calls[0] as unknown as [string, { p_version: { source: string } }])[1].p_version.source);
    expect(storage.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });

  it("retries on the newer state when the base is no longer current", async () => {
    arrange();
    vi.mocked(loadActiveVersion).mockResolvedValueOnce(SEALED_ACTIVE as never);
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      ...refused,
      { table: "document_edits", data: { ...PENDING_EDIT, status: "accepted" } },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
    ]);
    const rpc = vi.fn(async () => ({ data: null, error: { message: "document_version_conflict" } }));
    const result = await resolveEdit(mode, "doc-1", "edit-1", "user-1", "u@example.test", { ...fake.db, rpc } as never);
    expect(result).toMatchObject({ ok: true, body: { already_resolved: true } });
    expect(storage.deleteFileBestEffort).toHaveBeenCalledWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
    fake.done();
  });
});

// A sealed version keeps its content, so the result is a whole new version: its
// bytes are asked for again once that is known, with the object already uploaded.
describe("the second ask for a sealed version", () => {
  const SEALED_ACTIVE = { id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", version_number: 2, source: "assistant_edit", training_stage: "pasante", size_bytes: 1 };
  function arrangeSealed(second: Error) {
    arrange();
    vi.mocked(loadActiveVersion).mockResolvedValueOnce(SEALED_ACTIVE as never);
    quota.requireStorageRoom.mockResolvedValueOnce(undefined).mockRejectedValueOnce(second);
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: null },
      { table: "document_versions", data: { training_stage: "pasante", storage_path: "docs/v1.docx" } },
    ]);
    return { fake, rpc: vi.fn() };
  }

  it("is refused when the whole new version does not fit: the uploaded object is removed and nothing is recorded", async () => {
    const { fake, rpc } = arrangeSealed(new StorageQuotaExceededError());
    expect(await run({ ...fake.db, rpc } as never)).toEqual({
      ok: false,
      status: 413,
      code: STORAGE_QUOTA_EXCEEDED_CODE,
      detail: STORAGE_QUOTA_EXCEEDED_DETAIL,
    });
    expect(quota.requireStorageRoom).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ purpose: "document_version_create" }),
      3,
    );
    expect(storage.deleteFileBestEffort).toHaveBeenCalledExactlyOnceWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
    expect(rpc).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("removes the uploaded object and answers an internal failure when the usage cannot be read", async () => {
    const { fake, rpc } = arrangeSealed(new Error("usage unreadable"));
    expect(await run({ ...fake.db, rpc } as never)).toMatchObject({ ok: false, detail: "Failed to resolve edit" });
    expect(storage.deleteFileBestEffort).toHaveBeenCalledExactlyOnceWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
    expect(rpc).not.toHaveBeenCalled();
    fake.done();
  });
});

it("answers its failure, not a raw error, when the sealed base cannot be copied from", async () => {
  arrange();
  vi.mocked(loadActiveVersion).mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", training_stage: "pasante" } as never);
  const fake = scriptedDb([
    { table: "document_edits", data: PENDING_EDIT },
    { table: "documents", data: DOC },
    { table: "documents", data: null },
    { table: "document_versions", op: "update", data: null },
    { table: "document_versions", data: { training_stage: "pasante", storage_path: "docs/v1.docx" } },
    { table: "document_versions", data: [] },
  ]);
  const rpc = vi.fn();
  expect(await run({ ...fake.db, rpc } as never)).toMatchObject({ ok: false, detail: "Failed to resolve edit" });
  expect(rpc).not.toHaveBeenCalled();
  fake.done();
});

it("an unsealed version is still updated in place, once, without a new version", async () => {
  arrange();
  const fake = scriptedDb([
    { table: "document_edits", data: PENDING_EDIT },
    { table: "documents", data: DOC },
    { table: "documents", data: null },
    { table: "document_versions", op: "update", data: { id: "v1" } },
    { table: "document_edits", op: "update" },
    { table: "document_edits", data: [] },
    { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
  ]);
  const rpc = vi.fn();
  const result = await run({ ...fake.db, rpc } as never);
  expect(result).toMatchObject({ ok: true, body: { version_id: "v1", training_held: false } });
  expect(rpc).not.toHaveBeenCalled();
  expect(fake.calls.filter(call => call.table === "document_versions" && call.op === "update")).toHaveLength(1);
  fake.done();
});

// A sealed version that is no longer at the path the resolution was computed
// from is a lost comparison, not a sealed answer: nothing is built on stale bytes.
it("retries and creates nothing when a sealed version moved to another path", async () => {
  arrange();
  vi.mocked(loadActiveVersion)
    .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", training_stage: "pasante" } as never)
    .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1-other.docx", filename: "Clause.docx", file_type: "docx", training_stage: "pasante" } as never);
  const fake = scriptedDb([
    { table: "document_edits", data: PENDING_EDIT },
    { table: "documents", data: DOC },
    { table: "documents", data: null },
    { table: "document_versions", op: "update", data: null },
    { table: "document_versions", data: { training_stage: "pasante", storage_path: "docs/v1-other.docx" } },
    { table: "document_edits", data: { ...PENDING_EDIT, status: "accepted" } },
    { table: "documents", data: DOC },
    { table: "documents", data: null },
  ]);
  const rpc = vi.fn();
  expect(await run({ ...fake.db, rpc } as never)).toMatchObject({ ok: true, body: { already_resolved: true } });
  expect(rpc).not.toHaveBeenCalled();
  expect(storage.deleteFileBestEffort).toHaveBeenCalledWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
  fake.done();
});

it("writes nothing when the read that tells sealed from lost fails", async () => {
  arrange();
  const fake = scriptedDb([
    { table: "document_edits", data: PENDING_EDIT },
    { table: "documents", data: DOC },
    { table: "documents", data: null },
    { table: "document_versions", op: "update", data: null },
    { table: "document_versions", error: { message: "read failed" } },
  ]);
  const rpc = vi.fn();
  expect(await run({ ...fake.db, rpc } as never)).toMatchObject({ ok: false, detail: "Failed to resolve edit" });
  expect(rpc).not.toHaveBeenCalled();
  expect(fake.calls.filter((call) => call.op === "update")).toHaveLength(1);
  fake.done();
});
