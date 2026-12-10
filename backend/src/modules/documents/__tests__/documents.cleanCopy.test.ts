import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";
import { contentSha256 } from "../../../lib/documentVersions";
import { buildRichDocx } from "../../../lib/__tests__/docxFixtures";

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  create: vi.fn(),
  room: vi.fn(),
  files: new Map<string, ArrayBuffer>(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  log: vi.fn(),
  extraction: { fail: null as unknown },
}));

vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: mocks.room,
}));
vi.mock("../documents.access", () => ({ ensureDocumentAccess: mocks.access }));
vi.mock("../documents.lifecycle", () => ({ createDocumentVersion: mocks.create }));
vi.mock("../../../lib/log", () => ({ logError: mocks.log }));
vi.mock("../../../lib/storage", () => ({
  downloadFile: async (key: string) => mocks.files.get(key) ?? null,
  uploadFile: mocks.uploadFile,
  deleteFile: mocks.deleteFile,
  versionStorageKey: (user: string, doc: string, slug: string, name: string) => `v/${user}/${doc}/${slug}/${name}`,
}));
// The parser process is tested in lib/__tests__/docxEdit.test.ts; here the op runs in-process.
vi.mock("../../../lib/extraction/isolated", async (original) => {
  const real = await original<typeof import("../../../lib/extraction/isolated")>();
  return {
    ...real,
    runIsolatedExtraction: async (op: keyof typeof EXTRACTION_OPS, load: () => Promise<ArrayBuffer | null>, options: { fileType?: string; args?: unknown } = {}) => {
      if (mocks.extraction.fail) throw mocks.extraction.fail;
      return (EXTRACTION_OPS[op] as (b: ArrayBuffer, t: string, o: undefined, a: unknown) => unknown)((await load())!, options.fileType ?? "", undefined, options.args);
    },
  };
});

import { EXTRACTION_OPS } from "../../../lib/extraction/ops";
import { ExtractionBusyError, ExtractionLimitError } from "../../../lib/extraction/isolated";
import { StorageQuotaExceededError } from "../../../lib/storageQuota";
import { cleanCopyFilename, makeCleanCopy } from "../documents.cleanCopy";

const USER = "user-1";
const DOC = "doc-1";
const ab = (buf: Buffer) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

async function seed(opts: { type?: string; role?: string; locale?: string; taken?: string[] } = {}) {
  const bytes = await buildRichDocx();
  mocks.files.set("src/v1", ab(bytes));
  const doc = { id: DOC, user_id: USER, project_id: "proj", org_id: "org", folder_id: "folder", library_kind: "file", current_version_id: "v1", archived_at: null };
  const fake = tableDb({
    documents: [doc, ...(opts.taken ?? []).map((_, i) => ({ ...doc, id: `t${i}`, current_version_id: `vt${i}` }))],
    document_versions: [
      { id: "v1", document_id: DOC, storage_path: "src/v1", pdf_storage_path: null, version_number: 1, filename: "Contrato.docx", source: "upload", file_type: opts.type ?? "docx", size_bytes: bytes.byteLength, page_count: null, textless_page_count: null, content_sha256: contentSha256(bytes), training_stage: null, deleted_at: null },
      ...(opts.taken ?? []).map((name, i) => ({ id: `vt${i}`, document_id: `t${i}`, filename: name, deleted_at: null })),
    ],
    user_profiles: opts.locale ? [{ user_id: USER, ui_locale: opts.locale }] : [],
    training_version_approvals: [],
  });
  mocks.access.mockImplementation(async () => ({ ok: true, doc, isCreator: true, projectRole: opts.role ?? "editor" }));
  return { fake, bytes };
}

const run = (db: never, comments?: unknown) => makeCleanCopy(db, { documentId: DOC, comments, userId: USER, userEmail: "u@x.test" });
const xmlOf = async (key: string) => (await JSZip.loadAsync(Buffer.from(mocks.files.get(key)!))).file("word/document.xml")!.async("string");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.files.clear();
  mocks.extraction.fail = null;
  mocks.room.mockResolvedValue(undefined);
  mocks.uploadFile.mockImplementation(async (key: string, bytes: ArrayBuffer) => void mocks.files.set(key, bytes));
  mocks.deleteFile.mockResolvedValue(undefined);
  mocks.create.mockImplementation(async (_db: unknown, v: Record<string, unknown>) => ({ data: { id: "new-version", ...v }, error: null }));
});

