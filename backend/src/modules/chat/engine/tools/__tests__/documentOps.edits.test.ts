import { beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../../../__tests__/helpers/scriptedDb";
import type { Db } from "../../../../../lib/supabase";
const mocks = vi.hoisted(() => ({
  reportError: vi.fn(),
  active: vi.fn(),
  downloadFile: vi.fn(),
  uploadFile: vi.fn(),
  deleteFileBestEffort: vi.fn(),
  apply: vi.fn(),
  docAccess: vi.fn(),
  room: vi.fn(),
}));
vi.mock("../../../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../lib/storageQuota")>()),
  requireStorageRoom: mocks.room,
}));
// Only the verdict is stubbed; `can` stays real so the role policy under test
// is the production one.
vi.mock("../../../../../lib/observability/report", async original => ({
  ...(await original<typeof import("../../../../../lib/observability/report")>()),
  reportError: mocks.reportError,
}));
vi.mock("../../../../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../lib/access")>()),
  ensureDocAccess: mocks.docAccess,
}));
vi.mock("../../../../../lib/documentVersions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../lib/documentVersions")>()),
  loadActiveVersion: mocks.active,
  contentSha256: () => "hash",
}));
vi.mock("../../../../../lib/storage", () => ({
  downloadFile: mocks.downloadFile,
  uploadFile: mocks.uploadFile,
  deleteFileBestEffort: mocks.deleteFileBestEffort,
}));
vi.mock("../../../../../lib/docxEditClient", () => ({
  applyTrackedEdits: mocks.apply,
}));
vi.mock("../../../../../lib/downloadTokens", () => ({
  buildDownloadUrl: (path: string, filename: string) =>
    `download:${filename}:${path}`,
}));
import {
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../../../../lib/storageQuota";
import { ExtractionLimitError } from "../../../../../lib/extraction/limits";
import { runEditDocument } from "../documentOps";
import { applyTrackedEditsToDocument } from "../../../../documents/documents.service";
const change = {
  id: "change",
  delId: "del",
  insId: "ins",
  deletedText: "old",
  insertedText: "new",
  contextBefore: "before",
  contextAfter: "after",
  reason: "clarify",
};
const editRow = {
  id: "edit",
  change_id: "change",
  deleted_text: "old",
  inserted_text: "new",
  context_before: "before",
  context_after: "after",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.docAccess.mockResolvedValue({
    ok: true,
    isCreator: false,
    orgRole: null,
    projectRole: "editor",
  });
  mocks.active.mockResolvedValue({
    id: "active",
    filename: "Renamed.docx",
    storage_path: "current",
  });
  mocks.room.mockResolvedValue(undefined);
  mocks.downloadFile.mockResolvedValue(new ArrayBuffer(4));
  mocks.apply.mockResolvedValue({
    bytes: Buffer.from("edited"),
    changes: [change],
    errors: [],
    formats: [],
    formatErrors: [],
  });
});
const initial = () => [
  { table: "documents", data: { id: "doc" } },
  { table: "user_profiles", data: { display_name: "Author" } },
];
// The name the document keeps (its current version's), read before anything is stored.
const NAME_READS = [
  { table: "documents", data: { current_version_id: "active" } },
  { table: "document_versions", data: { filename: "Renamed.docx" } },
];
const beforeStoring = () => [...initial(), ...NAME_READS];
// After activation the result says whether the version may leave
// (lib/trainingRelease): one read, plus the approvals when it is sealed.
const NOT_HELD = { training_author_user_id: null, training_stage: null };
const SEALED_BASE = { training_author_user_id: "other-trainee", training_stage: "pasante" } as const;
const UNSEALED_RELEASE = [
  { table: "document_versions", data: { training_stage: null, content_sha256: "hash" } },
];
const SEALED_RELEASE = [
  { table: "document_versions", data: { training_stage: "pasante", content_sha256: "hash" } },
  { table: "training_version_approvals", data: [] },
];

