// «Volver a la versión anterior»: moving the current pointer of a document back to the version
// that was current before an assistant turn. Permission = content.edit; refused (nothing
// discarded) when the document was saved after the turn; deciding twice is not an error.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";
import type { ProjectRole } from "../../../lib/permissions";
const mocks = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock("../documents.access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../documents.access")>()),
  ensureDocumentAccess: mocks.access,
}));
import { DOCUMENT_EDITED_SINCE_CODE, NOT_AN_ASSISTANT_VERSION_CODE, PREVIOUS_VERSION_GONE_CODE, restorePreviousVersion } from "../documents.versions";

const params = { documentId: "doc", fromVersionId: "v2", restoreVersionId: "v1", userId: "u", userEmail: "u@example.test" };
const access = (role: ProjectRole, current: string | null = "v2") =>
  mocks.access.mockResolvedValue({ ok: true, isCreator: true, orgRole: null, projectRole: role, doc: { id: "doc", current_version_id: current } });
const versions = (over: Record<string, unknown> = {}) => ({
  table: "document_versions",
  data: [
    { id: "v1", version_number: 1, source: "upload", deleted_at: null },
    { id: "v2", version_number: 2, source: "assistant_edit", deleted_at: null, created_at: "2026-12-10T10:00:00Z", ...over },
  ],
});

beforeEach(() => vi.resetAllMocks());

describe("restorePreviousVersion", () => {
  it("activates the previous version from the turn's version and withdraws the turn's pending changes", async () => {
    access("editor");
    const { db, calls, done } = scriptedDb([versions(), { table: "document_edits", data: [{ created_at: "2026-12-10T10:00:00Z" }] }, { rpc: "activate_document_version", data: true }, { table: "document_edits", op: "update", data: [{ id: "e1" }, { id: "e2" }] }]);
    const out = await restorePreviousVersion(params, db);
    expect(out).toMatchObject({ ok: true, restored_version_id: "v1", already: false, edits_withdrawn: 2 });
    // the base named is the turn's version: it only moves if it is still current
    expect(calls[2].args).toEqual({ p_document_id: "doc", p_version_id: "v1", p_base_version_id: "v2" });
    // 563-4: the newest-edit read is scoped to this document AND this turn's version, newest first, one row
    expect(calls[1].filters).toEqual([
      ["eq", "document_id", "doc"],
      ["eq", "version_id", "v2"],
      ["order", "created_at", { ascending: false }],
      ["limit", 1],
    ]);
    expect(calls[3].payload).toMatchObject({ status: "rejected", resolved_by: "u", resolved_via: "web" });
    expect(calls[3].filters).toContainEqual(["eq", "document_id", "doc"]);
    expect(calls[3].filters).toContainEqual(["eq", "version_id", "v2"]);
    expect(calls[3].filters).toContainEqual(["eq", "status", "pending"]);
    done();
  });

  it("is refused for a viewer, and for a stranger", async () => {
    access("viewer");
    const viewer = await restorePreviousVersion(params, scriptedDb([]).db);
    expect(viewer).toMatchObject({ ok: false, status: 403 });
    mocks.access.mockResolvedValue({ ok: false });
    expect(await restorePreviousVersion(params, scriptedDb([]).db)).toMatchObject({ ok: false, status: 404 });
  });

  it("does NOT discard work saved after the turn: refused with document_edited_since, nothing written", async () => {
    access("editor", "v3");
    const { db, calls, done } = scriptedDb([versions()]);
    const out = await restorePreviousVersion(params, db);
    expect(out).toMatchObject({ ok: false, status: 409, code: DOCUMENT_EDITED_SINCE_CODE });
    expect(calls.map((c) => c.op)).toEqual(["select"]);
    done();
  });

  it("a race at activation (the pointer moved meanwhile) is the same refusal", async () => {
    access("editor");
    const { db } = scriptedDb([versions(), { table: "document_edits", data: [{ created_at: "2026-12-10T10:00:00Z" }] }, { rpc: "activate_document_version", error: { code: "P0001", message: "document_version_conflict" } }]);
    expect(await restorePreviousVersion(params, db)).toMatchObject({ ok: false, status: 409, code: DOCUMENT_EDITED_SINCE_CODE });
  });

  it("deciding twice is not an error", async () => {
    access("editor", "v1");
    const { db, calls } = scriptedDb([versions()]);
    expect(await restorePreviousVersion(params, db)).toMatchObject({ ok: true, already: true, edits_withdrawn: 0 });
    expect(calls).toHaveLength(1);
  });

  it("only a version the assistant wrote can be undone this way", async () => {
    access("editor");
    expect(await restorePreviousVersion(params, scriptedDb([versions({ source: "user_edit" })]).db)).toMatchObject({ ok: false, status: 422, code: NOT_AN_ASSISTANT_VERSION_CODE });
  });

  it("the previous version must still exist and be older", async () => {
    access("editor");
    const gone = scriptedDb([{ table: "document_versions", data: [{ id: "v2", version_number: 2, source: "assistant_edit", deleted_at: null }] }]);
    expect(await restorePreviousVersion(params, gone.db)).toMatchObject({ ok: false, code: PREVIOUS_VERSION_GONE_CODE });
    const newer = scriptedDb([{ table: "document_versions", data: [{ id: "v1", version_number: 3, source: "upload", deleted_at: null }, { id: "v2", version_number: 2, source: "assistant_edit", deleted_at: null }] }]);
    expect(await restorePreviousVersion(params, newer.db)).toMatchObject({ ok: false, code: PREVIOUS_VERSION_GONE_CODE });
  });
  it("a turn's version replaced in place (row re-stamped after the turn's last edit) is the same refusal; nothing is discarded", async () => {
    access("editor");
    const replaced = versions({ created_at: "2026-12-10T11:00:00Z" });
    const { db, calls, done } = scriptedDb([replaced, { table: "document_edits", data: [{ created_at: "2026-12-10T10:00:00Z" }] }]);
    expect(await restorePreviousVersion(params, db)).toMatchObject({ ok: false, status: 409, code: DOCUMENT_EDITED_SINCE_CODE });
    expect(calls.map((c) => c.op)).toEqual(["select", "select"]);
    done();
  });

  it("a version written by the turn itself (created before its edits) is not mistaken for a replacement", async () => {
    access("editor");
    const { db } = scriptedDb([versions({ created_at: "2026-12-10T10:00:00Z" }), { table: "document_edits", data: [{ created_at: "2026-12-10T10:00:00Z" }] }, { rpc: "activate_document_version", data: true }, { table: "document_edits", op: "update", data: [] }]);
    expect(await restorePreviousVersion(params, db)).toMatchObject({ ok: true, already: false });
  });
});