describe("clean copy of a Word document", () => {
  it("makes a NEW document with every change accepted, asks the storage limit first, and leaves the source alone", async () => {
    const { fake, bytes } = await seed({ locale: "es-MX" });
    const result = await run(fake.db as never);
    expect(result).toMatchObject({ ok: true, data: { filename: "Contrato (copia limpia).docx", file_type: "docx", project_id: "proj", folder_id: "folder" } });
    if (!result.ok) return;
    expect(result.data.document_id).not.toBe(DOC);
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ source: "converted", version_number: 1, document_id: result.data.document_id }));
    // Asked before the bytes are stored, for the size of the new file.
    expect(mocks.room).toHaveBeenCalledTimes(1);
    expect(mocks.room.mock.invocationCallOrder[0]).toBeLessThan(mocks.uploadFile.mock.invocationCallOrder[0]);
    const key = mocks.uploadFile.mock.calls[0][0] as string;
    expect(mocks.room.mock.calls[0][2]).toBe(mocks.files.get(key)!.byteLength);
    const xml = await xmlOf(key);
    expect(xml.match(/<w:ins[\s>]|<w:del[\s>]|<w:rPrChange[\s>]|<w:pPrChange[\s>]/g)).toBeNull();
    expect(xml).toContain("w:commentReference"); // comments kept by default
    expect(contentSha256(Buffer.from(mocks.files.get("src/v1")!))).toBe(contentSha256(bytes));
  });

  it("removes the comments when asked", async () => {
    const { fake } = await seed();
    const result = await run(fake.db as never, "remove");
    expect(result.ok).toBe(true);
    const xml = await xmlOf(mocks.uploadFile.mock.calls[0][0] as string);
    expect(xml).not.toContain("w:commentReference");
  });

  it("stores nothing when the storage limit refuses", async () => {
    const { fake } = await seed();
    mocks.room.mockRejectedValue(new StorageQuotaExceededError());
    const result = await run(fake.db as never);
    expect(result).toMatchObject({ ok: false, code: "storage_quota_exceeded" });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses a viewer, a non-Word file and a bad comments option", async () => {
    let s = await seed({ role: "viewer" });
    expect(await run(s.fake.db as never)).toMatchObject({ ok: false });
    s = await seed({ type: "pdf" });
    expect(await run(s.fake.db as never)).toMatchObject({ ok: false, code: "clean_copy_not_supported" });
    s = await seed();
    expect(await run(s.fake.db as never, "maybe")).toMatchObject({ ok: false });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("says a document too large, a busy parser and an unreadable file apart", async () => {
    const { fake } = await seed();
    mocks.extraction.fail = new ExtractionLimitError("result exceeds 64 MB");
    expect(await run(fake.db as never)).toMatchObject({ ok: false, code: "clean_copy_too_large" });
    mocks.extraction.fail = new ExtractionBusyError();
    expect(await run(fake.db as never)).toMatchObject({ ok: false, code: "clean_copy_unavailable" });
    mocks.extraction.fail = new Error("bad zip");
    expect(await run(fake.db as never)).toMatchObject({ ok: false, code: "clean_copy_unreadable" });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("names the copy per language and never repeats a name taken", () => {
    expect(cleanCopyFilename("Contrato.docx", "es-MX", new Set())).toBe("Contrato (copia limpia).docx");
    expect(cleanCopyFilename("Contrato.docx", "en-US", new Set())).toBe("Contrato (clean copy).docx");
    expect(cleanCopyFilename("Contrato.docx", "en-US", new Set(["contrato (clean copy).docx"]))).toBe("Contrato (clean copy) (2).docx");
    expect(cleanCopyFilename(null, "es-MX", new Set()).endsWith("(copia limpia).docx")).toBe(true);
  });
});
