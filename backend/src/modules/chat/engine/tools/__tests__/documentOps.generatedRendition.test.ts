import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ConversionJobData } from "../../../../../lib/queue/conversionQueue";

// A generated document (persistGeneratedFile) is a .docx, .xlsx or .pptx: the
// browser draws it from its own bytes, so it stores no PDF rendition and no
// conversion is run or queued.

// Each stub carries the signature of the function it replaces, so the
// assertions below can read `mock.calls[n][m]` as the real argument type
// instead of an untyped tuple.
const uploadFile =
  vi.fn<(key: string, content: ArrayBuffer, contentType: string) => Promise<void>>(
    async () => {},
  );
vi.mock("../../../../../lib/storage", () => ({
  uploadFile: (key: string, content: ArrayBuffer, contentType: string) =>
    uploadFile(key, content, contentType),
  downloadFile: vi.fn(async () => null),
  generatedDocKey: (userId: string, docId: string, filename: string) =>
    `generated/${userId}/${docId}/${filename}`,
}));

const docxToPdf = vi.fn<(buffer: Buffer) => Promise<Buffer>>(async () =>
  Buffer.from("pdf-bytes"),
);
vi.mock("../../../../../lib/convert", () => ({
  docxToPdf: (buffer: Buffer) => docxToPdf(buffer),
  convertedPdfKey: (userId: string, docId: string) =>
    `converted-pdfs/${userId}/${docId}.pdf`,
}));

const enqueueConversion = vi.fn<(data: ConversionJobData) => Promise<unknown>>(
  async () => ({}),
);
vi.mock("../../../../../lib/queue/conversionQueue", () => ({
  enqueueConversion: (data: ConversionJobData) => enqueueConversion(data),
}));

vi.mock("../../../../../lib/downloadTokens", () => ({
  buildDownloadUrl: (key: string) => `https://dl.test/${key}`,
}));

const requireStorageRoom = vi.fn();
vi.mock("../../../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../lib/storageQuota")>()),
  requireStorageRoom: (...args: unknown[]) => requireStorageRoom(...args),
}));

vi.mock("../../../../../lib/supabase", () => ({
  createServerSupabase: vi.fn(),
}));

import {
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../../../../lib/storageQuota";
import { generateDocx, generateExcel, generatePpt } from "../documentOps";

type Insert = { table: string; payload: Record<string, unknown> };

// Chainable Supabase double: records inserts, returns fixed ids.
function makeDb() {
  const inserts: Insert[] = [];
  function from(table: string) {
    const b: Record<string, unknown> = {
      insert(payload: Record<string, unknown>) {
        inserts.push({ table, payload });
        return b;
      },
      update() {
        return b;
      },
      select() {
        return b;
      },
      eq() {
        return b;
      },
      single() {
        return Promise.resolve({
          data: { id: table === "documents" ? "doc-db-1" : "ver-db-1" },
          error: null,
        });
      },
      maybeSingle() {
        return Promise.resolve({ data: null, error: null });
      },
      then(onF: (v: unknown) => unknown) {
        return Promise.resolve({ data: null, error: null }).then(onF);
      },
    };
    return b;
  }
  return { inserts, from, rpc: vi.fn(async (name: string, args: { p_document_id: string; p_version: Record<string, unknown>; p_activate: boolean }) => {
    expect(name).toBe("create_document_version");
    expect(args.p_activate).toBe(true);
    inserts.push({ table: "document_versions", payload: { ...args.p_version, document_id: args.p_document_id } });
    return { data: { ...args.p_version, id: "ver-db-1" }, error: null };
  }) };
}

const SLIDES = [{ title: "One", bullets: ["a"] }];

beforeEach(() => {
  uploadFile.mockClear();
  docxToPdf.mockClear();
  enqueueConversion.mockClear();
  requireStorageRoom.mockReset();
  requireStorageRoom.mockResolvedValue(undefined);
});

describe("generated documents keep no PDF rendition", () => {
  const options = { projectId: null, orgId: null, userEmail: null };

  it.each([
    ["docx", (db: never) => generateDocx("Letter", [{ content: "Hello" }], "user-1", db, options)],
    ["xlsx", (db: never) => generateExcel("Book", [], "user-1", db, options)],
    ["pptx", (db: never) => generatePpt("Deck", SLIDES, "user-1", db, options)],
  ])("a generated .%s runs no LibreOffice and queues nothing", async (fileType, generate) => {
    const db = makeDb();

    const out = await generate(db as never);

    expect(out).toHaveProperty("document_id", "doc-db-1");
    const version = db.inserts.find((i) => i.table === "document_versions");
    expect(version?.payload).toMatchObject({ file_type: fileType, pdf_storage_path: null });
    expect(docxToPdf).not.toHaveBeenCalled();
    expect(enqueueConversion).not.toHaveBeenCalled();
  });
});

describe("generated documents and the storage limit", () => {
  it("asks the space the new document fills before anything is stored", async () => {
    const db = makeDb();

    const out = await generatePpt("Deck", SLIDES, "user-1", db as never, { projectId: null, orgId: null, userEmail: null });

    expect(out).not.toHaveProperty("error");
    expect(requireStorageRoom).toHaveBeenCalledWith(
      db,
      { purpose: "document_create", destination: { scope: "library", org_id: null }, userId: "user-1" },
      expect.any(Number),
    );
  });

  it("refuses with the upload refusal's words when the space is full, storing nothing", async () => {
    requireStorageRoom.mockRejectedValueOnce(new StorageQuotaExceededError());
    const db = makeDb();

    const out = await generatePpt("Deck", SLIDES, "user-1", db as never, { projectId: null, orgId: null, userEmail: null });

    expect(out).toMatchObject({ ok: false, code: STORAGE_QUOTA_EXCEEDED_CODE, error: STORAGE_QUOTA_EXCEEDED_DETAIL });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });
});
