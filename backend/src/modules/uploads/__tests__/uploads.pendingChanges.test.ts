import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Document, Packer, Paragraph, TextRun } from "docx";
import JSZip from "jszip";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A file from outside uploaded over changes LiTT proposed that are still to
// decide: what the worker's write carries to the database, and what the upload
// answers. The Word files and the search are the real ones.
const mocks = vi.hoisted(() => ({
  stored: new Map<string, Buffer>(),
  sealed: Buffer.alloc(0) as Buffer,
  download: vi.fn(),
  search: vi.fn(),
}));

vi.mock("../../../lib/storage", async (original) => ({
  ...(await original<typeof import("../../../lib/storage")>()),
  downloadFile: mocks.download,
  createFileReadStream: () => Readable.from([mocks.sealed]),
  copyFile: vi.fn(async () => undefined),
  uploadFileFromPath: vi.fn(async () => undefined),
  deleteFileBestEffort: vi.fn(async () => undefined),
  deleteFilesBestEffort: vi.fn(async () => undefined),
}));
vi.mock("../../../lib/docxEditClient", async (original) => {
  const actual = await original<typeof import("../../../lib/docxEditClient")>();
  mocks.search.mockImplementation(actual.refindChangesBytes);
  return { ...actual, refindChangesBytes: mocks.search };
});
vi.mock("../../../lib/convert", async (original) => ({
  ...(await original<typeof import("../../../lib/convert")>()),
  officeFileToPdf: vi.fn(async () => "/tmp/converted.pdf"),
}));
vi.mock("../../documents/documents.indexing", () => ({ processDocumentTextInline: vi.fn(async () => undefined) }));
vi.mock("../../../lib/access", async (original) => ({
  ...(await original<typeof import("../../../lib/access")>()),
  accountErasureRequested: async () => false,
}));
vi.mock("../../../lib/confirmedEmail", () => ({ currentConfirmedEmail: async () => "owner@example.com" }));
vi.mock("../uploads.access", () => ({ sessionDestinationWritable: async () => ({ ok: true }) }));

import { applyTrackedEdits } from "../../../lib/docxEditClient";
import { stopExtractionProcess } from "../../../lib/extraction/isolated";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import { processUploadFile } from "../uploads.processing";

const DOC = "66666666-6666-4666-8666-666666666666";
const V1 = "55555555-5555-4555-8555-555555555555";
const UPLOADED = "33333333-3333-4333-8333-333333333333";
const USER = "44444444-4444-4444-8444-444444444444";

/** The current file with two proposals by LiTT, and the file another program saved: new numbers, the second one accepted. */
let previous: Buffer;
let outside: Buffer;
let proposed: { delId?: string; insId?: string }[];

beforeAll(async () => {
  const paragraph = (text: string) => new Paragraph({ children: [new TextRun(text)] });
  const base = await Packer.toBuffer(new Document({
    sections: [{ children: [paragraph("La Parte A paga la renta."), paragraph("El plazo es de 10 meses.")] }],
  }));
  const done = await applyTrackedEdits(base, [
    { find: "Parte A", replace: "Parte B", context_before: "La ", context_after: " paga" },
    { find: "10", replace: "12", context_before: "es de ", context_after: " meses" },
  ], { author: "Persona Alfa" });
  previous = Buffer.from(done.bytes);
  proposed = done.changes;
  const zip = await JSZip.loadAsync(previous);
  let xml = await zip.file("word/document.xml")!.async("string");
  const [, second] = proposed;
  xml = xml
    .replace(new RegExp(`<w:del [^>]*w:id="${second.delId}"[^>]*>.*?</w:del>`, "s"), "")
    .replace(new RegExp(`<w:ins [^>]*w:id="${second.insId}"[^>]*>(.*?)</w:ins>`, "s"), "$1")
    .replace(/(<w:(?:ins|del) [^>]*w:id=")(\d+)"/g, (_all, start: string, id: string) => `${start}${Number(id) + 40}"`);
  zip.file("word/document.xml", xml);
  outside = await zip.generateAsync({ type: "nodebuffer" });
});

let temp: string;
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "mike-upload-pending-"));
  process.env.UPLOAD_PROCESSING_TEMP_DIR = temp;
  mocks.sealed = outside;
  mocks.download.mockReset().mockImplementation(async (path: string) => {
    const bytes = mocks.stored.get(path);
    return bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : null;
  });
  mocks.search.mockClear();
  mocks.stored.set("test/v1.docx", previous);
});
afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
  delete process.env.UPLOAD_PROCESSING_TEMP_DIR;
});
afterAll(stopExtractionProcess);

const pending = (id: string, at: number): Row => ({
  id, document_id: DOC, version_id: V1, status: "pending",
  del_w_id: proposed[at].delId ?? null, ins_w_id: proposed[at].insId ?? null,
});

