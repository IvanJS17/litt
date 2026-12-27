// `document.downloaded` (docs/document-export.md): every way the web hands a
// document's file to be kept leaves a row first; viewing leaves none. Real
// routes and services over an in-memory database; access and storage are stubbed.

import express from "express";
import { Readable } from "node:stream";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "../helpers/memoryDb";

const mocks = vi.hoisted(() => ({
  db: null as unknown,
  getSignedUrl: vi.fn(),
  headFile: vi.fn(),
  createFileReadStream: vi.fn(),
  openFileStream: vi.fn(),
}));

vi.mock("../../middleware/auth", () => ({
  requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAuth: (_req: unknown, res: { locals: Record<string, unknown> }, next: () => void) => {
    res.locals.userId = "ana";
    res.locals.userEmail = "ana.prueba@example.com";
    next();
  },
}));
vi.mock("../../lib/supabase", () => ({ createServerSupabase: () => mocks.db }));
vi.mock("../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/access")>()),
  ensureDocAccess: async () => ({ ok: true, isCreator: true, projectRole: "owner" }),
  createDocumentAccessChecker: () => async () => ({ ok: true }),
}));
vi.mock("../../lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/storage")>()),
  getSignedUrl: mocks.getSignedUrl,
  headFile: mocks.headFile,
  createFileReadStream: mocks.createFileReadStream,
  openFileStream: mocks.openFileStream,
}));

import { documentsRouter } from "../../modules/documents/documents.routes";
import { downloadsRouter } from "../../modules/downloads/downloads.routes";
import { buildDownloadUrl } from "../../lib/downloadTokens";

const app = express();
app.use(express.json());
app.use("/single-documents", documentsRouter);
app.use("/download", downloadsRouter);

const HASH = "a".repeat(64);
const STORAGE = "documents/ana/doc-alfa/v2.pdf";
let fake: ReturnType<typeof memoryDb>;
let tables: Record<string, Row[]>;

const rows = () => (tables.audit_events ?? []).map(({ id: _id, ...row }) => row);
const failTheWrite = () => fake.failNext("audit_events", "insert", { message: "synthetic write failure" });

const document = (id: string, versionId: string) => ({
  id, current_version_id: versionId, user_id: "ana", project_id: "project-alfa", org_id: "org-alfa", skill_id: null,
});
const version = (id: string, documentId: string, path: string, filename: string, number: number) => ({
  id, document_id: documentId, storage_path: path, filename, file_type: "pdf", version_number: number,
  source: "user_upload", content_sha256: HASH, size_bytes: 3, training_stage: null, deleted_at: null,
});

/** The row of one file taken, as each single-document way out writes it. */
const downloaded = (detail: Record<string, unknown>) => ({
  user_id: "ana",
  org_id: "org-alfa",
  user_email: "ana.prueba@example.com",
  action: "document.downloaded",
  status: "completed",
  title: "Contrato de servicios_V2.pdf",
  surface: "web",
  project_id: "project-alfa",
  chat_id: null,
  document_id: "doc-alfa",
  review_id: null,
  model: null,
  detail,
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
  tables = {
    documents: [document("doc-alfa", "ver-2"), document("doc-beta", "ver-beta")],
    document_versions: [
      version("ver-2", "doc-alfa", STORAGE, "Contrato de servicios.pdf", 2),
      version("ver-beta", "doc-beta", "documents/ana/doc-beta/v1.pdf", "Anexo Beta.pdf", 1),
    ],
  };
  fake = memoryDb(tables);
  mocks.db = fake.db;
  mocks.getSignedUrl.mockResolvedValue("https://storage.example/signed");
  mocks.headFile.mockResolvedValue({ size: 3 });
  mocks.createFileReadStream.mockImplementation(() => Readable.from([Buffer.from("PDF")]));
  mocks.openFileStream.mockImplementation(async () => Readable.from([Buffer.from("PDF")]));
});

describe("document.downloaded", () => {
  it("records a signed link as it is issued, and gives no link without the record", async () => {
    const issued = await request(app).get("/single-documents/doc-alfa/url");

    expect(issued.status).toBe(200);
    expect(issued.body.url).toBe("https://storage.example/signed");
    expect(rows()).toEqual([downloaded({ how: "link", version_id: "ver-2", sha256: HASH, bytes: 3 })]);

    failTheWrite();
    const refused = await request(app).get("/single-documents/doc-alfa/url");

    expect(refused.status).toBe(500);
    expect(refused.body.url).toBeUndefined();
  });

  it("records the file route only when the request says the file is kept, and a viewer's save without the stored bytes", async () => {
    expect((await request(app).get("/single-documents/doc-alfa/file")).status).toBe(200);
    expect((await request(app).get("/single-documents/doc-alfa/file?download=no")).status).toBe(200);
    expect(rows()).toEqual([]);

    expect((await request(app).get("/single-documents/doc-alfa/file?download=file")).status).toBe(200);
    expect((await request(app).get("/single-documents/doc-alfa/file?download=viewer")).status).toBe(200);

    expect(rows()).toEqual([
      downloaded({ how: "file", version_id: "ver-2", sha256: HASH, bytes: 3 }),
      downloaded({ how: "viewer", version_id: "ver-2" }),
    ]);
  });

  it("records one row for a ZIP, with the documents and versions that went into it", async () => {
    mocks.headFile.mockImplementation(async (path: string) => (path === STORAGE ? { size: 3 } : null));

    const zip = await request(app).post("/single-documents/download-zip").send({ document_ids: ["doc-alfa", "doc-beta"] });

    expect(zip.status).toBe(200);
    expect(rows()).toEqual([
      {
        ...downloaded({ how: "zip", count: 1, documents: [{ document_id: "doc-alfa", version_id: "ver-2" }] }),
        title: null,
        document_id: null,
      },
    ]);
  });

  it("records a conversation's link on the GET that sends the file, not on a HEAD, and sends nothing without the record", async () => {
    const link = buildDownloadUrl(STORAGE, "Contrato de servicios.pdf");

    expect((await request(app).head(link)).status).toBe(200);
    expect(rows()).toEqual([]);

    expect((await request(app).get(link)).status).toBe(200);
    expect(rows()).toEqual([downloaded({ how: "conversation_link", version_id: "ver-2", sha256: HASH, bytes: 3 })]);

    mocks.openFileStream.mockClear();
    failTheWrite();
    const refused = await request(app).get(link);

    expect(refused.status).toBe(500);
    expect(refused.headers["content-disposition"]).toBeUndefined();
    expect(mocks.openFileStream).not.toHaveBeenCalled();
  });
});
