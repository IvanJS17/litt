import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";
import { ExtractionBusyError } from "../../../lib/extraction/limits";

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
vi.mock("../../../lib/docxTrackedChanges", () => docx);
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
    file_type: "docx",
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
  skill_id: null,
};
const CREATED = { id: "v2", version_number: 3, source: "user_edit" };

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

// What an attempt reads before it writes: the edit, the document.
const read = [
  { table: "document_edits", data: PENDING_EDIT },
  { table: "documents", data: DOC },
  // The document's pending changes, read by key until an empty page: the one being decided, as it is
  // now, and the others, whose marks the file is resolved around.
  { table: "document_edits", data: [PENDING_EDIT] },
  { table: "document_edits", data: [] },
] as const;
// The new version: the seal is read from the version it is made on and from
// where the document lives, then the database creates and activates it.
const newVersion = (created: object | null = CREATED, error?: unknown) => [
  { table: "document_versions", data: [{ id: "v1", training_stage: null, training_author_user_id: null, content_sha256: "h0" }] },
  { table: "documents", data: { org_id: null, project_id: null } },
  { rpc: "create_document_version", data: created, ...(error ? { error } : {}) },
] as const;
// Then the decision is recorded and the card learns what is left and whether
// the new bytes may leave (lib/trainingRelease).
const recorded = [
  { table: "document_edits", op: "update" },
  { table: "document_edits", data: [] },
  { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
] as const;

const run = (db: Parameters<typeof resolveEdit>[5], via?: Parameters<typeof resolveEdit>[6]) =>
  resolveEdit("accept", "doc-1", "edit-1", "user-1", "u@example.test", db, via);

describe("resolving a tracked edit", () => {
  it.each([
    ["the same size", 3],
    ["a smaller file", 50],
    ["a larger file", 1],
  ])("asks for the room of a whole new version, whatever the size it follows: %s", async (_label, oldSize) => {
    arrange();
    vi.mocked(loadActiveVersion).mockResolvedValueOnce({
      id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", version_number: 2, source: "assistant_edit", size_bytes: oldSize,
    } as never);
    const fake = scriptedDb([...read, ...newVersion(), ...recorded]);
    expect((await run(fake.db)).ok).toBe(true);
    expect(quota.requireStorageRoom).toHaveBeenCalledExactlyOnceWith(fake.db, expect.objectContaining({ purpose: "document_version_create" }), 3);
    fake.done();
  });

  it("is refused with the upload refusal when the space is full, writing nothing", async () => {
    arrange();
    quota.requireStorageRoom.mockRejectedValueOnce(new StorageQuotaExceededError());
    const fake = scriptedDb([...read]);
    expect(await run(fake.db)).toEqual({
      ok: false,
      status: 413,
      code: STORAGE_QUOTA_EXCEEDED_CODE,
      detail: STORAGE_QUOTA_EXCEEDED_DETAIL,
    });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.op === "update" || call.op === "rpc")).toBe(false);
    fake.done();
  });

  it("makes a NEW version on top of the one that carried the change, and leaves that version's row and bytes alone", async () => {
    arrange();
    const fake = scriptedDb([...read, ...newVersion(), ...recorded]);
    const result = await run(fake.db);
    expect(result).toMatchObject({ ok: true, body: { version_id: "v2", remaining_pending: 0, training_held: false } });
    const rpc = fake.calls.find(call => call.op === "rpc")!;
    expect(rpc.table).toBe("create_document_version");
    expect(rpc.args).toMatchObject({
      p_document_id: "doc-1",
      p_activate: true,
      p_version: expect.objectContaining({
        source: "user_edit",
        base_version_id: "v1",
        filename: "Clause.docx",
        storage_path: storage.uploadFile.mock.calls[0][0],
        content_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    });
    // The new object is not the old one, and no version row was rewritten.
    expect(storage.uploadFile.mock.calls[0][0]).not.toBe("docs/v1.docx");
    expect(fake.calls.filter(call => call.table === "document_versions" && call.op === "update")).toHaveLength(0);
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect(storage.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });

  it.each([
    ["from the web by default", undefined, "web"],
    ["from a connected application", "mcp", "mcp"],
  ] as const)("records who decided, from where and which version it made: %s", async (_label, via, recordedVia) => {
    arrange();
    const fake = scriptedDb([...read, ...newVersion(), ...recorded]);
    expect((await run(fake.db, via)).ok).toBe(true);
    const update = fake.calls.find(call => call.table === "document_edits" && call.op === "update")!;
    expect(update.payload).toEqual({
      status: "accepted",
      resolved_at: expect.any(String),
      resolved_by: "user-1",
      resolved_via: recordedVia,
      resolved_version_id: "v2",
    });
    expect(update.filters).toContainEqual(["eq", "id", "edit-1"]);
    // A row a file from outside closed meanwhile is never written over.
    expect(update.filters).toContainEqual(["eq", "status", "pending"]);
    fake.done();
  });

  it("closes the change made on a rejected insertion with it, and names it in the answer", async () => {
    arrange();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([9]), found: true, rejectedWithIds: ["w-del-2", "w-ins-2"] });
    const fake = scriptedDb([
      ...read.slice(0, 2),
      // The other pending changes, read by key until an empty page: one made on the insertion, one not.
      { table: "document_edits", data: [PENDING_EDIT, { id: "edit-2", del_w_id: "w-del-2", ins_w_id: "w-ins-2" }, { id: "edit-3", del_w_id: null, ins_w_id: "w-ins-3" }] },
      { table: "document_edits", data: [] },
      ...newVersion(),
      { table: "document_edits", op: "update" },
      { table: "document_edits", op: "update" },
      ...recorded.slice(1),
    ]);

    const result = await resolveEdit("reject", "doc-1", "edit-1", "user-1", undefined, fake.db);

    expect(result).toMatchObject({ ok: true, body: { version_id: "v2", closed_edit_ids: ["edit-2"] } });
    // The engine is given the other changes one list per change.
    expect(docx.resolveTrackedChange.mock.calls[0].slice(1)).toEqual([["w-del", "w-ins"], "reject", [["w-del-2", "w-ins-2"], ["w-ins-3"]]]);
    const [, closing] = fake.calls.filter(call => call.table === "document_edits" && call.op === "update");
    expect(closing.payload).toEqual({ status: "rejected", resolved_at: expect.any(String), resolved_by: "user-1", resolved_via: "web", resolved_version_id: "v2" });
    expect(closing.filters).toEqual(expect.arrayContaining([["eq", "status", "pending"], ["in", "id", ["edit-2"]]]));
    fake.done();
  });

  it.each([
    ["edit-2 first", ["w-del-2", "w-ins-2"], ["edit-2"]],
    ["both of a chain first", ["w-del-2", "w-ins-2", "w-ins-3"], ["edit-2", "edit-3"]],
  ])("is refused with decide_first and writes nothing when the change was made on a pending insertion: %s", async (_how, madeOnPendingIds, named) => {
    arrange();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([9]), found: true, madeOnPendingIds });
    const fake = scriptedDb([
      ...read.slice(0, 2),
      { table: "document_edits", data: [PENDING_EDIT, { id: "edit-2", del_w_id: "w-del-2", ins_w_id: "w-ins-2" }, { id: "edit-3", del_w_id: null, ins_w_id: "w-ins-3" }] },
      { table: "document_edits", data: [] },
    ]);

    expect(await run(fake.db)).toEqual({ ok: false, status: 409, code: "decide_first", detail: expect.any(String), edit_ids: named });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(quota.requireStorageRoom).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.op === "update" || call.op === "rpc")).toBe(false);
    fake.done();
  });

  it("names nothing closed when the decision closed only what was asked", async () => {
    arrange();
    const fake = scriptedDb([...read, ...newVersion(), ...recorded]);
    const result = await run(fake.db);
    expect(result.ok && result.body).not.toHaveProperty("closed_edit_ids");
    fake.done();
  });

  it("records a rejection the same way", async () => {
    arrange();
    const fake = scriptedDb([...read, ...newVersion(), ...recorded]);
    expect((await resolveEdit("reject", "doc-1", "edit-1", "user-1", undefined, fake.db)).ok).toBe(true);
    expect(fake.calls.find(call => call.table === "document_edits" && call.op === "update")!.payload)
      .toMatchObject({ status: "rejected", resolved_by: "user-1", resolved_via: "web", resolved_version_id: "v2" });
    fake.done();
  });

  it("records the decision and its author even when the change had already left the file", async () => {
    arrange();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([1]), found: false });
    const fake = scriptedDb([
      ...read,
      { table: "document_edits", op: "update" },
      { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
    ]);
    expect((await run(fake.db)).ok).toBe(true);
    const statusOnly = fake.calls.find(call => call.op === "update")!;
    expect(statusOnly.payload).toMatchObject({ status: "accepted", resolved_by: "user-1", resolved_via: "web" });
    // Closed meanwhile (a file from outside closed it): the status-only write skips it.
    expect(statusOnly.filters).toEqual(expect.arrayContaining([["eq", "id", "edit-1"], ["eq", "status", "pending"]]));
    expect(storage.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("redoes the resolution on the newer bytes when the document moved on, removing the object it had stored", async () => {
    arrange();
    vi.mocked(loadActiveVersion)
      .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", version_number: 2, source: "assistant_edit" } as never)
      .mockResolvedValueOnce({ id: "v1b", storage_path: "docs/v1-other.docx", filename: "Clause.docx", file_type: "docx", version_number: 3, source: "user_edit" } as never);
    storage.downloadFile.mockImplementation(async (key: string) =>
      new Uint8Array(key === "docs/v1-other.docx" ? [7, 7] : [1, 2, 3]).buffer);
    const fake = scriptedDb([
      ...read,
      ...newVersion(null, { message: "document_version_conflict" }),
      ...read,
      ...newVersion(),
      ...recorded,
    ]);
    expect((await run(fake.db)).ok).toBe(true);
    expect(storage.downloadFile.mock.calls.map(([key]) => key)).toEqual(["docs/v1.docx", "docs/v1-other.docx"]);
    expect([...docx.resolveTrackedChange.mock.calls[1][0]]).toEqual([7, 7]);
    expect(storage.deleteFileBestEffort.mock.calls).toEqual([[storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict"]]);
    fake.done();
  });

  it.each(["accept", "reject"] as const)("keeps the winner's work and status when a competing %s removed the change", async (mode) => {
    arrange();
    vi.mocked(loadActiveVersion)
      .mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx", file_type: "docx" } as never)
      .mockResolvedValueOnce({ id: "v1b", storage_path: "docs/winner.docx", file_type: "docx" } as never);
    docx.resolveTrackedChange
      .mockResolvedValueOnce({ bytes: new Uint8Array([9]), found: true })
      .mockResolvedValueOnce({ bytes: new Uint8Array([1]), found: false });
    const fake = scriptedDb([
      ...read,
      ...newVersion(null, { message: "document_version_conflict" }),
      // The winner's new version is visible before its separate status write.
      ...read,
    ]);
    expect(await resolveEdit(mode, "doc-1", "edit-1", "user-1", undefined, fake.db))
      .toMatchObject({ ok: false, status: 409 });
    expect(storage.uploadFile).toHaveBeenCalledOnce();
    expect(storage.deleteFileBestEffort).toHaveBeenCalledWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("starts over with the numbers the change has now when a file from outside became current after it was read", async () => {
    arrange();
    const renumbered = { ...PENDING_EDIT, del_w_id: "7", ins_w_id: "8" };
    const fake = scriptedDb([
      // The change is read; by the time the file and the pending changes are, another file is current
      // and the change has the numbers of its marks there.
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      { table: "document_edits", data: [renumbered] },
      { table: "document_edits", data: [] },
      // From the start.
      { table: "document_edits", data: renumbered },
      { table: "documents", data: DOC },
      { table: "document_edits", data: [renumbered] },
      { table: "document_edits", data: [] },
      ...newVersion(),
      ...recorded,
    ]);
    expect((await run(fake.db)).ok).toBe(true);
    // The file was never asked for the numbers of the file before it.
    expect(docx.resolveTrackedChange.mock.calls.map((call) => call[1])).toEqual([["7", "8"]]);
    fake.done();
  });

  // Protects: a decision taken in the document, found on a card drawn before another file became current, is
  // never applied to the change the card names when the row's marks are other ones.
  it("refuses a decision whose card had other numbers than the row, reading and writing nothing else; with the row's it records it", async () => {
    arrange();
    const stale = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
    ]);
    expect(await resolveEdit("accept", "doc-1", "edit-1", "user-1", undefined, stale.db, "web", { del_w_id: "w-del", ins_w_id: "w-old" }))
      .toMatchObject({ ok: false, status: 409, code: "changes_changed" });
    expect(storage.downloadFile).not.toHaveBeenCalled();
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(stale.calls.some((call) => call.op !== "select")).toBe(false);
    stale.done();

    const same = scriptedDb([...read, ...newVersion(), ...recorded]);
    expect(await resolveEdit("accept", "doc-1", "edit-1", "user-1", undefined, same.db, "web", { del_w_id: "w-del", ins_w_id: "w-ins" }))
      .toMatchObject({ ok: true, body: { version_id: "v2" } });
    same.done();
  });

  it("answers what was recorded when the change was closed after it was read", async () => {
    arrange();
    const fake = scriptedDb([
      { table: "document_edits", data: PENDING_EDIT },
      { table: "documents", data: DOC },
      // No longer among the pending ones.
      { table: "document_edits", data: [] },
      { table: "document_edits", data: { ...PENDING_EDIT, status: "gone" } },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
    ]);
    expect(await run(fake.db)).toMatchObject({ ok: true, body: { already_resolved: true, status: "gone" } });
    expect(docx.resolveTrackedChange).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("returns the winner's recorded decision when the retry sees it resolved", async () => {
    arrange();
    const fake = scriptedDb([
      ...read,
      ...newVersion(null, { message: "document_version_conflict" }),
      { table: "document_edits", data: { ...PENDING_EDIT, status: "rejected" } },
      { table: "documents", data: DOC },
      { table: "documents", data: null },
    ]);
    expect(await run(fake.db)).toMatchObject({ ok: true, body: { already_resolved: true, status: "rejected" } });
    expect(docx.resolveTrackedChange).toHaveBeenCalledOnce();
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("answers 409 when every attempt finds the document moved on", async () => {
    arrange();
    const lostAttempt = [...read, ...newVersion(null, { message: "document_version_conflict" })] as const;
    const fake = scriptedDb(Array.from({ length: 5 }, () => lostAttempt).flat());
    expect(await run(fake.db)).toEqual({ ok: false, status: 409, detail: "This document changed. Reopen the latest version and try again." });
    expect(storage.uploadFile).toHaveBeenCalledTimes(5);
    expect(storage.deleteFileBestEffort.mock.calls).toEqual(storage.uploadFile.mock.calls.map(([key]) => [key, "edit-resolution-conflict"]));
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it("asks the person to try again when the file's turn does not come, and writes nothing", async () => {
    arrange();
    docx.resolveTrackedChange.mockRejectedValue(new ExtractionBusyError());
    const fake = scriptedDb([...read]);
    expect(await run(fake.db)).toEqual({ ok: false, status: 503, code: "edit_unavailable", detail: "Editing is busy. Try again in a moment." });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("tells the person a body that is too large to rewrite here, and writes nothing", async () => {
    arrange();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), found: false, tooLarge: true });
    const fake = scriptedDb([...read]);
    expect(await run(fake.db)).toEqual({ ok: false, status: 413, detail: "The document is too large to edit here." });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.op === "update" || call.op === "rpc")).toBe(false);
    fake.done();
  });

  it("answers its failure, and does not delete a possibly committed object, when the database fails", async () => {
    arrange();
    const fake = scriptedDb([...read, ...newVersion(null, { message: "write failed" })]);
    expect(await run(fake.db)).toMatchObject({ ok: false, error: { message: "write failed" } });
    expect(storage.uploadFile.mock.calls[0][0]).not.toBe("docs/v1.docx");
    expect(storage.deleteFileBestEffort).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.table === "document_edits" && call.op === "update")).toBe(false);
    fake.done();
  });

  it.each([
    ["a pasante", [{ practice: null, stage: "pasante" }], { training_author_user_id: "user-1", training_stage: "pasante" }],
    ["a lawyer", [], {}],
  ])("seals the new version for %s only", async (_who, stages, seal) => {
    arrange();
    const fake = scriptedDb([
      ...read,
      { table: "document_versions", data: [{ id: "v1", training_stage: null, training_author_user_id: null, content_sha256: "h0" }] },
      { table: "documents", data: { org_id: "org-1", project_id: null } },
      { table: "training_stages", data: stages },
      { rpc: "create_document_version", data: CREATED },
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
    const version = (fake.calls.find(call => call.op === "rpc")!.args as { p_version: Record<string, unknown> }).p_version;
    expect(version).toMatchObject(seal);
    if (!("training_stage" in seal)) {
      expect(version).not.toHaveProperty("training_author_user_id");
      expect(version).not.toHaveProperty("training_stage");
    }
    fake.done();
  });
});

// A sealed version (a pasante's draft, held until approved): the result is a
// new version on top of it, sealed for the same training author whoever decides.
describe.each([
  ["accept", "a lawyer", "trainee-t"],
  ["reject", "a lawyer", "trainee-t"],
  ["accept", "the trainee", "user-1"],
  ["reject", "the trainee", "user-1"],
] as const)("%s by %s on a sealed version", (mode, _who, author) => {
  const SEALED_ACTIVE = { id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", version_number: 2, source: "assistant_edit", training_stage: "pasante" };
  // The seal is read from the sealed base itself.
  const sealRead = [
    { table: "document_versions", data: [{ training_author_user_id: author, training_stage: "pasante" }] },
    { table: "documents", data: { org_id: "org-1" } },
  ];

  it("writes a new version based on it, sealed for the same author, and leaves the old row alone", async () => {
    arrange();
    vi.mocked(loadActiveVersion).mockResolvedValueOnce(SEALED_ACTIVE as never);
    const fake = scriptedDb([
      ...read,
      ...sealRead,
      { rpc: "create_document_version", data: CREATED },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      { table: "document_versions", data: { training_stage: "pasante", content_sha256: "h" } },
      { table: "training_version_approvals", data: [] },
    ]);
    const result = await resolveEdit(mode, "doc-1", "edit-1", "user-1", "u@example.test", fake.db);
    expect(result).toMatchObject({ ok: true, body: { version_id: "v2", training_held: true, remaining_pending: 0 } });
    const rpc = fake.calls.find(call => call.op === "rpc")!;
    expect(rpc.args).toMatchObject({
      p_document_id: "doc-1",
      p_version: expect.objectContaining({
        storage_path: storage.uploadFile.mock.calls[0][0],
        source: "user_edit",
        base_version_id: "v1",
        training_author_user_id: author,
        training_stage: "pasante",
      }),
      p_activate: true,
    });
    expect(fake.calls.filter(call => call.table === "document_versions" && call.op === "update")).toHaveLength(0);
    expect(storage.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });
});

it("answers its failure, not a raw error, when the sealed base cannot be copied from", async () => {
  arrange();
  vi.mocked(loadActiveVersion).mockResolvedValueOnce({ id: "v1", storage_path: "docs/v1.docx", filename: "Clause.docx", file_type: "docx", training_stage: "pasante" } as never);
  const fake = scriptedDb([
    ...read,
    { table: "document_versions", data: [] },
  ]);
  expect(await run(fake.db)).toMatchObject({ ok: false, detail: "Failed to resolve edit" });
  expect(fake.calls.some(call => call.op === "rpc")).toBe(false);
  fake.done();
});