function newVersionDb(
  options: {
    editsFail?: boolean;
    /** Only format changes: no change row is written. */
    noEdits?: boolean;
    createFail?: boolean | "conflict";
    activation?: boolean | "conflict";
    /** The database function that removes the unactivated version fails. */
    discardFails?: boolean;
    seal?: Array<{ table: string; data?: unknown }>;
    /** The seal of the version the edit was read from (default: never sealed). */
    base?: { training_author_user_id: string; training_stage: "pasante" } | null;
    /** Whether the sealed version it was read from is approved for its bytes. */
    baseApproved?: boolean;
    release?: Array<{ table: string; data?: unknown }>;
  } = {},
) {
  const reachesRelease =
    !options.editsFail && !options.createFail && (options.activation ?? true) === true;
  const fake = scriptedDb([
    ...beforeStoring(),
    // The version the edit was made from is read for its seal.
    { table: "document_versions", data: [{ id: "active", content_sha256: "h", ...(options.base ?? NOT_HELD) }] },
    ...(options.base
      ? [{ table: "training_version_approvals", data: options.baseApproved ? [{ document_version_id: "active", content_sha256: "h" }] : [] }]
      : []),
    ...(options.seal ?? [{ table: "documents", data: null }]),
    ...(!options.createFail && !options.noEdits
      ? [
          {
            table: "document_edits",
            op: "insert",
            data: options.editsFail ? null : [editRow],
            error: options.editsFail ? { message: "edit insert failed" } : null,
          },
        ]
      : []),
    ...(reachesRelease ? (options.release ?? UNSEALED_RELEASE) : []),
  ]);
  const rpc = vi.fn(async (name: string, params: Record<string, unknown>) => {
    if (name === "create_document_version") {
      expect(fake.calls.some((call) => call.table === "document_edits")).toBe(
        false,
      );
      expect(params.p_activate).toBe(false);
      return options.createFail
        ? { data: null, error: { message: options.createFail === "conflict" ? "document_version_conflict" : "version insert failed" } }
        : { data: { id: "version", version_number: 9 }, error: null };
    }
    if (name === "discard_unactivated_document_version") {
      expect(params).toEqual({ p_document_id: "doc", p_version_id: "version" });
      return options.discardFails ? { data: null, error: { message: "delete failed" } } : { data: true, error: null };
    }
    expect(name).toBe("activate_document_version");
    if (!options.noEdits) expect(fake.calls.at(-1)?.table).toBe("document_edits");
    // The save names the version it read, the document's current one.
    expect(params).toMatchObject({ p_version_id: "version", p_base_version_id: "active" });
    return options.activation === "conflict"
      ? { data: null, error: { code: "P0001", message: "document_version_conflict" } }
      : { data: options.activation !== false, error: null };
  });
  const db = { ...fake.db, rpc } as unknown as Db;
  return { ...fake, db, rpc };
}
const run = (
  db: Db,
  reuseVersion?: {
    versionId: string;
    versionNumber: number;
    storagePath: string;
  },
) =>
  runEditDocument({
    db,
    documentId: "doc",
    userId: "actor",
    userEmail: "actor@example.com",
    edits: [],
    reuseVersion,
  });
