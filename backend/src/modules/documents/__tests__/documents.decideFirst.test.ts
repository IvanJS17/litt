// A change made on the words of a pending insertion is accepted after it, or together with it: the web
// card and the set decision, on a synthetic Word file through the real engine.

import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";

const storage = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  deleteFileBestEffort: vi.fn(),
  versionStorageKey: (_user: string, _doc: string, slug: string) => `new/${slug}.docx`,
  assertStorageConfigured: vi.fn(),
}));
// Not about file names: the workspace uses the included convention.
vi.mock("../../../lib/downloadNamingStore", () => ({
    resolveDownloadNaming: async () => ({ elements: ["document", "version"], separator: "_", date: "DDMMYYYY" }),
}));
vi.mock("../../../lib/storage", () => ({ ...storage, extractedTextKey: (id: string) => `extracted-text/${id}.txt` }));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: vi.fn(),
}));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueStorageCleanup: vi.fn(), requestDocumentCleanupDelivery: vi.fn() }));
vi.mock("../../../lib/access", () => ({ ensureDocAccess: vi.fn(async () => ({ ok: true, projectRole: "owner" })) }));
vi.mock("../../../lib/permissions", () => ({ can: () => true }));
vi.mock("../../../lib/downloadTokens", () => ({ buildDownloadUrl: () => "https://example.test/download" }));
vi.mock("../../../lib/documentVersions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadActiveVersion: vi.fn(async () => ({ id: "v1", storage_path: "docs/v1.docx", filename: "Clausula.docx", file_type: "docx", version_number: 2, source: "assistant_edit" })),
}));

import { applyTrackedEdits } from "../../../lib/docxEditClient";
import { resolveChanges } from "../documents.editResolution";
import { resolveEdit } from "../documents.edits";

const by = { id: "doc-1", current_version_id: "v1", user_id: "user-1", project_id: null, org_id: null, skill_id: null };

/** «300» becomes «350» (first), and «350» becomes «360» (later), made on the first. */
async function proposals() {
  const zip = new JSZip();
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packaged = "http://schemas.openxmlformats.org/package/2006";
  zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="${packaged}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="${packaged}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>El anticipo es de 300 pesos.</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
  let bytes = await zip.generateAsync({ type: "nodebuffer" });
  const rows = [];
  for (const [id, find, replace] of [["first", "300", "350"], ["later", "350", "360"]]) {
    const done = await applyTrackedEdits(bytes, [{ find, replace, context_before: "de ", context_after: " pesos" }], { author: "Ana Prueba" });
    expect(done.errors).toEqual([]);
    bytes = done.bytes;
    rows.push({ id, document_id: "doc-1", change_id: id, del_w_id: done.changes[0].delId ?? null, ins_w_id: done.changes[0].insId ?? null, status: "pending" });
  }
  return { bytes, first: rows[0], later: rows[1] };
}

type Row = Awaited<ReturnType<typeof proposals>>["first"];

const pages = (...rows: Row[]) => [...(rows.length ? [{ table: "document_edits", data: rows }] : []), { table: "document_edits", data: [] }];
const written = (decided: number) => [
  { table: "document_versions", data: [{ id: "v1", training_stage: null, training_author_user_id: null, content_sha256: "h0" }] },
  { table: "documents", data: { org_id: null, project_id: null } },
  { rpc: "create_document_version", data: { id: "v2", version_number: 3 } },
  ...Array.from({ length: decided }, () => ({ table: "document_edits", op: "update" as const })),
  { table: "document_edits", data: [] },
  { table: "document_versions", data: { training_stage: null, content_sha256: "h" } },
];
const card = (row: Row, ...others: Row[]) => [{ table: "document_edits", data: row }, { table: "documents", data: by }, ...pages(...others)];
const plan = (rows: Row[], ...others: Row[]) => [{ table: "documents", data: by }, { table: "document_edits", data: rows }, ...pages(...others)];
const set = { documentId: "doc-1", userId: "user-1", expectedVersionId: "v1", via: "mcp" as const };

let made: Awaited<ReturnType<typeof proposals>>;
beforeEach(async () => {
  vi.clearAllMocks();
  made = await proposals();
  storage.downloadFile.mockResolvedValue(new Uint8Array(made.bytes).buffer);
});

describe("accepting a change made on a pending insertion", () => {
  it("is refused on the web card, with no new version and both changes still pending", async () => {
    const { first, later } = made;
    const fake = scriptedDb(card(later, first));

    expect(await resolveEdit("accept", "doc-1", "later", "user-1", undefined, fake.db)).toMatchObject({ ok: false, status: 409, code: "decide_first", edit_ids: ["first"] });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.op === "update" || c.op === "rpc")).toBe(false);
    fake.done();
  });

  it("is refused in the plan of a set decision too", async () => {
    const { first, later } = made;
    const fake = scriptedDb(plan([later], first));

    expect(await resolveChanges(fake.db, { ...set, mode: "accept", editIds: ["later"] })).toMatchObject({ ok: false, kind: "conflict", code: "decide_first" });
    expect(storage.uploadFile).not.toHaveBeenCalled();
    fake.done();
  });

  it("goes through once the insertion is accepted", async () => {
    const { first, later } = made;
    const before = scriptedDb([...card(first, later), ...written(1)]);
    expect((await resolveEdit("accept", "doc-1", "first", "user-1", undefined, before.db)).ok).toBe(true);
    storage.downloadFile.mockResolvedValue(new Uint8Array(storage.uploadFile.mock.calls[0][1]).buffer);
    const after = scriptedDb([...card(later), ...written(1)]);

    expect((await resolveEdit("accept", "doc-1", "later", "user-1", undefined, after.db)).ok).toBe(true);
    before.done();
    after.done();
  });

  it("goes through together with the insertion", async () => {
    const { first, later } = made;
    const fake = scriptedDb([...plan([first, later]), ...written(1)]);

    expect((await resolveChanges(fake.db, { ...set, mode: "accept", editIds: ["first", "later"] })).ok).toBe(true);
    fake.done();
  });

  it("can always be rejected", async () => {
    const { first, later } = made;
    const fake = scriptedDb([...card(later, first), ...written(1)]);

    expect((await resolveEdit("reject", "doc-1", "later", "user-1", undefined, fake.db)).ok).toBe(true);
    fake.done();
  });
});
