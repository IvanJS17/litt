import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";
import { ExtractionBusyError, ExtractionLimitError } from "../../../lib/extraction/limits";

const storage = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  deleteFileBestEffort: vi.fn(),
  versionStorageKey: (_user: string, _doc: string, slug: string) => `new/${slug}.docx`,
  assertStorageConfigured: vi.fn(),
}));
const docx = vi.hoisted(() => ({ resolveTrackedChange: vi.fn() }));
const access = vi.hoisted(() => ({ ensureDocAccess: vi.fn() }));
const reading = vi.hoisted(() => ({ readAroundBytes: vi.fn(), reportError: vi.fn() }));
// Not about file names: the workspace uses the included convention.
vi.mock("../../../lib/downloadNamingStore", () => ({
    resolveDownloadNaming: async () => ({ elements: ["document", "version"], separator: "_", date: "DDMMYYYY" }),
}));
vi.mock("../../../lib/docxEditClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/docxEditClient")>()),
  readAroundBytes: reading.readAroundBytes,
}));
// Counted, and still written: other cases read the report line.
vi.mock("../../../lib/observability/report", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../lib/observability/report")>();
  reading.reportError.mockImplementation(original.reportError);
  return { ...original, reportError: reading.reportError };
});
const perm = vi.hoisted(() => ({ can: vi.fn(() => true) }));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: vi.fn(),
}));
vi.mock("../../../lib/storage", () => ({ ...storage, extractedTextKey: (id: string) => `extracted-text/${id}.txt` }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueStorageCleanup: vi.fn(), requestDocumentCleanupDelivery: vi.fn() }));
vi.mock("../../../lib/docxTrackedChanges", () => docx);
vi.mock("../../../lib/access", () => access);
vi.mock("../../../lib/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/permissions")>()),
  can: perm.can,
}));
vi.mock("../../../lib/downloadTokens", () => ({ buildDownloadUrl: () => "https://example.test/download" }));
vi.mock("../../../lib/documentVersions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadActiveVersion: vi.fn(async () => ({
    id: "v1",
    storage_path: "docs/v1.docx",
    filename: "Contrato.docx",
    file_type: "docx",
    version_number: 4,
    source: "assistant_edit",
  })),
}));

import { listPendingChanges, resolveChanges, MAX_CHANGES_PER_DECISION } from "../documents.editResolution";
import { resolveEdit } from "../documents.edits";

const DOC = { id: "doc-1", current_version_id: "v1", user_id: "user-1", project_id: null, org_id: null, skill_id: null };
const ROWS = [
  { id: "e1", del_w_id: "d1", ins_w_id: "i1", status: "pending" },
  { id: "e2", del_w_id: null, ins_w_id: "i2", status: "pending" },
];
const base = { documentId: "doc-1", userId: "user-1", userEmail: "u@example.test", expectedVersionId: "v1", via: "mcp" as const };

afterEach(() => vi.clearAllMocks());

