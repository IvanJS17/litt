import { beforeEach, describe, expect, it, vi } from "vitest";

// A generated document goes where the person said inside the project, and
// nowhere else: a folder that is not the project's stops it before any byte is stored.
const uploadFile = vi.fn(async () => {});
vi.mock("../../../../../lib/storage", () => ({
  uploadFile: (...a: unknown[]) => (uploadFile as (...x: unknown[]) => Promise<void>)(...a),
  downloadFile: vi.fn(async () => null),
  generatedDocKey: (userId: string, docId: string, filename: string) => `generated/${userId}/${docId}/${filename}`,
}));
vi.mock("../../../../../lib/convert", () => ({ docxToPdf: vi.fn(async () => Buffer.from("pdf")), convertedPdfKey: () => "converted.pdf" }));
vi.mock("../../../../../lib/queue/conversionQueue", () => ({ enqueueConversion: vi.fn(async () => ({})) }));
vi.mock("../../../../../lib/downloadTokens", () => ({ buildDownloadUrl: (key: string) => `https://dl.test/${key}` }));
vi.mock("../../../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../lib/storageQuota")>()),
  requireStorageRoom: vi.fn(async () => undefined),
}));
vi.mock("../../../../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../lib/access")>()),
  accountErasureRequested: vi.fn(async () => false),
  mayAddDocumentNow: vi.fn(async () => true),
}));
vi.mock("../../../../../lib/supabase", () => ({ createServerSupabase: vi.fn() }));

import { generateExcel } from "../documentOps";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const FOLDER = "22222222-2222-4222-8222-222222222222";

function makeDb(folderBelongs: boolean) {
  const inserts: { table: string; payload: Record<string, unknown> }[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const b: Record<string, unknown> = {
      insert: (payload: Record<string, unknown>) => (inserts.push({ table, payload }), b),
      update: () => b,
      select: () => b,
      eq: (c: string, v: unknown) => ((filters[c] = v), b),
      single: () => Promise.resolve({ data: { id: table === "documents" ? "doc-1" : "ver-1" }, error: null }),
      maybeSingle: () =>
        Promise.resolve({ data: table === "project_subfolders" && folderBelongs && filters.project_id === PROJECT ? { id: FOLDER } : null, error: null }),
      then: (f: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(f),
    };
    return b;
  };
  return {
    inserts,
    from,
    rpc: vi.fn(async (_n: string, a: { p_version: Record<string, unknown> }) => ({ data: { ...a.p_version, id: "ver-1" }, error: null })),
  };
}

const where = (projectId: string | null, folderId?: string | null) => ({ projectId, orgId: null, userEmail: null, folderId });
const documentRow = (db: ReturnType<typeof makeDb>) => db.inserts.find((i) => i.table === "documents")?.payload;

beforeEach(() => uploadFile.mockClear());

describe("a generated document and its folder", () => {
  it("is filed in the folder of the project it was asked for", async () => {
    const db = makeDb(true);
    const out = await generateExcel("Cuadro", [], "user-1", db as never, where(PROJECT, FOLDER));
    expect(out).not.toHaveProperty("error");
    expect(documentRow(db)).toMatchObject({ project_id: PROJECT, folder_id: FOLDER });
  });

  it("stays at the project's top level when no folder is named", async () => {
    const db = makeDb(true);
    await generateExcel("Cuadro", [], "user-1", db as never, where(PROJECT));
    expect(documentRow(db)).toMatchObject({ project_id: PROJECT, folder_id: null });
  });

  it("stores nothing when the folder is not one of the project's", async () => {
    const db = makeDb(false);
    const out = await generateExcel("Cuadro", [], "user-1", db as never, where(PROJECT, FOLDER));
    expect(out).toMatchObject({ error: expect.stringContaining("folder was not found") });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(documentRow(db)).toBeUndefined();
  });

  it("files nothing in a folder outside a project", async () => {
    const db = makeDb(true);
    const out = await generateExcel("Cuadro", [], "user-1", db as never, where(null, FOLDER));
    expect(out).toMatchObject({ error: expect.stringContaining("folder was not found") });
    expect(uploadFile).not.toHaveBeenCalled();
  });
});