/** The tables, and the write functions answering as the database does without applying anything twice. */
function world(edits: Row[] = [pending("uno", 0), pending("dos", 1)], answer?: unknown) {
  const writes: { name: string; args: Record<string, any> }[] = [];
  const answered = (name: string) => (args: Record<string, unknown>) => {
    writes.push({ name, args });
    const version = { id: UPLOADED, version_number: 2, ...(args.p_version as object | undefined), ...(args.p_patch as object | undefined) };
    const changes = args.p_changes as { found: unknown[]; gone: unknown[] } | undefined;
    if (!name.endsWith("_over_pending_changes")) return version;
    return answer ?? { version, changes_found: changes!.found.length, changes_gone: changes!.gone.length };
  };
  const names = [
    "create_document_version",
    "create_document_version_over_pending_changes",
    "replace_document_version_over_pending_changes",
  ];
  const built = memoryDb(
    {
      documents: [{ id: DOC, user_id: USER, org_id: null, project_id: null, current_version_id: V1 }],
      document_versions: [{ id: V1, document_id: DOC, storage_path: "test/v1.docx", file_type: "docx", size_bytes: previous.length, filename: "Contrato.docx", version_number: 1, deleted_at: null }],
      document_edits: edits,
    },
    Object.fromEntries(names.map((name) => [name, answered(name)])),
  );
  const rows = () => JSON.stringify(built.tables.document_edits);
  return { ...built, writes, rows };
}

const session = (over: Record<string, unknown> = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  user_id: USER,
  user_email: "owner@example.com",
  purpose: "document_version_create" as const,
  destination: { document_id: DOC } as Record<string, unknown>,
  status: "processing",
  ...over,
});
const file = (type = "docx") => ({
  id: "22222222-2222-4222-8222-222222222222",
  session_id: "11111111-1111-4111-8111-111111111111",
  resource_id: UPLOADED,
  client_id: "client-1",
  filename: `Contrato.${type}`,
  file_type: type,
  content_type: "application/octet-stream",
  expected_size_bytes: mocks.sealed.length,
  sealed_storage_path: "upload-sessions/sealed",
  target_folder_id: null,
  status: "uploaded",
  error_code: null,
  document_created_at: null as string | null,
});

describe("a new version uploaded over pending changes", () => {
  it("writes with the new version what the search found, and answers the two counts", async () => {
    const w = world();

    const result = await processUploadFile(w.db, session(), file());

    expect(w.writes.map((write) => write.name)).toEqual(["create_document_version_over_pending_changes"]);
    expect(w.writes[0].args.p_changes).toEqual({
      current_version_id: V1,
      current_storage_path: "test/v1.docx",
      pending_ids: ["dos", "uno"],
      found: [{ id: "uno", del_w_id: String(Number(proposed[0].delId) + 40), ins_w_id: String(Number(proposed[0].insId) + 40) }],
      gone: ["dos"],
    });
    expect(result).toMatchObject({ id: UPLOADED, changes_found: 1, changes_gone: 1 });
  });

  it("downloads and opens nothing, and says no counts, when no change is still to decide", async () => {
    const w = world([{ ...pending("uno", 0), status: "accepted" }]);

    const result = await processUploadFile(w.db, session(), file());

    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(w.writes.map((write) => write.name)).toEqual(["create_document_version"]);
    expect(result).not.toHaveProperty("changes_found");
    expect(result).not.toHaveProperty("changes_gone");
  });

  it("leaves the changes as they were on a save of the web editor", async () => {
    const w = world();
    const before = w.rows();

    await processUploadFile(w.db, session({ destination: { document_id: DOC, base_version_id: V1 } }), file());

    expect(mocks.search).not.toHaveBeenCalled();
    expect(w.writes.map((write) => write.name)).toEqual(["create_document_version"]);
    expect(w.rows()).toBe(before);
  });

  it("closes every change when the new file is not a Word file", async () => {
    mocks.sealed = Buffer.from("%PDF-1.7\n");
    const w = world();

    const result = await processUploadFile(w.db, session(), file("pdf"));

    expect(mocks.search).not.toHaveBeenCalled();
    expect(w.writes[0].args.p_changes).toMatchObject({ found: [], gone: ["dos", "uno"] });
    expect(result).toMatchObject({ changes_found: 0, changes_gone: 2 });
  });

  it("closes nothing and does not make the file current when the search fails", async () => {
    mocks.search.mockRejectedValueOnce(new Error("reader out of memory"));
    const w = world();

    await expect(processUploadFile(w.db, session(), file())).rejects.toThrow("reader out of memory");

    expect(w.writes).toEqual([]);
  });

  it("reads and searches again when something changed meanwhile, three times in all", async () => {
    const w = world();
    for (let attempt = 0; attempt < 3; attempt += 1)
      w.failNext("create_document_version_over_pending_changes", "rpc", { code: "P0001", message: "pending_changes_moved" });

    await expect(processUploadFile(w.db, session(), file())).rejects.toMatchObject({ message: "document_changed" });

    expect(mocks.search).toHaveBeenCalledTimes(3);
  });
});

describe("a version's file replaced", () => {
  const replacing = (versionId: string) => session({ purpose: "document_version_replace", destination: { document_id: DOC, version_id: versionId } });
  const job = { jobId: "job", workerId: "alfa" };

  it("brings the changes to the new file when the replaced version is the current one", async () => {
    const w = world();

    const result = await processUploadFile(w.db, replacing(V1), file(), undefined, job);

    expect(w.writes.map((write) => write.name)).toEqual(["replace_document_version_over_pending_changes"]);
    expect(w.writes[0].args).toMatchObject({ p_version_id: V1, p_changes: { current_version_id: V1, gone: ["dos"] } });
    expect(result).toMatchObject({ changes_found: 1, changes_gone: 1 });
  });
});