function arrange() {
  storage.downloadFile.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
  storage.uploadFile.mockResolvedValue(undefined);
  // Every id of every change is decided in ONE pass over the file; the op says which ids it found.
  docx.resolveTrackedChange.mockReset();
  docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([5, 5, 5, 5]), found: true, foundIds: ["d1", "i1", "i2"] });
  access.ensureDocAccess.mockResolvedValue({ ok: true, projectRole: "editor" });
  perm.can.mockReturnValue(true);
}
const readTarget = [
  { table: "documents", data: DOC },
  { table: "document_edits", data: ROWS },
  // The document's other pending changes, whose marks the file is resolved around.
  { table: "document_edits", data: [] },
] as const;
const newVersion = (error?: unknown) => [
  { table: "document_versions", data: [{ id: "v1", training_stage: null, training_author_user_id: null, content_sha256: "h0" }] },
  { table: "documents", data: { org_id: null, project_id: null } },
  { rpc: "create_document_version", data: error ? null : { id: "v2", version_number: 5 }, ...(error ? { error } : {}) },
] as const;
const recorded = [
  { table: "document_edits", op: "update" },
  { table: "document_edits", data: [] },
  { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
] as const;

describe("listing the pending changes", () => {
  it("returns them oldest first with the version they are on and whether the person may decide them", async () => {
    arrange();
    const fake = scriptedDb([
      { table: "documents", data: DOC },
      { table: "document_edits", data: [{ id: "e1", change_id: "c1", deleted_text: "a", inserted_text: "b", context_before: null, context_after: "x" }] },
    ]);
    const result = await listPendingChanges(fake.db, { documentId: "doc-1", userId: "user-1" });
    expect(result).toEqual({
      ok: true,
      data: {
        version_id: "v1",
        version_number: 4,
        filename: "Contrato.docx",
        file_type: "docx",
        can_edit: true,
        can_resolve: true,
        changes: [{ edit_id: "e1", change_id: "c1", deleted_text: "a", inserted_text: "b", context_before: "", context_after: "x", reason: "" }],
        total: 1,
      },
    });
    const query = fake.calls.find((c) => c.table === "document_edits")!;
    expect(query.filters).toEqual(expect.arrayContaining([["eq", "document_id", "doc-1"], ["eq", "status", "pending"]]));
    fake.done();
  });

  it("refuses a page position of the wrong shape without querying the changes", async () => {
    arrange();
    const fake = scriptedDb([{ table: "documents", data: DOC }]);

    const listed = await listPendingChanges(fake.db, { ...base, after: { createdAt: "2026-11-05T10:00:00Z", id: "e1),status.neq.pending" } });

    expect(listed).toMatchObject({ ok: false, kind: "validation", code: "invalid_cursor" });
    expect(fake.calls.map((call) => call.table)).toEqual(["documents"]);
  });

  it("tells a viewer they cannot decide, and a stranger that the document does not exist", async () => {
    arrange();
    perm.can.mockReturnValue(false);
    const viewer = scriptedDb([{ table: "documents", data: DOC }, { table: "document_edits", data: [] }]);
    expect(await listPendingChanges(viewer.db, { documentId: "doc-1", userId: "user-2" })).toMatchObject({ ok: true, data: { can_edit: false, can_resolve: false } });
    access.ensureDocAccess.mockResolvedValue({ ok: false });
    const stranger = scriptedDb([{ table: "documents", data: DOC }]);
    expect(await listPendingChanges(stranger.db, { documentId: "doc-1", userId: "user-3" })).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("the text around the pending changes", () => {
  const rows = ROWS.map((r, i) => ({ ...r, change_id: `c${i}`, deleted_text: "300", inserted_text: "500", context_before: "lo que dijo quien propuso ", context_after: "", reason: null, created_at: `2026-11-05T10:00:0${i}Z` }));
  const list = async (around?: number) => {
    access.ensureDocAccess.mockResolvedValue({ ok: true, projectRole: "editor" });
    const fake = scriptedDb([{ table: "documents", data: DOC }, { table: "document_edits", data: rows }]);
    const listed = await listPendingChanges(fake.db, { documentId: "doc-1", userId: "user-1", ...(around ? { around } : {}) });
    if (!listed.ok) throw new Error("not listed");
    return listed.data.changes;
  };

  it("is not read, and the file not downloaded, unless it is asked for", async () => {
    const changes = await list();

    expect(storage.downloadFile).not.toHaveBeenCalled();
    expect(reading.readAroundBytes).not.toHaveBeenCalled();
    expect(changes.map((c) => "around" in c)).toEqual([false, false]);
  });

  it("is read from one download, by the marks of each change, and no mark goes out", async () => {
    storage.downloadFile.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    reading.readAroundBytes.mockResolvedValue([{ before: "Alfa paga ", after: " pesos." }, null]);

    const changes = await list(160);

    expect(storage.downloadFile).toHaveBeenCalledTimes(1);
    expect(reading.readAroundBytes).toHaveBeenCalledWith(expect.any(Buffer), [["d1", "i1"], ["i2"]], 160);
    expect(changes.map((c) => c.around)).toEqual([{ before: "Alfa paga ", after: " pesos." }, null]);
    expect(JSON.stringify(changes)).not.toMatch(/w_id|"d1"|"i1"/);
  });

  it.each([
    ["the file cannot be downloaded", () => storage.downloadFile.mockRejectedValue(new Error("storage down")), 1],
    ["the file is not there", () => storage.downloadFile.mockResolvedValue(null), 1],
    ["the file cannot be read", () => { storage.downloadFile.mockResolvedValue(new Uint8Array([1]).buffer); reading.readAroundBytes.mockRejectedValue(new Error("not a zip")); }, 1],
    ["the file is too large", () => { storage.downloadFile.mockResolvedValue(new Uint8Array([1]).buffer); reading.readAroundBytes.mockRejectedValue(new ExtractionLimitError("memory")); }, 0],
    ["reading is busy", () => { storage.downloadFile.mockResolvedValue(new Uint8Array([1]).buffer); reading.readAroundBytes.mockRejectedValue(new ExtractionBusyError()); }, 0],
  ])("lists the changes without it when %s", async (_when, break_, reports) => {
    break_();

    const changes = await list(160);

    expect(changes.map((c) => c.around)).toEqual([null, null]);
    expect(reading.reportError).toHaveBeenCalledTimes(reports);
  });
});

describe("deciding several changes at once", () => {
  it("makes ONE new version from the current one with every change decided, records who and how on each, and keeps the old version", async () => {
    arrange();
    const fake = scriptedDb([...readTarget, ...newVersion(), ...recorded]);
    const result = await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] });
    expect(result).toEqual({
      ok: true,
      data: { from_version_id: "v1", version_id: "v2", version_number: 5, resolved_edit_ids: ["e1", "e2"], closed_edit_ids: [], remaining_pending: 0, training_held: false },
    });
    // Both changes were decided in ONE op call, with every id of both.
    expect(docx.resolveTrackedChange).toHaveBeenCalledTimes(1);
    expect([...docx.resolveTrackedChange.mock.calls[0][0]]).toEqual([1, 2, 3]);
    expect(docx.resolveTrackedChange.mock.calls[0].slice(1)).toEqual([["d1", "i1", "i2"], "accept", []]);
    // One object, one version on top of v1; no version row rewritten.
    expect(storage.uploadFile).toHaveBeenCalledOnce();
    expect([...new Uint8Array(storage.uploadFile.mock.calls[0][1])]).toEqual([5, 5, 5, 5]);
    const rpc = fake.calls.filter((c) => c.op === "rpc");
    expect(rpc).toHaveLength(1);
    expect(rpc[0].args).toMatchObject({ p_activate: true, p_version: expect.objectContaining({ base_version_id: "v1", source: "user_edit" }) });
    expect(fake.calls.filter((c) => c.table === "document_versions" && c.op === "update")).toHaveLength(0);
    // Every decided row records the person, the channel and the version made.
    const update = fake.calls.find((c) => c.table === "document_edits" && c.op === "update")!;
    expect(update.payload).toEqual({ status: "accepted", resolved_at: expect.any(String), resolved_by: "user-1", resolved_via: "mcp", resolved_version_id: "v2" });
    expect(update.filters).toEqual(expect.arrayContaining([["eq", "document_id", "doc-1"], ["eq", "status", "pending"], ["in", "id", ["e1", "e2"]]]));
    fake.done();
  });

  it("rejecting restores the original text the same way", async () => {
    arrange();
    const fake = scriptedDb([...readTarget, ...newVersion(), ...recorded]);
    expect((await resolveChanges(fake.db, { ...base, mode: "reject", via: "web", editIds: ["e1", "e2"] })).ok).toBe(true);
    expect(docx.resolveTrackedChange.mock.calls.map((c) => c[2])).toEqual(["reject"]);
    expect(fake.calls.find((c) => c.table === "document_edits" && c.op === "update")!.payload).toMatchObject({ status: "rejected", resolved_via: "web" });
    fake.done();
  });

  it("writes nothing when the document is no longer on the version the person was shown", async () => {
    arrange();
    const fake = scriptedDb([{ table: "documents", data: DOC }]);
    expect(await resolveChanges(fake.db, { ...base, expectedVersionId: "v0", mode: "accept", editIds: ["e1"] }))
      .toMatchObject({ ok: false, kind: "conflict", code: "document_version_conflict" });
    expect(storage.downloadFile).not.toHaveBeenCalled();
    expect(storage.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("asks to try again when the file's turn does not come, and writes nothing", async () => {
    arrange();
    docx.resolveTrackedChange.mockReset();
    docx.resolveTrackedChange.mockRejectedValue(new ExtractionBusyError());
    const fake = scriptedDb([...readTarget]);
    expect(await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).toMatchObject({ ok: false, kind: "unavailable" });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("writes nothing when a change was already decided or does not exist", async () => {
    arrange();
    const fake = scriptedDb([
      { table: "documents", data: DOC },
      { table: "document_edits", data: [ROWS[0], { ...ROWS[1], status: "accepted" }] },
    ]);
    expect(await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).toMatchObject({ ok: false, kind: "conflict", code: "changes_changed" });
    const missing = scriptedDb([{ table: "documents", data: DOC }, { table: "document_edits", data: [ROWS[0]] }]);
    expect(await resolveChanges(missing.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).toMatchObject({ ok: false, code: "changes_changed" });
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it("writes nothing when one of the changes is no longer in the file (it is not decided the way it was shown)", async () => {
    arrange();
    // The op found e1's ids and none of e2's: nothing is written (the shown change is not decided on a guess).
    docx.resolveTrackedChange.mockReset();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([4]), found: true, foundIds: ["d1", "i1"] });
    const fake = scriptedDb([...readTarget]);
    expect(await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).toMatchObject({ ok: false, code: "changes_changed" });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.op === "update" || c.op === "rpc")).toBe(false);
    fake.done();
  });

  it("a change whose ids are found in part (a paragraph's mark decides all of it) is decided; one with none found is not", async () => {
    arrange();
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([5]), found: true, foundIds: ["i1", "i2"] });
    const fake = scriptedDb([...readTarget, ...newVersion(), ...recorded]);
    expect((await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).ok).toBe(true);
    fake.done();
  });

  it("removes the object it stored, and records nothing, when the document moved on while it wrote", async () => {
    arrange();
    const fake = scriptedDb([...readTarget, ...newVersion({ message: "document_version_conflict" })]);
    expect(await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).toMatchObject({ ok: false, kind: "conflict", code: "document_version_conflict" });
    expect(storage.deleteFileBestEffort).toHaveBeenCalledWith(storage.uploadFile.mock.calls[0][0], "edit-resolution-conflict");
    expect(fake.calls.some((c) => c.table === "document_edits" && c.op === "update")).toBe(false);
    fake.done();
  });

  it("is refused to a viewer, and does not exist for someone who cannot open the document", async () => {
    arrange();
    perm.can.mockReturnValue(false);
    const viewer = scriptedDb([{ table: "documents", data: DOC }]);
    expect(await resolveChanges(viewer.db, { ...base, mode: "accept", editIds: ["e1"] })).toMatchObject({ ok: false, kind: "forbidden" });
    access.ensureDocAccess.mockResolvedValue({ ok: false });
    const stranger = scriptedDb([{ table: "documents", data: DOC }]);
    expect(await resolveChanges(stranger.db, { ...base, mode: "accept", editIds: ["e1"] })).toMatchObject({ ok: false, kind: "not_found" });
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  // The other pending changes of the document, and a decision that removed a paragraph or a row with their marks.
  const inside = { id: "e8", del_w_id: "d8", ins_w_id: "i8" };
  const across = { id: "e9", del_w_id: "d9", ins_w_id: "i9" };
  const removing = (removedIds: string[]) =>
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([5]), found: true, foundIds: ["d1", "i1", "i2"], removedIds });
  const down = { table: "document_edits", op: "update", error: { message: "down" } };
  // The pages of the other pending changes, read by key until an empty one.
  const pending = (...rows: object[]) => [{ table: "document_edits", data: rows }, { table: "document_edits", data: [] }];

  it("closes a change whose marks all left with what was removed, and keeps pending one with a mark still in the file", async () => {
    arrange();
    removing(["d8", "i8", "d9"]);
    const fake = scriptedDb([
      ...readTarget.slice(0, 2),
      ...pending(inside, across),
      ...newVersion(),
      { table: "document_edits", op: "update" },
      { table: "document_edits", op: "update" },
      ...recorded.slice(1),
    ]);
    const result = await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] });
    expect(result).toMatchObject({ ok: true, data: { closed_edit_ids: ["e8"] } });
    const [, closing] = fake.calls.filter((c) => c.table === "document_edits" && c.op === "update");
    expect(closing.filters).toEqual(expect.arrayContaining([["in", "id", ["e8"]]]));
    fake.done();
  });

  it("answers the decision, naming nothing closed, and reports it when closing fails, from a connection and from the web card", async () => {
    arrange();
    removing(["d8", "i8"]);
    const line = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reported = () => line.mock.calls.filter((call) => call[0] === "[report]" && String(call[1]).includes('"documents.close_removed_changes"')).length;
    const batch = scriptedDb([
      ...readTarget.slice(0, 2),
      ...pending(inside),
      ...newVersion(),
      { table: "document_edits", op: "update" },
      down,
      ...recorded.slice(1),
    ]);

    expect(await resolveChanges(batch.db, { ...base, mode: "accept", editIds: ["e1", "e2"] })).toMatchObject({ ok: true, data: { version_id: "v2", closed_edit_ids: [] } });
    expect(reported()).toBe(1);

    const card = scriptedDb([
      { table: "document_edits", data: { ...ROWS[0], document_id: "doc-1", change_id: "c1" } },
      { table: "documents", data: DOC },
      ...pending(inside),
      ...newVersion(),
      { table: "document_edits", op: "update" },
      down,
      ...recorded.slice(1),
    ]);

    expect(await resolveEdit("accept", "doc-1", "e1", "user-1", undefined, card.db)).toMatchObject({ ok: true, body: { version_id: "v2", remaining_pending: 0 } });
    expect(reported()).toBe(2);
    line.mockRestore();
    batch.done();
    card.done();
  });

  const madeOnIt = () =>
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([5]), found: true, foundIds: ["d1", "i1", "i2"], rejectedWithIds: ["d8", "i8"] });
  const reading = () => [...readTarget.slice(0, 2), ...pending(inside, across)];

  it.each([
    ["with nothing said about what else closes", undefined],
    ["with exactly what the person was shown", ["e8"]],
  ])("closes the changes made on a rejected insertion, %s", async (_how, expectedClosedEditIds) => {
    arrange();
    madeOnIt();
    const fake = scriptedDb([...reading(), ...newVersion(), { table: "document_edits", op: "update" }, { table: "document_edits", op: "update" }, ...recorded.slice(1)]);

    const result = await resolveChanges(fake.db, { ...base, mode: "reject", editIds: ["e1", "e2"], expectedClosedEditIds });

    expect(result).toMatchObject({ ok: true, data: { resolved_edit_ids: ["e1", "e2"], closed_edit_ids: ["e8"] } });
    expect(docx.resolveTrackedChange.mock.calls[0][3]).toEqual([["d8", "i8"], ["d9", "i9"]]);
    fake.done();
  });

  it.each([
    ["something the person was not shown", []],
    ["not what the person was shown", ["e9"]],
    ["less than the person was shown", ["e8", "e9"]],
  ])("writes nothing when the decision would also close %s", async (_how, expectedClosedEditIds) => {
    arrange();
    madeOnIt();
    const fake = scriptedDb(reading());

    const result = await resolveChanges(fake.db, { ...base, mode: "reject", editIds: ["e1", "e2"], expectedClosedEditIds });

    expect(result).toMatchObject({ ok: false, kind: "conflict", code: "changes_changed" });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.op === "update" || c.op === "rpc")).toBe(false);
    fake.done();
  });

  const waiting = () =>
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([5]), found: true, foundIds: ["d1", "i1", "i2"], madeOnPendingIds: ["d8", "i8"] });

  it("is refused with decide_first, naming the changes to decide first, and writes nothing", async () => {
    arrange();
    waiting();
    const fake = scriptedDb(reading());

    const refused = await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] });

    expect(refused).toEqual({
      ok: false,
      kind: "conflict",
      code: "decide_first",
      detail: "These changes were made on the text of 1 change(s) still pending: e8. Nothing was written.",
      edit_ids: ["e8"],
    });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.op === "update" || c.op === "rpc")).toBe(false);
    fake.done();
  });

  it("names at most twenty of the changes to decide first, and counts them all", async () => {
    arrange();
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `w${i + 10}`, del_w_id: null, ins_w_id: `n${i}` }));
    docx.resolveTrackedChange.mockResolvedValue({ bytes: new Uint8Array([5]), found: true, foundIds: ["d1", "i1", "i2"], madeOnPendingIds: many.map((row) => row.ins_w_id) });
    const fake = scriptedDb([...readTarget.slice(0, 2), ...pending(...many)]);

    const refused = await resolveChanges(fake.db, { ...base, mode: "accept", editIds: ["e1", "e2"] });

    expect(refused).toMatchObject({ code: "decide_first", detail: expect.stringContaining("21 change(s)") });
    expect(!refused.ok && "detail" in refused && refused.detail).toContain("w29, and more.");
    expect(!refused.ok && "detail" in refused && refused.detail).not.toContain("w30");
  });

  it("decides at least one and at most MAX_CHANGES_PER_DECISION changes", async () => {
    const fake = scriptedDb([]);
    expect(await resolveChanges(fake.db, { ...base, mode: "accept", editIds: [] })).toMatchObject({ ok: false, kind: "validation" });
    const many = Array.from({ length: MAX_CHANGES_PER_DECISION + 1 }, (_, i) => `e${i}`);
    expect(await resolveChanges(fake.db, { ...base, mode: "accept", editIds: many })).toMatchObject({ ok: false, kind: "validation" });
  });
});