describe("assistant document-edit authorization", () => {
  // The turn-level `allowDocumentMutation` gate is decided from the chat's
  // container; an attachment can come from anywhere the caller can READ. The
  // write itself must be authorized against the specific document.
  const docRow = {
    id: "doc",
    user_id: "owner",
    project_id: "project",
    org_id: null,
    skill_id: null,
  };

  it("refuses a caller who can only read the document, before touching bytes", async () => {
    mocks.docAccess.mockResolvedValue({
      ok: true,
      isCreator: false,
      orgRole: null,
      projectRole: "viewer",
    });
    const fake = scriptedDb([{ table: "documents", data: docRow }]);
    const result = await run(fake.db);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/permission to edit/);
    expect(mocks.docAccess).toHaveBeenCalledWith(
      docRow,
      "actor",
      "actor@example.com",
      fake.db,
    );
    expect(mocks.downloadFile).not.toHaveBeenCalled();
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    fake.done();
  });

  it("treats a document the caller cannot reach as missing", async () => {
    mocks.docAccess.mockResolvedValue({ ok: false });
    const fake = scriptedDb([{ table: "documents", data: docRow }]);
    expect(await run(fake.db)).toEqual({
      ok: false,
      code: "not_found",
      error: "Document not found.",
    });
    expect(mocks.downloadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("re-checks on a reused same-turn version too", async () => {
    mocks.docAccess.mockResolvedValue({
      ok: true,
      isCreator: true,
      orgRole: null,
      projectRole: "viewer",
    });
    const fake = scriptedDb([{ table: "documents", data: docRow }]);
    const result = await run(fake.db, {
      versionId: "reused",
      versionNumber: 7,
      storagePath: "same-turn",
    });
    expect(result).toMatchObject({ ok: false });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });
});

describe("assistant document-edit lifecycle", () => {
  it.each([
    { id: "older", storagePath: "current" },
    { id: "active", storagePath: "replaced-path" },
  ])("refuses a review of stale bytes before editing or uploading (%j)", async (expectedVersion) => {
    const fake = scriptedDb([{ table: "documents", data: { id: "doc" } }]);
    const result = await applyTrackedEditsToDocument({
      db: fake.db, documentId: "doc", userId: "actor", edits: [], expectedVersion,
    });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/document changed/i) });
    expect(mocks.downloadFile).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("writes nothing when the turn stops while the source downloads", async () => {
    const fake = scriptedDb(initial());
    const controller = new AbortController();
    mocks.downloadFile.mockImplementationOnce(async () => {
      controller.abort();
      return new ArrayBuffer(4);
    });
    const rpc = vi.fn();
    const result = await runEditDocument({
      db: { ...fake.db, rpc } as unknown as Db,
      documentId: "doc",
      userId: "actor",
      userEmail: "actor@example.com",
      edits: [],
      signal: controller.signal,
    });
    expect(result).toMatchObject({ ok: false });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    fake.done();
  });

  it("asks the document's space for the edited bytes, and writes nothing when it is full", async () => {
    const fake = newVersionDb();
    expect((await run(fake.db)).ok).toBe(true);
    expect(mocks.room).toHaveBeenCalledWith(
      fake.db,
      { purpose: "document_version_create", destination: { document_id: "doc" }, userId: "actor" },
      6,
    );
    mocks.uploadFile.mockClear();
    mocks.room.mockRejectedValueOnce(new StorageQuotaExceededError());
    const full = scriptedDb(beforeStoring());
    const rpc = vi.fn();
    expect(await run({ ...full.db, rpc } as unknown as Db)).toEqual({
      ok: false,
      code: STORAGE_QUOTA_EXCEEDED_CODE,
      error: STORAGE_QUOTA_EXCEEDED_DETAIL,
    });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    full.done();
  });

  it("reports a failed storage read and returns the existing edit failure without writing", async () => {
    const fake = scriptedDb([
      { table: "documents", data: { id: "doc", user_id: "u", project_id: null } },
      { table: "user_profiles", data: { display_name: "Author" } },
    ]);
    const cause = new Error("private storage details");
    mocks.downloadFile.mockRejectedValueOnce(cause);
    await expect(run(fake.db)).resolves.toEqual({ ok: false, error: "Could not load document bytes." });
    expect(mocks.reportError).toHaveBeenCalledWith(cause, { tags: { component: "documents", operation: "documents.edit" } });
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("fails without storing anything when the document's name cannot be read", async () => {
    const fake = scriptedDb([...initial(), { table: "documents", data: null, error: { message: "read failed" } }]);
    await expect(run(fake.db)).rejects.toMatchObject({ message: "read failed" });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("saves edit rows before activation and returns annotations with the allocated version and inherited filename", async () => {
    const fake = newVersionDb();
    const result = await run(fake.db);
    expect(result).toMatchObject({
      ok: true,
      version_id: "version",
      version_number: 9,
      errors: [],
      annotations: [
        {
          kind: "edit",
          edit_id: "edit",
          document_id: "doc",
          version_id: "version",
          version_number: 9,
          deleted_text: "old",
          inserted_text: "new",
          reason: "clarify",
          status: "pending",
        },
      ],
    });
    if (result.ok) expect(result.download_url).toContain("Renamed.docx");
    expect(fake.rpc.mock.calls[0][1].p_version).not.toHaveProperty(
      "version_number",
    );
    expect(
      fake.calls.find((call) => call.table === "document_edits")?.payload,
    ).toEqual([
      expect.objectContaining({
        document_id: "doc",
        version_id: "version",
        change_id: "change",
        del_w_id: "del",
        ins_w_id: "ins",
      }),
    ]);
    fake.done();
  });
  it("does not activate a new version if saving its edits fails", async () => {
    const fake = newVersionDb({ editsFail: true });
    expect(await run(fake.db)).toEqual({
      ok: false,
      error: "Failed to record edits.",
    });
    // Never made current: the version this save made is removed, the answer stays the failure.
    expect(fake.rpc.mock.calls.map((call) => call[0])).toEqual([
      "create_document_version",
      "discard_unactivated_document_version",
    ]);
    fake.done();
  });
  it("still answers the failure to record edits when removing the version fails", async () => {
    const fake = newVersionDb({ editsFail: true, discardFails: true });
    expect(await run(fake.db)).toEqual({ ok: false, error: "Failed to record edits." });
    fake.done();
  });
  it("never removes the reused version when its edits cannot be recorded", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([
      ...beforeStoring(),
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "reused" } },
      { table: "document_edits", op: "insert", data: null, error: { message: "edit insert failed" } },
    ]);
    const rpc = vi.fn();
    expect(await run({ ...fake.db, rpc } as unknown as Db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" })).toEqual({
      ok: false,
      error: "Failed to record edits.",
    });
    expect(rpc).not.toHaveBeenCalled();
    fake.done();
  });
  it("reports insertion failure without persisting edits or activating, and keeps the upload", async () => {
    const fake = newVersionDb({ createFail: true });
    expect(await run(fake.db)).toEqual({
      ok: false,
      error: "Failed to record document version.",
    });
    expect(fake.rpc).toHaveBeenCalledOnce();
    // The failure may have arrived after the version was saved: its object stays.
    expect(mocks.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });
  it("says the document changed when the version it read is no longer the current one, and drops its upload", async () => {
    const fake = newVersionDb({ createFail: "conflict" });
    expect(await run(fake.db)).toEqual({
      ok: false,
      code: "document_version_conflict",
      error: "The document changed while it was being edited. Read the latest version and try again.",
    });
    expect(fake.rpc).toHaveBeenCalledOnce();
    expect(mocks.deleteFileBestEffort).toHaveBeenCalledWith(expect.stringContaining("documents/actor/doc/edits/"), "assistant-edit-conflict");
    fake.done();
  });
  it("does not report success if the target was deleted before activation", async () => {
    const fake = newVersionDb({ activation: false });
    expect(await run(fake.db)).toEqual({
      ok: false,
      error: "Failed to activate document version.",
    });
    fake.done();
  });
  it("says the document changed when another save became current before this one was activated", async () => {
    const fake = newVersionDb({ activation: "conflict" });
    expect(await run(fake.db)).toEqual({
      ok: false,
      code: "document_version_conflict",
      error: "The document changed while it was being edited. Read the latest version and try again.",
    });
    fake.done();
  });
  it("removes the version a save that lost its activation made, through the database function, and writes nothing else", async () => {
    const fake = newVersionDb({ activation: "conflict" });
    await run(fake.db);
    expect(fake.rpc.mock.calls.map(([name]) => name)).toEqual([
      "create_document_version",
      "activate_document_version",
      "discard_unactivated_document_version",
    ]);
    expect(fake.calls.filter((call) => ["update", "upsert", "delete"].includes(call.op))).toEqual([]);
    fake.done();
  });
  it("still answers the conflict when removing the lost save's version fails", async () => {
    const fake = newVersionDb({ activation: "conflict", discardFails: true });
    expect(await run(fake.db)).toEqual({
      ok: false,
      code: "document_version_conflict",
      error: "The document changed while it was being edited. Read the latest version and try again.",
    });
    fake.done();
  });
  it("removes nothing when the activation failed for another reason", async () => {
    const fake = newVersionDb({ activation: false });
    await run(fake.db);
    expect(fake.rpc.mock.calls.map(([name]) => name)).not.toContain("discard_unactivated_document_version");
  });
  it("never removes the reused version when a same-turn save loses its activation", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([
      ...beforeStoring(),
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "reused" } },
      { table: "document_edits", op: "insert", data: [editRow] },
    ]);
    const rpc = vi.fn(async () => ({ data: null, error: { code: "P0001", message: "document_version_conflict" } }));
    expect(await run({ ...fake.db, rpc } as unknown as Db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" })).toEqual({
      ok: false,
      code: "document_version_conflict",
      error: "The document changed while it was being edited. Read the latest version and try again.",
    });
    expect(fake.calls.some((call) => call.op === "delete")).toBe(false);
    fake.done();
  });
  it("reuses the same turn's version with immutable bytes and appends edits without allocating another version", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([
      ...beforeStoring(),
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "reused" } },
      { table: "document_edits", op: "insert", data: [editRow] },
      ...UNSEALED_RELEASE,
    ]);
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mocks.uploadFile.mockImplementation(async (path) => {
      expect(path).not.toBe("same-turn");
      expect(fake.calls.some((call) => call.op === "update")).toBe(false);
    });
    const result = await run({ ...fake.db, rpc } as unknown as Db, {
      versionId: "reused",
      versionNumber: 7,
      storagePath: "same-turn",
    });
    expect(result).toMatchObject({
      ok: true,
      version_id: "reused",
      version_number: 7,
      storage_path: expect.stringMatching(/^documents\/actor\/doc\/edits\/.*\.docx$/),
      annotations: [{ version_id: "reused", version_number: 7 }],
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("activate_document_version", {
      p_document_id: "doc",
      p_version_id: "reused",
      p_base_version_id: "reused",
    });
    const update = fake.calls.find((call) => call.op === "update")!;
    expect(update.filters).toContainEqual(["eq", "storage_path", "same-turn"]);
    expect(update.payload).toMatchObject({
      storage_path: mocks.uploadFile.mock.calls[0][0],
      content_sha256: "hash",
      pdf_storage_path: null,
    });
    fake.done();
  });
  it("writes a new version instead of rewriting a same-turn version that is sealed", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([
      ...beforeStoring(),
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: null },
      { table: "document_versions", data: { training_stage: "pasante", storage_path: "same-turn" } },
      // The new version keeps the seal of the sealed version it comes from,
      // whose training author is not the actor.
      { table: "document_versions", data: [{ training_author_user_id: "other-trainee", training_stage: "pasante" }] },
      { table: "documents", data: { org_id: "org" } },
      { table: "document_edits", op: "insert", data: [editRow] },
      ...SEALED_RELEASE,
    ]);
    const rpc = vi.fn(async (name: string, _params?: unknown) =>
      name === "create_document_version"
        ? { data: { id: "next", version_number: 8 }, error: null }
        : { data: true, error: null });
    const result = await run({ ...fake.db, rpc } as unknown as Db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" });
    expect(result).toMatchObject({ ok: true, version_id: "next", version_number: 8, training_held: true });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["create_document_version", "activate_document_version"]);
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_version_id: "next", p_base_version_id: "reused" });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_version: { training_author_user_id: "other-trainee", training_stage: "pasante" } });
    expect(fake.calls.filter((call) => call.op === "update")).toHaveLength(1);
    expect(mocks.uploadFile).toHaveBeenCalledOnce();
    expect(mocks.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });
  describe("the second ask for a sealed same-turn version", () => {
    function arrangeSealed(second: Error) {
      mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
      mocks.room.mockResolvedValueOnce(undefined).mockRejectedValueOnce(second);
      const fake = scriptedDb([
        ...beforeStoring(),
        { table: "documents", data: null },
        { table: "document_versions", op: "update", data: null },
        { table: "document_versions", data: { training_stage: "pasante", storage_path: "same-turn" } },
      ]);
      const rpc = vi.fn();
      return { fake, rpc, db: { ...fake.db, rpc } as unknown as Db };
    }
    const reuse = { versionId: "reused", versionNumber: 7, storagePath: "same-turn" };

    it("is refused when the whole new version does not fit: the uploaded object is removed and no version is created", async () => {
      const { fake, rpc, db } = arrangeSealed(new StorageQuotaExceededError());
      expect(await run(db, reuse)).toEqual({
        ok: false,
        code: STORAGE_QUOTA_EXCEEDED_CODE,
        error: STORAGE_QUOTA_EXCEEDED_DETAIL,
      });
      expect(mocks.room).toHaveBeenCalledTimes(2);
      expect(mocks.room).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ purpose: "document_version_create" }), 6);
      expect(mocks.deleteFileBestEffort).toHaveBeenCalledExactlyOnceWith(mocks.uploadFile.mock.calls[0][0], "assistant-edit-conflict");
      expect(rpc).not.toHaveBeenCalled();
      fake.done();
    });

    it("removes the uploaded object and still fails when the usage cannot be read", async () => {
      const { fake, rpc, db } = arrangeSealed(new Error("usage unreadable"));
      await expect(run(db, reuse)).rejects.toThrow("usage unreadable");
      expect(mocks.deleteFileBestEffort).toHaveBeenCalledExactlyOnceWith(mocks.uploadFile.mock.calls[0][0], "assistant-edit-conflict");
      expect(rpc).not.toHaveBeenCalled();
      fake.done();
    });
  });
  it.each([
    ["the same size", 6, 0],
    ["a smaller file", 100, 0],
    ["a larger file", 2, 4],
  ])("asks only for what a rewrite of the reused version adds: %s", async (_label, oldSize, asked) => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn", size_bytes: oldSize });
    const fake = scriptedDb([
      ...beforeStoring(),
      { table: "documents", data: null },
      { table: "document_versions", op: "update", data: { id: "reused" } },
      { table: "document_edits", op: "insert", data: [editRow] },
      ...UNSEALED_RELEASE,
    ]);
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    await run({ ...fake.db, rpc } as unknown as Db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" });
    expect(mocks.room).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ purpose: "document_version_create" }), asked);
  });
  it("does not overwrite a superseded same-turn version", async () => {
    const fake = scriptedDb(beforeStoring());
    expect(
      await run(fake.db, {
        versionId: "gone",
        versionNumber: 7,
        storagePath: "same-turn",
      }),
    ).toEqual({ ok: false, error: "This document changed. Read the latest version and try again." });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });
  it("retires only the new object when a concurrent edit wins publication", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([...beforeStoring(), { table: "documents", data: null }, { table: "document_versions", op: "update", data: null }, { table: "document_versions", data: { training_stage: null } }]);
    expect(await run(fake.db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" })).toMatchObject({ ok: false });
    const uploadedPath = mocks.uploadFile.mock.calls[0][0];
    expect(uploadedPath).not.toBe("same-turn");
    expect(mocks.deleteFileBestEffort).toHaveBeenCalledWith(uploadedPath, "assistant-edit-conflict");
    fake.done();
  });

  it("preserves the uploaded object when an update error leaves commit success unknown", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([...beforeStoring(), { table: "documents", data: null }, { table: "document_versions", op: "update", data: null, error: { message: "connection lost after commit" } }]);
    expect(await run(fake.db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" })).toMatchObject({ ok: false });
    expect(mocks.uploadFile).toHaveBeenCalledOnce();
    expect(mocks.deleteFileBestEffort).not.toHaveBeenCalled();
    fake.done();
  });
  const pasanteSeal = [
    { table: "documents", data: { org_id: "org", project_id: null } },
    { table: "training_stages", data: [{ practice: null, stage: "pasante" }] },
  ];
  const lawyerSeal = [
    { table: "documents", data: { org_id: "org", project_id: null } },
    { table: "training_stages", data: [] },
  ];
  it.each([
    ["a pasante", pasanteSeal, { training_author_user_id: "actor", training_stage: "pasante" }],
    ["a lawyer", lawyerSeal, undefined],
  ])("seals the assistant's new tracked-edit version for %s only", async (_who, seal, expected) => {
    const fake = newVersionDb({ seal, release: expected ? SEALED_RELEASE : UNSEALED_RELEASE });
    expect(await run(fake.db)).toMatchObject({ ok: true, training_held: !!expected });
    const version = fake.rpc.mock.calls[0][1].p_version;
    if (expected) expect(version).toMatchObject(expected);
    else {
      expect(version).not.toHaveProperty("training_author_user_id");
      expect(version).not.toHaveProperty("training_stage");
    }
    fake.done();
  });
  it("writes a version for tracked format changes alone, with no change rows, and sends the formats to the op", async () => {
    mocks.apply.mockResolvedValue({
      bytes: Buffer.from("edited"),
      changes: [],
      errors: [],
      formats: [{ index: 0, paragraph: "Segunda", changes: ["font_family=Arial"] }],
      formatErrors: [{ index: 1, reason: "paragraph not found" }],
    });
    const fake = newVersionDb({ noEdits: true });
    const formats = [{ paragraph: "Segunda", font_family: "Arial" }, { paragraph: "Nada", bold: true }];
    const result = await runEditDocument({ db: fake.db, documentId: "doc", userId: "actor", userEmail: "actor@example.com", edits: [], formats });
    expect(result).toMatchObject({
      ok: true,
      annotations: [],
      formats: [{ index: 0 }],
      format_errors: [{ index: 1, reason: "paragraph not found" }],
    });
    expect(mocks.apply.mock.calls[0][1]).toEqual([]);
    expect(mocks.apply.mock.calls[0][2]).toMatchObject({ formats });
    // Asked before the bytes are stored, like every other write.
    expect(mocks.room).toHaveBeenCalled();
    expect(fake.calls.some((call) => call.table === "document_edits")).toBe(false);
    fake.done();
  });

  it("records a paragraph insert and delete as pending changes keyed by the paragraph mark, and names the version to go back to", async () => {
    mocks.apply.mockResolvedValue({
      bytes: Buffer.from("edited"),
      changes: [],
      errors: [],
      formats: [],
      formatErrors: [],
      paragraphs: [
        { index: 0, op: "insert_after", id: "para-0-1", insId: "1002", deletedText: "", insertedText: "Nueva.", contextBefore: "Dos", contextAfter: "" },
        { index: 1, op: "delete", id: "para-1-1", delId: "1006", deletedText: "Tres.", insertedText: "", contextBefore: "", contextAfter: "" },
      ],
      paragraphErrors: [{ index: 2, reason: "anchor not found" }],
    });
    const fake = scriptedDb([
      ...beforeStoring(),
      { table: "document_versions", data: [{ id: "active", content_sha256: "h", ...NOT_HELD }] },
      { table: "documents", data: null },
      { table: "document_edits", op: "insert", data: [{ ...editRow, id: "e1", change_id: "para-0-1" }, { ...editRow, id: "e2", change_id: "para-1-1" }] },
      ...UNSEALED_RELEASE,
    ]);
    const rpc = vi.fn(async (name: string) =>
      name === "create_document_version" ? { data: { id: "version", version_number: 9 }, error: null } : { data: true, error: null });
    const paragraphs = [{ op: "insert_after" as const, anchor: "Dos", text: "Nueva." }, { op: "delete" as const, paragraph: "Tres" }, { op: "delete" as const, paragraph: "x" }];
    const result = await runEditDocument({ db: { ...fake.db, rpc } as unknown as Db, documentId: "doc", userId: "actor", userEmail: "a@example.com", edits: [], paragraphs });
    expect(result).toMatchObject({
      ok: true,
      previous_version_id: "active", // what «Volver a la versión anterior» restores
      paragraph_errors: [{ index: 2, reason: "anchor not found" }],
    });
    expect(mocks.apply.mock.calls[0][2]).toMatchObject({ paragraphs });
    expect(fake.calls.find((c) => c.table === "document_edits")?.payload).toEqual([
      expect.objectContaining({ change_id: "para-0-1", ins_w_id: "1002", del_w_id: null, inserted_text: "Nueva." }),
      expect.objectContaining({ change_id: "para-1-1", del_w_id: "1006", ins_w_id: null, deleted_text: "Tres." }),
    ]);
  });

  it("writes a version for comments alone: no change rows, the comments reach the op, and refused ones come back with their reason", async () => {
    mocks.apply.mockResolvedValue({
      bytes: Buffer.from("edited"),
      changes: [],
      errors: [],
      formats: [],
      formatErrors: [],
      comments: [{ index: 0, anchor: "Dos beta", text: "Confirmar.", author: "Author (LiTT)" }],
      commentErrors: [{ index: 1, reason: "anchor not found: \"nada\"." }],
    });
    const fake = newVersionDb({ noEdits: true });
    const comments = [{ anchor: "Dos beta", text: "Confirmar." }, { anchor: "nada", text: "x" }];
    const result = await runEditDocument({ db: fake.db, documentId: "doc", userId: "actor", userEmail: "actor@example.com", edits: [], comments });
    expect(result).toMatchObject({
      ok: true,
      annotations: [],
      comments: [{ index: 0, author: "Author (LiTT)" }],
      comment_errors: [{ index: 1, reason: expect.stringMatching(/not found/) }],
    });
    expect(mocks.apply.mock.calls[0][2]).toMatchObject({ author: "Author", comments });
    expect(mocks.room).toHaveBeenCalled();
    expect(fake.calls.some((call) => call.table === "document_edits")).toBe(false);
    fake.done();
  });

  it("writes nothing when every comment is refused, and says why", async () => {
    mocks.apply.mockResolvedValue({ bytes: Buffer.from("same"), changes: [], errors: [], formats: [], formatErrors: [], comments: [], commentErrors: [{ index: 0, reason: "anchor is ambiguous (2 paragraphs contain \"a\")." }] });
    const fake = scriptedDb(initial());
    const result = await runEditDocument({ db: fake.db, documentId: "doc", userId: "actor", edits: [], comments: [{ anchor: "a", text: "x" }] });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/ambiguous/) });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("keeps naming the version from before the turn when later edits of the turn reuse the turn's version", async () => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([...beforeStoring(), { table: "documents", data: null }, { table: "document_versions", op: "update", data: { id: "reused" } }, { table: "document_edits", op: "insert", data: [editRow] }, ...UNSEALED_RELEASE]);
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    const result = await run({ ...fake.db, rpc } as unknown as Db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn", previousVersionId: "before-the-turn" } as never);
    expect(result).toMatchObject({ ok: true, version_id: "reused", previous_version_id: "before-the-turn" });
  });

  it("writes nothing when the op applies no change and no format, and says why", async () => {
    mocks.apply.mockResolvedValue({ bytes: Buffer.from("same"), changes: [], errors: [], formats: [], formatErrors: [{ index: 0, reason: "paragraph not found" }] });
    const fake = scriptedDb(initial());
    const result = await runEditDocument({ db: fake.db, documentId: "doc", userId: "actor", edits: [], formats: [{ paragraph: "x", bold: true }] });
    expect(result).toEqual({ ok: false, error: "paragraph not found" });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(mocks.room).not.toHaveBeenCalled();
  });

  it("answers a parser limit or failure with a refusal, never with the bytes of the document or a thrown error", async () => {
    mocks.apply.mockRejectedValue(new ExtractionLimitError("too big"));
    const fake = scriptedDb(initial());
    expect(await run(fake.db)).toEqual({ ok: false, error: "The document is too large to edit here." });
    mocks.apply.mockRejectedValue(new Error("boom"));
    const fake2 = scriptedDb(initial());
    expect(await run(fake2.db)).toEqual({ ok: false, error: "The document could not be edited." });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });
  const heldSeal = [{ table: "documents", data: { org_id: "org" } }];
  it.each([
    ["a pasante", "held under another pasante", heldSeal, SEALED_BASE, false, true],
    ["a lawyer", "held under a pasante", heldSeal, SEALED_BASE, false, true],
    ["a pasante", "sealed and approved", pasanteSeal, SEALED_BASE, true, true],
    ["a lawyer", "sealed and approved", lawyerSeal, SEALED_BASE, true, false],
    ["a pasante", "never sealed", pasanteSeal, null, false, true],
    ["a lawyer", "never sealed", lawyerSeal, null, false, false],
  ])("a first edit by %s of a version %s gives a version held or not as its seal says", async (_who, _from, seal, base, baseApproved, held) => {
    const fake = newVersionDb({ seal, base, baseApproved, release: held ? SEALED_RELEASE : UNSEALED_RELEASE });
    expect(await run(fake.db)).toMatchObject({ ok: true, training_held: held });
    const version = fake.rpc.mock.calls[0][1].p_version as Record<string, unknown>;
    expect(version.base_version_id).toBe("active");
    if (!held) expect(version).not.toHaveProperty("training_stage");
    else
      expect(version).toMatchObject(
        base && !baseApproved ? base : { training_author_user_id: "actor", training_stage: "pasante" },
      );
    fake.done();
  });
  it.each([
    ["a pasante", pasanteSeal, true],
    ["a lawyer", lawyerSeal, false],
  ])("seals a reused same-turn version for %s only", async (_who, seal, sealed) => {
    mocks.active.mockResolvedValue({ id: "reused", filename: "Renamed.docx", storage_path: "same-turn" });
    const fake = scriptedDb([
      ...beforeStoring(),
      ...seal,
      { table: "document_versions", op: "update", data: { id: "reused" } },
      { table: "document_edits", op: "insert", data: [editRow] },
      ...(sealed ? SEALED_RELEASE : UNSEALED_RELEASE),
    ]);
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    expect(await run({ ...fake.db, rpc } as unknown as Db, { versionId: "reused", versionNumber: 7, storagePath: "same-turn" })).toMatchObject({ ok: true, training_held: sealed });
    const payload = fake.calls.find((call) => call.op === "update")!.payload as Record<string, unknown>;
    if (sealed) expect(payload).toMatchObject({ training_author_user_id: "actor", training_stage: "pasante" });
    else {
      expect(payload).not.toHaveProperty("training_author_user_id");
      expect(payload).not.toHaveProperty("training_stage");
    }
    fake.done();
  });
});