describe("a connected application withdrawing what it proposed", () => {
  const MINE = "grant-1";
  const mine = ROWS.map((row) => ({ ...row, origin_grant_id: MINE }));
  const withdrawal = { ...base, mode: "reject" as const, via: "mcp_withdrawal" as const, editIds: ["e1", "e2"], withdrawingGrantId: MINE };
  const pending = (...rows: object[]) => [{ table: "document_edits", data: rows }, { table: "document_edits", data: [] }];
  const target = (rows: object[], ...others: object[]) => [
    { table: "documents", data: DOC },
    { table: "document_edits", data: rows },
    ...(others.length ? pending(...others) : [{ table: "document_edits", data: [] }]),
  ];
  const nothingWritten = (fake: ReturnType<typeof scriptedDb>) => {
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.op === "update" || c.op === "rpc")).toBe(false);
  };

  it("only rejects, and only what this connection proposed", async () => {
    arrange();
    expect(await resolveChanges(scriptedDb([]).db, { ...withdrawal, mode: "accept" })).toMatchObject({ ok: false, kind: "validation" });
    for (const other of ["grant-2", null]) {
      const fake = scriptedDb([{ table: "documents", data: DOC }, { table: "document_edits", data: [mine[0], { ...mine[1], origin_grant_id: other }] }]);
      expect(await resolveChanges(fake.db, withdrawal)).toMatchObject({ ok: false, kind: "conflict", code: "not_your_change" });
      nothingWritten(fake);
    }
  });

  // A later change made on the words being taken back: the engine rejects it along with them.
  const later = { id: "e7", del_w_id: "d7", ins_w_id: "i7" };
  const cascading = () => {
    docx.resolveTrackedChange.mockReset();
    docx.resolveTrackedChange
      .mockResolvedValueOnce({ bytes: new Uint8Array([5]), found: true, foundIds: ["d1", "i1", "i2"], rejectedWithIds: ["d7", "i7"] })
      // Before and after: one of its ids is still somewhere in the file, so comparing them does not see it.
      .mockResolvedValue({ bytes: new Uint8Array([5]), found: true, foundIds: ["i7"] });
  };

  it.each([
    ["another's", "grant-2", "would_close_other_changes"],
    ["its own", MINE, "withdraw_together"],
  ])("writes nothing when a later change of %s would be rejected with what it takes back", async (_who, grant, code) => {
    arrange();
    cascading();
    const fake = scriptedDb(target(mine, { ...later, origin_grant_id: grant }));

    const refused = await resolveChanges(fake.db, withdrawal);

    expect(refused).toMatchObject({ ok: false, kind: "conflict", code });
    if (grant === MINE) expect(!refused.ok && "detail" in refused && refused.detail).toContain("e7");
    nothingWritten(fake);
    fake.done();
  });

  // The other pending change's mark is in the file before, and not in the result.
  const inside = { id: "e8", del_w_id: "d8", ins_w_id: null };
  const losing = () =>
    docx.resolveTrackedChange
      .mockResolvedValueOnce({ bytes: new Uint8Array([5]), found: true, foundIds: ["d1", "i1", "i2"], removedIds: [] })
      .mockResolvedValueOnce({ bytes: new Uint8Array([6]), found: true, foundIds: ["d8"], removedIds: [] })
      .mockResolvedValueOnce({ bytes: new Uint8Array([5]), found: false, foundIds: [], removedIds: [] });

  it("writes nothing when another's pending change would leave the file with it", async () => {
    arrange();
    losing();
    const fake = scriptedDb(target(mine, { ...inside, origin_grant_id: "grant-2" }));
    expect(await resolveChanges(fake.db, withdrawal)).toMatchObject({ ok: false, kind: "conflict", code: "would_close_other_changes" });
    nothingWritten(fake);
  });

  it("closes its own change that left with it, and counts what stays pending", async () => {
    arrange();
    losing();
    const fake = scriptedDb([
      ...target(mine, { ...inside, origin_grant_id: MINE }),
      ...newVersion(),
      { table: "document_edits", op: "update" },
      { table: "document_edits", op: "update" },
      { table: "document_edits", data: [] },
      { table: "document_edits", data: [] },
      recorded[2],
    ]);
    expect(await resolveChanges(fake.db, withdrawal)).toMatchObject({
      ok: true,
      data: { resolved_edit_ids: ["e1", "e2"], closed_edit_ids: ["e8"], remaining_pending: 0, remaining_own_pending: 0 },
    });
    const updates = fake.calls.filter((c) => c.table === "document_edits" && c.op === "update");
    expect(updates.map((c) => c.payload)).toEqual([
      expect.objectContaining({ status: "rejected", resolved_via: "mcp_withdrawal", resolved_by: "user-1" }),
      expect.objectContaining({ status: "rejected", resolved_via: "mcp_withdrawal", resolved_by: "user-1" }),
    ]);
    fake.done();
  });
});
