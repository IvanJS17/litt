import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { EXTRACTION_OPS } from "../../../lib/extraction/ops";
import { ExtractionBusyError, ExtractionLimitError, withExtractionRequest, withExtractionSlot } from "../../../lib/extraction/isolated";
import { Document, Packer, Paragraph } from "docx";
import { diagnosticErrorTags } from "../../../lib/observability/diagnostics";

const mocks = vi.hoisted(() => ({
  maxUploadBytes: 100 * 1024 * 1024,
  deleteFile: vi.fn(),
  createFileReadStream: vi.fn(),
  copyFile: vi.fn(),
  officeFileToPdf: vi.fn(),
  recordAudit: vi.fn(),
  uploadFileFromPath: vi.fn(),
  createServerSupabase: vi.fn(),
  enqueueStorageCleanup: vi.fn(),
  requestDocumentCleanupDelivery: vi.fn(),
  reportError: vi.fn((_error: unknown, _context?: unknown) => null),
  setOperation: vi.fn(),
  markStage: vi.fn(),
  sessionDestinationWritable: vi.fn(),
  notifyUploadJobDueAt: vi.fn(),
  refreshMatterIndex: vi.fn(),
}));

// The index itself has its own tests (projects); here, when a session asks for it.
vi.mock("../../projects/projects.service", () => ({
  refreshMatterIndex: mocks.refreshMatterIndex,
}));

vi.mock("../../../lib/observability/report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/observability/report")>()),
  reportError: mocks.reportError,
  setOperation: mocks.setOperation,
  markStage: mocks.markStage,
}));

vi.mock("../../../lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/storage")>();
  return {
    ...actual,
    deleteFile: mocks.deleteFile,
    // The best-effort wrapper resolves through the mocked delete so the
    // assertions on which objects were removed keep working.
    deleteFileBestEffort: (key: string) =>
      Promise.resolve(mocks.deleteFile(key)).catch(() => undefined),
    deleteFilesBestEffort: async (keys: Array<string | null | undefined>) => {
      for (const key of keys.filter(Boolean)) {
        await Promise.resolve(mocks.deleteFile(key)).catch(() => undefined);
      }
    },
    createFileReadStream: mocks.createFileReadStream,
    copyFile: mocks.copyFile,
    uploadFileFromPath: mocks.uploadFileFromPath,
  };
});

vi.mock("../../../lib/convert", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/convert")>();
  return { ...actual, officeFileToPdf: mocks.officeFileToPdf };
});

vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: vi.fn(actual.readFile),
    mkdir: vi.fn(actual.mkdir),
    readdir: vi.fn(actual.readdir),
  };
});
vi.mock("../uploads.manifest", async (original) => ({
  ...(await original<typeof import("../uploads.manifest")>()),
  get MAX_UPLOAD_SIZE_BYTES() { return mocks.maxUploadBytes; },
}));

vi.mock("../uploads.wake", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../uploads.wake")>()),
  notifyUploadJobDueAt: mocks.notifyUploadJobDueAt,
}));

vi.mock("../../../lib/audit", () => ({ recordAudit: mocks.recordAudit }));
// The destination gate has its own tests (uploads.destinationGate.test.ts);
// here the owner still may write, unless a test says otherwise.
// The erasure fence has its own tests (uploads.destinationGate.test.ts); here
// no account is being erased.
vi.mock("../../../lib/access", async (original) => ({
  ...(await original<typeof import("../../../lib/access")>()),
  accountErasureRequested: async () => false,
}));
vi.mock("../../../lib/confirmedEmail", () => ({
  currentConfirmedEmail: async () => "owner@example.com",
}));
vi.mock("../uploads.access", () => ({
  sessionDestinationWritable: mocks.sessionDestinationWritable,
}));
vi.mock("../../../lib/dbq/enqueue", () => ({
  enqueueStorageCleanup: mocks.enqueueStorageCleanup,
  requestDocumentCleanupDelivery: mocks.requestDocumentCleanupDelivery,
}));
vi.mock("../../../lib/supabase", () => ({
  createServerSupabase: mocks.createServerSupabase,
}));

import {
  cleanupUploadProcessingTempFiles,
  cleanupUploadSessions,
  processUploadFile,
  processUploadJob,
  startUploadProcessingWorkers,
} from "../uploads.processing";
import { notifyUploadJobQueued } from "../uploads.wake";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";

type QueryResult = { data?: unknown; error?: unknown };

// The worker sweeps its temp directory before a claim, once a minute. Real
// file I/O does not complete while fake time advances, so a worker test that
// let it through would measure a claim loop stalled behind the sweep.
async function withInstantTempSweep(body: () => Promise<void>): Promise<void> {
  const actual = await vi.importActual<typeof import("node:fs/promises")>(
    "node:fs/promises",
  );
  vi.mocked(mkdir).mockResolvedValue(undefined);
  vi.mocked(readdir).mockResolvedValue([]);
  try {
    await body();
  } finally {
    vi.mocked(mkdir).mockImplementation(actual.mkdir);
    vi.mocked(readdir).mockImplementation(actual.readdir as typeof readdir);
  }
}

function fakeDb(
  singleResults: Record<string, QueryResult[]> = {},
  // What an awaited (list) read of a table returns; unlisted tables read none.
  listResults: Record<string, unknown> = {},
) {
  const calls: Array<{ table: string; operation: string; payload?: unknown }> = [];
  class Query {
    constructor(private readonly table: string) {}
    select() {
      return this;
    }
    insert() {
      return this;
    }
    update(payload: unknown) {
      calls.push({ table: this.table, operation: "update", payload });
      return this;
    }
    upsert(payload: unknown) {
      calls.push({ table: this.table, operation: "upsert", payload });
      return this;
    }
    delete() {
      calls.push({ table: this.table, operation: "delete" });
      return this;
    }
    eq() {
      return this;
    }
    is() {
      return this;
    }
    in() {
      return this;
    }
    not() {
      return this;
    }
    lt() {
      return this;
    }
    gte() {
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    single() {
      return Promise.resolve(
        singleResults[this.table]?.shift() ?? { data: null, error: null },
      );
    }
    maybeSingle() {
      return this.single();
    }
    then(resolve: (result: QueryResult) => unknown) {
      return Promise.resolve({
        data: listResults[this.table] ?? null,
        error: null,
      }).then(resolve);
    }
  }

  return {
    calls,
    from: vi.fn((table: string) => new Query(table)),
    rpc: vi.fn(async (name: string, args: { p_version?: Record<string, unknown> }): Promise<QueryResult> => name === "create_document_version"
      ? { data: { ...args.p_version, version_number: args.p_version?.version_number ?? 3 }, error: null }
      : { data: "processing", error: null }),
  };
}

function scriptedDb(results: QueryResult[]) {
  const calls: Array<{
    table: string;
    operation?: string;
    payload?: unknown;
  }> = [];
  const next = () =>
    Promise.resolve(results.shift() ?? { data: null, error: null });

  class Query {
    private readonly call: (typeof calls)[number];
    constructor(table: string) {
      this.call = { table };
      calls.push(this.call);
    }
    select() {
      this.call.operation ??= "select";
      return this;
    }
    insert(payload: unknown) {
      this.call.operation = "insert";
      this.call.payload = payload;
      return this;
    }
    update(payload: unknown) {
      this.call.operation = "update";
      this.call.payload = payload;
      return this;
    }
    upsert(payload: unknown) {
      this.call.operation = "upsert";
      this.call.payload = payload;
      return this;
    }
    delete() {
      this.call.operation = "delete";
      return this;
    }
    eq() {
      return this;
    }
    is() {
      return this;
    }
    in() {
      return this;
    }
    not() {
      return this;
    }
    lt() {
      return this;
    }
    gte() {
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    single() {
      return next();
    }
    maybeSingle() {
      return next();
    }
    then(resolve: (result: QueryResult) => unknown) {
      // No change LiTT proposed is still to decide (documents.outsideFile): not one of the scripted answers.
      if (this.call.table === "document_edits") return Promise.resolve({ data: [], error: null }).then(resolve);
      return next().then(resolve);
    }
  }

  return {
    calls,
    from: vi.fn((table: string) => new Query(table)),
    rpc: vi.fn(async (name: string, args: { p_version?: Record<string, unknown> }): Promise<QueryResult> => name === "create_document_version"
      ? { data: { ...args.p_version, version_number: args.p_version?.version_number ?? 3 }, error: null }
      : { data: "processing", error: null }),
    remaining: results,
  };
}

const pdfBytes = Buffer.from("%PDF-1.7\n");

/** The smallest PDF pdf.js opens: one empty page, a cross-reference table, a trailer. */
function buildOnePagePdf(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
  ];
  let pdf = "%PDF-1.7\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "binary");
}

const baseFile = {
  id: "22222222-2222-4222-8222-222222222222",
  session_id: "11111111-1111-4111-8111-111111111111",
  resource_id: "33333333-3333-4333-8333-333333333333",
  client_id: "client-1",
  filename: "contract.pdf",
  file_type: "pdf",
  content_type: "application/pdf",
  expected_size_bytes: pdfBytes.length,
  sealed_storage_path: "upload-sessions/user/session/file/sealed",
  target_folder_id: null,
  status: "uploaded",
  error_code: null,
  document_created_at: null as string | null,
};

// A file row whose first attempt already wrote the destination document.
const createdFile = {
  ...baseFile,
  document_created_at: "2026-09-16T00:00:00.000Z",
};

const baseSession = {
  id: "11111111-1111-4111-8111-111111111111",
  user_id: "44444444-4444-4444-8444-444444444444",
  user_email: "owner@example.com",
  purpose: "document_create" as const,
  destination: { scope: "standalone" },
  status: "processing",
};

function withDeclaredZipEntrySize(
  bytes: Buffer,
  entryName: string,
  declaredSize: number,
): Buffer {
  const result = Buffer.from(bytes);
  const nameBytes = Buffer.from(entryName);
  let nameOffset = 0;
  while ((nameOffset = result.indexOf(nameBytes, nameOffset)) !== -1) {
    const centralDirectoryOffset = nameOffset - 46;
    if (
      centralDirectoryOffset >= 0 &&
      result.readUInt32LE(centralDirectoryOffset) === 0x02014b50 &&
      result.readUInt16LE(centralDirectoryOffset + 28) === nameBytes.length
    ) {
      result.writeUInt32LE(declaredSize, centralDirectoryOffset + 24);
      return result;
    }
    nameOffset += nameBytes.length;
  }
  throw new Error(`ZIP entry not found: ${entryName}`);
}

async function minimalDocxBytes(
  contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body>
</w:document>`,
  );
  return await zip.generateAsync({ type: "nodebuffer" });
}

describe("upload processing", () => {
  let processingTempRoot: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.maxUploadBytes = 100 * 1024 * 1024;
    processingTempRoot = await mkdtemp(join(tmpdir(), "mike-upload-test-"));
    process.env.UPLOAD_PROCESSING_TEMP_DIR = processingTempRoot;
    mocks.createFileReadStream.mockImplementation(() =>
      Readable.from([pdfBytes]),
    );
    mocks.copyFile.mockResolvedValue(undefined);
    mocks.officeFileToPdf.mockResolvedValue("/tmp/converted.pdf");
    mocks.uploadFileFromPath.mockResolvedValue(undefined);
    mocks.deleteFile.mockResolvedValue(undefined);
    mocks.recordAudit.mockResolvedValue(undefined);
    mocks.enqueueStorageCleanup.mockResolvedValue(undefined);
    mocks.requestDocumentCleanupDelivery.mockResolvedValue(0);
    mocks.sessionDestinationWritable.mockResolvedValue({ ok: true });
  });

  afterEach(async () => {
    expect(await readdir(processingTempRoot)).toEqual([]);
    await rm(processingTempRoot, { recursive: true, force: true });
    delete process.env.UPLOAD_PROCESSING_TEMP_DIR;
  });

  it("creates a document and V1 from a sealed object without an HTTP upload body", async () => {
    const document = {
      id: baseFile.resource_id,
      user_id: baseSession.user_id,
      folder_id: null,
      library_folder_id: null,
    };
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: document, error: null }] });

    const result = await processUploadFile(db as never, baseSession, baseFile);

    expect(mocks.createFileReadStream).toHaveBeenCalledWith(
      baseFile.sealed_storage_path,
    );
    expect(mocks.copyFile).toHaveBeenCalledWith(
      baseFile.sealed_storage_path,
      expect.stringContaining(baseFile.resource_id),
    );
    expect(db.from).toHaveBeenCalledWith("documents");
    expect(db.rpc).toHaveBeenCalledWith("create_document_version", expect.objectContaining({ p_activate: true }));
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        action: "document.uploaded",
        documentId: baseFile.resource_id,
        userEmail: baseSession.user_email,
      }),
    );
    expect(result).toMatchObject({
      id: baseFile.resource_id,
      filename: "contract.pdf",
      active_version_number: 1,
    });
  });

  it("names the uploader on the created document, as document listings do", async () => {
    const document = { id: baseFile.resource_id, user_id: baseSession.user_id };
    const db = fakeDb(
      { documents: [{ data: null, error: null }, { data: document, error: null }] },
      { user_profiles: [{ user_id: baseSession.user_id, display_name: "Alice Example", email: "alice@example.com" }] },
    );

    const result = await processUploadFile(db as never, baseSession, baseFile);

    expect(result).toMatchObject({ owner_display_name: "Alice Example", owner_email: null });
  });

  it.each([
    ["nothing", pdfBytes],
    ["whitespace", Buffer.concat([Buffer.from(" \t\r\n\f"), pdfBytes])],
    ["a UTF-8 BOM", Buffer.concat([Buffer.from("\uFEFF"), pdfBytes])],
    ["whitespace and a BOM", Buffer.concat([Buffer.from(" \n\uFEFF\t"), pdfBytes])],
    // pdf.js accepts a header anywhere in the first 1024 bytes, so a
    // preamble that ends exactly there must still pass.
    ["a short binary preamble", Buffer.concat([Buffer.from("junk"), pdfBytes])],
    ["a preamble that fills the window", Buffer.concat([Buffer.from("x".repeat(1024 - "%PDF-".length)), pdfBytes])],
    // Past the window the signature search misses, but pdf.js still opens
    // the file by rebuilding its cross-reference table, so it must pass too.
    ["a preamble longer than the window, on a file pdf.js can parse", Buffer.concat([Buffer.from("x".repeat(1020)), buildOnePagePdf()])],
  ])(
    "accepts a PDF preceded by %s",
    async (_label, bytes) => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
      // LiTT reads the document's organization first (pasante seal), then
      // the update returns the row.
      const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id } }] });
      await processUploadFile(db as never, baseSession, {
        ...baseFile, expected_size_bytes: bytes.length,
      });
      expect(mocks.copyFile).toHaveBeenCalledOnce();
      expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an empty file", ""],
    ["a renamed text file", "plain text"],
    ["a ZIP container", "PK\u0003\u0004Office bytes"],
    ["a signature missing its dash", "%PDF"],
    ["whitespace only", " \uFEFF\n"],
    // The signature search misses and pdf.js has nothing to parse either.
    ["a bare header past 1024 bytes with no document behind it", "x".repeat(1024 - "%PDF-".length + 1) + "%PDF-1.7"],
  ])(
    "rejects %s before destination writes and removes the artifact",
    async (_label, content) => {
      const bytes = Buffer.from(content);
      mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
      const db = fakeDb();
      await expect(processUploadFile(db as never, baseSession, {
        ...baseFile, expected_size_bytes: bytes.length,
      })).rejects.toThrow("invalid_pdf_file");
      expect(db.from).not.toHaveBeenCalled();
      expect(db.rpc).not.toHaveBeenCalled();
      expect(mocks.copyFile).not.toHaveBeenCalled();
      expect(mocks.uploadFileFromPath).not.toHaveBeenCalled();
      expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
      expect(await readdir(processingTempRoot)).toEqual([]);
    },
  );

  it("accepts a UTF-8 Markdown file, stores it as is and makes no PDF rendition", async () => {
    const bytes = Buffer.from("# Título\n\n- ñandú, 日本語, 😀\n");
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id } }] });
    await processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "notes.md", file_type: "md", content_type: "text/markdown; charset=utf-8",
      expected_size_bytes: bytes.length,
    });
    expect(mocks.copyFile).toHaveBeenCalledOnce();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(mocks.uploadFileFromPath).not.toHaveBeenCalled();
  });

  it.each([
    ["a stray continuation byte", Buffer.from([0x23, 0x20, 0x80, 0x0a])],
    ["Latin-1 text", Buffer.from("caf\xe9", "latin1")],
    ["a truncated multi-byte sequence", Buffer.from([0x61, 0xe2, 0x82])],
  ])("rejects a Markdown file that is %s, before any write", async (_label, bytes) => {
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb();
    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "notes.md", file_type: "md", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_markdown_file");
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it("keeps a non-UTF-8 Markdown file terminal with its own error code", async () => {
    const bytes = Buffer.from([0xff, 0xfe, 0x41]);
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = scriptedDb([
      { data: { id: "job-1", session_id: baseSession.id, file_id: baseFile.id, attempts: 1, locked_by: "worker-1" } },
      { data: baseSession },
      { data: { ...baseFile, filename: "notes.md", file_type: "md", expected_size_bytes: bytes.length } },
      { data: { id: "job-1" } }, // Initial heartbeat.
      { error: null }, // Processing status.
      { data: { id: "job-1" } }, // Failure heartbeat.
      { error: null }, // File error.
      { error: null }, // Document error.
      { data: { id: "job-1" } }, // Final heartbeat.
      { error: null }, // Remove failed document.
      { data: [{ sealed_storage_path: baseFile.sealed_storage_path }] },
      { data: { id: "job-1" } },
    ]);
    await processUploadJob(db as never, "job-1", "worker-1");
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "upload_session_files", operation: "update",
      payload: expect.objectContaining({ status: "error", error_code: "invalid_markdown_file" }),
    }));
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(db.remaining).toHaveLength(0);
  });

  it.each([false, true])("keeps invalid PDFs terminal when already failed=%s", async (alreadyFailed) => {
    const bytes = Buffer.from("not a PDF");
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = scriptedDb([
      { data: { id: "job-1", session_id: baseSession.id, file_id: baseFile.id, attempts: 1, locked_by: "worker-1" } },
      { data: baseSession },
      { data: { ...baseFile, expected_size_bytes: bytes.length,
        ...(alreadyFailed ? { status: "error", error_code: "invalid_pdf_file" } : {}),
      } },
      ...(!alreadyFailed ? [
        { data: { id: "job-1" } }, // Initial heartbeat.
        { error: null }, // Processing status.
        { data: { id: "job-1" } }, // Failure heartbeat.
        { error: null }, // File error.
        { error: null }, // Document error.
        { data: { id: "job-1" } }, // Final heartbeat.
        { error: null }, // Remove failed document.
      ] : []),
      { data: [{ sealed_storage_path: baseFile.sealed_storage_path }] },
      { data: { id: "job-1" } },
    ]);
    await processUploadJob(db as never, "job-1", "worker-1");
    if (alreadyFailed) {
      expect(mocks.createFileReadStream).not.toHaveBeenCalled();
    } else {
      expect(db.calls).toContainEqual(expect.objectContaining({
        table: "upload_session_files", operation: "update",
        payload: expect.objectContaining({ status: "error", error_code: "invalid_pdf_file" }),
      }));
    }
    expect(db.calls.some((call) => (call.payload as { status?: string })?.status === "queued")).toBe(false);
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "upload_processing_jobs", operation: "update",
      payload: expect.objectContaining({ status: "completed", error_code: "partial_failure" }),
    }));
    expect(mocks.deleteFile).toHaveBeenCalledWith(baseFile.sealed_storage_path);
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(db.remaining).toHaveLength(0);
  });

  it.each(["invalid_docx_package", "document_too_large"])("does not retry or reopen a DOCX already failed with %s", async (code) => {
    const job = { id: "job-1", session_id: baseSession.id, file_id: baseFile.id, attempts: 1, locked_by: "worker-1" };
    const db = fakeDb({
      upload_processing_jobs: [{ data: job }, { data: job }],
      upload_sessions: [{ data: baseSession }],
      upload_session_files: [{ data: { ...baseFile, file_type: "docx", status: "error", error_code: code } }],
    });
    await processUploadJob(db as never, job.id, "worker-1");
    expect(mocks.createFileReadStream).not.toHaveBeenCalled();
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalledWith("documents");
    expect(db.calls.some((call) => (call.payload as { status?: string })?.status === "queued")).toBe(false);
    expect(db.calls).toContainEqual(expect.objectContaining({ table: "upload_processing_jobs", payload: expect.objectContaining({ status: "completed", error_code: "partial_failure" }) }));
  });

  it("enforces the compressed-size ceiling before loading the archive (tiny injected limit)", async () => {
    const bytes = await minimalDocxBytes();
    mocks.maxUploadBytes = bytes.length - 1;
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb();
    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toMatchObject({ code: "invalid_docx_package" });
    expect(readFile).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it("waits for a parser another file holds, then validates", async () => {
    const bytes = await minimalDocxBytes();
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const file = { ...baseFile, file_type: "docx", expected_size_bytes: bytes.length };
    // Another file's parse holds the single slot when this upload arrives.
    let release!: () => void;
    const held = withExtractionSlot({}, () => new Promise<void>((resolve) => { release = resolve; }));
    const db = fakeDb({ documents: [{ data: null }, { data: { id: file.resource_id } }] });
    const upload = processUploadFile(db as never, baseSession, file);
    const settled = vi.fn();
    void upload.then(settled, settled);
    await vi.waitFor(() => expect(mocks.createFileReadStream).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).not.toHaveBeenCalled();
    expect(mocks.copyFile).not.toHaveBeenCalled();
    release();
    await held;
    await expect(upload).resolves.toMatchObject({ id: file.resource_id });
    expect(readFile).toHaveBeenCalledOnce();
    expect(mocks.copyFile).toHaveBeenCalledOnce();
  });

  it("leaves room in the parser queue for an interactive parse while a DOCX batch waits", async () => {
    // Nine validations against a held parser: more than the parser queue
    // admits. Only one may sit in that queue; an interactive request arriving
    // meanwhile must be queued (and served first), not refused as busy.
    const bytes = await minimalDocxBytes();
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const file = { ...baseFile, file_type: "docx", expected_size_bytes: bytes.length };
    let release!: () => void;
    const held = withExtractionSlot({}, () => new Promise<void>((resolve) => { release = resolve; }));
    // One database per upload: the uploads interleave, and each reads its
    // document (none yet), then updates it.
    const dbs = Array.from({ length: 9 }, () => fakeDb({ documents: [{ data: null }, { data: { id: file.resource_id } }] }));
    const uploads = dbs.map((db) => processUploadFile(db as never, baseSession, file));
    const order: string[] = [];
    void uploads[0]!.then(() => order.push("upload"), () => order.push("upload"));
    await vi.waitFor(() => expect(mocks.createFileReadStream).toHaveBeenCalledTimes(9));
    const interactive = withExtractionRequest(async () => { order.push("interactive"); });
    const refused = vi.fn();
    void interactive.catch(refused);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(refused).not.toHaveBeenCalled();
    release();
    await held;
    await interactive;
    const outcomes = await Promise.allSettled(uploads);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(Array(9).fill("fulfilled"));
    expect(order[0]).toBe("interactive");
  });

  describe("page counts of an uploaded PDF are read by the parser process", () => {
    const replaceSession = {
      ...baseSession, purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v", expected_content_sha256: undefined },
    };

    async function replaceWithPdf(bytes: Buffer) {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
      const db = fakeDb({ document_versions: [
        { data: { id: "v", storage_path: "old/key", content_sha256: null } },
        { data: { id: "v" } },
      ] });
      const result = await processUploadFile(db as never, replaceSession as never, {
        ...baseFile, expected_size_bytes: bytes.length,
      });
      return { db, result };
    }

    it("takes both numbers from one parse of the file, without opening it with pdf.js in this process", async () => {
      const parse = vi.spyOn(EXTRACTION_OPS, "pdfTextlessPages").mockResolvedValue({ pages: [2], total: 3 });
      try {
        const { db } = await replaceWithPdf(buildOnePagePdf());
        expect(parse).toHaveBeenCalledTimes(1);
        expect(db.calls).toContainEqual(expect.objectContaining({
          table: "document_versions", operation: "update",
          payload: expect.objectContaining({ page_count: 3, textless_page_count: 1 }),
        }));
      } finally { parse.mockRestore(); }
    });

    it("leaves the counts unknown and carries on when the parser refuses the file for a limit", async () => {
      const parse = vi.spyOn(EXTRACTION_OPS, "pdfTextlessPages")
        .mockRejectedValue(new ExtractionLimitError("parser deadline exceeded"));
      try {
        const { db, result } = await replaceWithPdf(buildOnePagePdf());
        expect(result).toEqual({ id: "v" });
        expect(db.calls).toContainEqual(expect.objectContaining({
          table: "document_versions", operation: "update",
          payload: expect.objectContaining({ page_count: null, textless_page_count: null }),
        }));
      } finally { parse.mockRestore(); }
    });

    it("leaves the counts unknown when the parser cannot read the PDF", async () => {
      const parse = vi.spyOn(EXTRACTION_OPS, "pdfTextlessPages").mockRejectedValue(new Error("document_text_pdf_unreadable"));
      try {
        const { db } = await replaceWithPdf(buildOnePagePdf());
        expect(db.calls).toContainEqual(expect.objectContaining({
          table: "document_versions", operation: "update",
          payload: expect.objectContaining({ page_count: null, textless_page_count: null }),
        }));
      } finally { parse.mockRestore(); }
    });

    it("hands a busy parser back to the job so it is requeued", async () => {
      const parse = vi.spyOn(EXTRACTION_OPS, "pdfTextlessPages").mockRejectedValue(new ExtractionBusyError());
      try {
        await expect(replaceWithPdf(buildOnePagePdf())).rejects.toBeInstanceOf(ExtractionBusyError);
      } finally { parse.mockRestore(); }
    });

    it("asks the parser, not pdf.js here, whether a file without a PDF header still opens", async () => {
      const parse = vi.spyOn(EXTRACTION_OPS, "pdfTextlessPages").mockResolvedValue({ pages: [], total: 1 });
      try {
        const bytes = Buffer.concat([Buffer.from("x".repeat(1100)), buildOnePagePdf()]);
        mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
        const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id } }] });
        await processUploadFile(db as never, baseSession, { ...baseFile, expected_size_bytes: bytes.length });
        expect(parse).toHaveBeenCalled();
      } finally { parse.mockRestore(); }
    });
  });

  it("requeues a DOCX the parser stayed too busy for without spending an attempt or reporting", async () => {
    const parse = vi.spyOn(EXTRACTION_OPS, "validateDocxPackage").mockRejectedValueOnce(new ExtractionBusyError());
    const bytes = await minimalDocxBytes();
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const file = { ...baseFile, file_type: "docx", expected_size_bytes: bytes.length };
    const job = { id: "job-1", session_id: baseSession.id, file_id: file.id, attempts: 2, locked_by: "worker-1" };
    const db = fakeDb({
      upload_processing_jobs: Array.from({ length: 4 }, () => ({ data: job })),
      upload_sessions: [{ data: baseSession }],
      upload_session_files: [{ data: file }],
    });
    const startedAt = Date.now();
    try {
      await processUploadJob(db as never, job.id, "worker-1");
    } finally { parse.mockRestore(); }
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "upload_processing_jobs",
      payload: expect.objectContaining({ status: "queued", attempts: 1 }),
    }));
    // The worker is told when the deferral ends (30 s), so an idle loop
    // claims the job then instead of at its next poll.
    expect(mocks.notifyUploadJobDueAt).toHaveBeenCalledOnce();
    const deferredUntil = mocks.notifyUploadJobDueAt.mock.calls[0][0] as number;
    expect(deferredUntil).toBeGreaterThanOrEqual(startedAt + 30_000);
    expect(deferredUntil).toBeLessThanOrEqual(Date.now() + 30_000);
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "upload_session_files", payload: expect.objectContaining({ status: "uploaded" }),
    }));
    expect(db.calls.some((call) => (call.payload as { status?: string })?.status === "error")).toBe(false);
    expect(mocks.reportError).not.toHaveBeenCalled();
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed", null, "invalid_docx_package", false],
    ["deadline", new ExtractionLimitError("parser deadline exceeded"), "document_too_large", false],
    ["memory", new ExtractionLimitError("parser memory budget exceeded"), "document_too_large", false],
    ["off-mode allocation", new RangeError("Array buffer allocation failed"), "document_too_large", false],
    ["unexpected child exit", new Error("extraction process exited without a result"), "processing_failed", true],
  ] as const)("classifies DOCX %s without destination mutations", async (_label, error, code, retry) => {
    const parse = vi.spyOn(EXTRACTION_OPS, "validateDocxPackage");
    if (error) parse.mockRejectedValueOnce(error);
    else parse.mockResolvedValueOnce({ text: "", valid: false });
    const bytes = await minimalDocxBytes();
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const file = { ...baseFile, file_type: "docx", filename: "ordinary.docx", expected_size_bytes: bytes.length };
    const job = { id: "job-1", session_id: baseSession.id, file_id: file.id, attempts: 1, locked_by: "worker-1" };
    const db = fakeDb({
      upload_processing_jobs: Array.from({ length: 8 }, () => ({ data: job })),
      upload_sessions: [{ data: baseSession }],
      upload_session_files: [{ data: file }],
    });
    try {
      await processUploadJob(db as never, job.id, "worker-1");
      expect(db.calls).toContainEqual(expect.objectContaining({ table: "upload_session_files", payload: expect.objectContaining({ status: "error", error_code: code }) }));
      expect(db.calls.some((call) => call.table === "upload_processing_jobs" && (call.payload as { status?: string })?.status === "queued")).toBe(retry);
      // No document is created, but the failure runs the same destination
      // cleanup as any other, so a row an earlier attempt left behind is closed.
      expect(db.calls.some((call) => call.table === "documents" && call.operation === "upsert")).toBe(false);
      expect(db.calls).toContainEqual(expect.objectContaining({
        table: "documents", operation: "update", payload: expect.objectContaining({ status: "error" }),
      }));
      expect(db.from).not.toHaveBeenCalledWith("document_versions");
      expect(mocks.copyFile).not.toHaveBeenCalled();
      expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
      expect(mocks.uploadFileFromPath).not.toHaveBeenCalled();
      expect(await readdir(processingTempRoot)).toEqual([]);
    } finally { parse.mockRestore(); }
  });

  it("closes the document an earlier attempt created when a reclaimed DOCX job fails validation", async () => {
    // Attempt 1 validated, upserted the document row and stamped the marker,
    // then lost its worker mid-conversion. The reclaimed job validates again;
    // this time the parser's budget runs out. The document must not stay
    // "processing" forever because the failure happened before the destination.
    const parse = vi.spyOn(EXTRACTION_OPS, "validateDocxPackage")
      .mockRejectedValueOnce(new ExtractionLimitError("parser deadline exceeded"));
    const bytes = await minimalDocxBytes();
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const file = {
      ...baseFile, file_type: "docx", filename: "ordinary.docx", expected_size_bytes: bytes.length,
      status: "processing", document_created_at: "2026-11-11T10:00:00.000Z",
    };
    const job = { id: "job-1", session_id: baseSession.id, file_id: file.id, attempts: 2, locked_by: "worker-1" };
    const db = fakeDb({
      upload_processing_jobs: Array.from({ length: 8 }, () => ({ data: job })),
      upload_sessions: [{ data: baseSession }],
      upload_session_files: [{ data: file }],
      // The row has no version yet, so the guarded delete removes it.
      documents: [{ data: { id: file.resource_id } }],
    });
    try {
      await processUploadJob(db as never, job.id, "worker-1");
    } finally { parse.mockRestore(); }
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "upload_session_files", payload: expect.objectContaining({ status: "error", error_code: "document_too_large" }),
    }));
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "documents", operation: "update", payload: expect.objectContaining({ status: "error" }),
    }));
    expect(db.calls).toContainEqual(expect.objectContaining({ table: "documents", operation: "delete" }));
    expect(mocks.deleteFile).toHaveBeenCalledWith(`documents/${baseSession.user_id}/${file.resource_id}/source.docx`);
    expect(db.calls.some((call) => call.table === "documents" && call.operation === "upsert")).toBe(false);
    expect(db.calls.some((call) => (call.payload as { status?: string })?.status === "queued")).toBe(false);
  });

  it("keeps the files of a version an earlier attempt committed when a reclaimed DOCX job fails", async () => {
    // Attempt 1 got as far as create_document_version, which set
    // current_version_id, then lost its worker before marking the upload
    // completed. The reclaimed attempt's validation fails terminally. The
    // guarded row delete keeps the document, so its version's source and
    // rendition objects must survive too.
    const parse = vi.spyOn(EXTRACTION_OPS, "validateDocxPackage")
      .mockRejectedValueOnce(new ExtractionLimitError("parser memory budget exceeded"));
    const bytes = await minimalDocxBytes();
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const file = {
      ...baseFile, file_type: "docx", filename: "ordinary.docx", expected_size_bytes: bytes.length,
      status: "processing", document_created_at: "2026-11-11T10:00:00.000Z",
    };
    const job = { id: "job-1", session_id: baseSession.id, file_id: file.id, attempts: 2, locked_by: "worker-1" };
    const db = fakeDb({
      upload_processing_jobs: Array.from({ length: 8 }, () => ({ data: job })),
      upload_sessions: [{ data: baseSession }],
      upload_session_files: [{ data: file }],
      // current_version_id is set, so the guarded delete matches no row.
      documents: [{ data: null }],
    });
    try {
      await processUploadJob(db as never, job.id, "worker-1");
    } finally { parse.mockRestore(); }
    expect(db.calls).toContainEqual(expect.objectContaining({ table: "documents", operation: "delete" }));
    const documentKeys = mocks.deleteFile.mock.calls
      .map(([key]) => String(key))
      .filter((key) => key.startsWith(`documents/${baseSession.user_id}/${file.resource_id}/`));
    expect(documentKeys).toEqual([]);
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "upload_session_files", payload: expect.objectContaining({ status: "error", error_code: "document_too_large" }),
    }));
  });

  it("rejects a .docx upload that is a ZIP but not a Word package", async () => {
    const zip = new JSZip();
    zip.file("not-word.txt", "hello");
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() =>
      Readable.from([bytes]),
    );

    const db = fakeDb();
    await expect(
      processUploadFile(db as never, baseSession, {
        ...baseFile,
        filename: "fake.docx",
        file_type: "docx",
        content_type:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        expected_size_bytes: bytes.length,
      }),
    ).rejects.toThrow("invalid_docx_package");

    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it("rejects a DOCX whose package relationship points at another part", async () => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    const relationships = await zip.file("_rels/.rels")!.async("string");
    zip.file("_rels/.rels", relationships.replace('Target="word/document.xml"', 'Target="word/other.xml"'));
    zip.file("word/other.xml", "not a Word document");
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile,
      filename: "fake.docx",
      file_type: "docx",
      expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it("rejects a DOCX whose main part is not WordprocessingML", async () => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    zip.file("word/document.xml", '<document xmlns="urn:not-word"><body/></document>');
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile,
      filename: "fake.docx",
      file_type: "docx",
      expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it.each([
    ["no office-document relationship", (xml: string) => xml.replace(/<Relationship Id[^>]+\/>/, "")],
    ["wrong relationship type", (xml: string) => xml.replace(/\/officeDocument"/, '/image"')],
    ["external main relationship", (xml: string) => xml.replace('Target="', 'TargetMode="External" Target="')],
    ["external URL", (xml: string) => xml.replace('Target="word/', 'Target="https://example.invalid/word/')],
    ["network-path target", (xml: string) => xml.replace('Target="word/', 'Target="//docx.invalid/word/')],
    ["whitespace-prefixed network target", (xml: string) => xml.replace('Target="word/', 'Target=" //docx.invalid/word/')],
    ["backslash target", (xml: string) => xml.replace('word/document.xml"', 'word\\\\document.xml"')],
    ["unknown target mode", (xml: string) => xml.replace('Target="', 'TargetMode="Other" Target="')],
    ["missing target", (xml: string) => xml.replace('Target="word/document.xml"', "")],
    ["fragment target", (xml: string) => xml.replace('word/document.xml"', 'word/document.xml#part"')],
    ["wrong package namespace", (xml: string) => xml.replace('package/2006/relationships', 'package/2006/not-relationships')],
    ["extra colon in relationships root QName", (xml: string) => xml.replace(/Relationships/g, 'r:Relationships:extra').replace(/<Relationship /g, '<r:Relationship ').replace('xmlns=', 'xmlns:r=')],
    ["extra colon in relationship QName", (xml: string) => xml.replace(/Relationships/g, 'r:Relationships').replace(/<Relationship /g, '<r:Relationship:extra ').replace('xmlns=', 'xmlns:r=')],
    ["duplicate main relationships", (xml: string) => xml.replace(/(<Relationship Id[^>]+\/>)/, '$1$1')],
    ["malformed relationships XML", (xml: string) => xml.replace('</Relationships>', '')],
    ["entity declaration", (xml: string) => '<!DOCTYPE Relationships [<!ENTITY target SYSTEM "https://example.invalid/word/document.xml">]>' + xml.replace(/<\?xml[^>]+\?>/, '')],
  ])("rejects DOCX package XML with %s", async (_name, change) => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    zip.file("_rels/.rels", change(await zip.file("_rels/.rels")!.async("string")));
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it.each(["word/document.xml", "_rels/.rels", "[Content_Types].xml"])(
    "accepts whitespace before a processing instruction in %s",
    async (part) => {
      const zip = await JSZip.loadAsync(await minimalDocxBytes());
      const xml = await zip.file(part)!.async("string");
      zip.file(part, xml.replace("?>", '?>\n \t<?mso-application progid="Word.Document"?>'));
      const bytes = await zip.generateAsync({ type: "nodebuffer" });
      mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
      const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

      await expect(processUploadFile(db as never, baseSession, {
        ...baseFile, filename: "valid.docx", file_type: "docx", expected_size_bytes: bytes.length,
      })).resolves.toMatchObject({ id: baseFile.resource_id });
      expect(mocks.copyFile).toHaveBeenCalledOnce();
      expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
      expect(db.rpc).toHaveBeenCalledWith("create_document_version", expect.objectContaining({ p_activate: true }));
      expect(await readdir(processingTempRoot)).toEqual([]);
    },
  );

  it("hands a busy converter back to the job queue instead of storing the document without a rendition", async () => {
    mocks.officeFileToPdf.mockRejectedValue(new ExtractionBusyError());
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "valid.doc", file_type: "doc",
    })).rejects.toBeInstanceOf(ExtractionBusyError);
    expect(db.rpc).not.toHaveBeenCalledWith("create_document_version", expect.anything());
    expect(await readdir(processingTempRoot)).toEqual([]);
  });

  it.each([
    ["word/document.xml", "non-whitespace top-level text"],
    ["_rels/.rels", "non-whitespace top-level text"],
    ["[Content_Types].xml", "non-whitespace top-level text"],
    ["word/document.xml", "multiple roots"],
    ["_rels/.rels", "multiple roots"],
    ["[Content_Types].xml", "multiple roots"],
  ])("rejects %s with %s before a processing instruction", async (part, invalid) => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    const xml = await zip.file(part)!.async("string");
    const extra = invalid === "multiple roots" ? "<extra/>" : "not-whitespace";
    zip.file(part, xml.replace("?>", `?>\n${extra}\n<?mso-application progid="Word.Document"?>`));
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb();

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(await readdir(processingTempRoot)).toEqual([]);
  });

  it.each([
    ["word/document.xml", "w:document"],
    ["word/document.xml", "w:body"],
    ["_rels/.rels", "Relationships"],
    ["_rels/.rels", "Relationship"],
    ["[Content_Types].xml", "Types"],
    ["[Content_Types].xml", "Override"],
  ])("rejects whitespace-padded namespace on %s %s", async (part, element) => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    const xml = await zip.file(part)!.async("string");
    const declaration = xml.match(/xmlns(?::w)?="([^"]+)"/)![0];
    const paddedDeclaration = declaration.replace('="', '=" ').replace(/"$/, ' "');
    const isRoot = ["w:document", "Relationships", "Types"].includes(element);
    zip.file(part, isRoot
      ? xml.replace(declaration, paddedDeclaration)
      : xml.replace(new RegExp(`<${element}(?=[\\s>])`), `<${element} ${paddedDeclaration}`));
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(await readdir(processingTempRoot)).toEqual([]);
  });

  it.each([
    ["plain text", "not XML"],
    ["empty main part", ""],
    ["malformed main XML", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body></w:document>'],
    ["wrong main root", '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:styles>'],
    ["extra colon in document QName", '<w:document:extra xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document:extra>'],
    ["extra colon in body QName", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body:extra/></w:document>'],
    ["missing body", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'],
    ["wrong body namespace", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body xmlns:w="urn:not-word"/></w:document>'],
    ["duplicate document roots", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>'.repeat(2)],
    ["duplicate bodies", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/><w:body/></w:document>'],
    ["main XML DTD", '<!DOCTYPE document SYSTEM "https://example.invalid/word.dtd"><document xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><body/></document>'],
  ])("rejects DOCX main XML with %s", async (_name, xml) => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    zip.file("word/document.xml", xml);
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it.each([
    ["default namespace and empty body", '<document xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><body/></document>'],
    ["alternate prefixes", '<word:document xmlns:word="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:b="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><b:body/></word:document>'],
    ["strict namespace", '<w:document xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main"><w:body/></w:document>'],
  ])("accepts valid DOCX with %s", async (_name, xml) => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    zip.file("word/document.xml", xml);
    const relationships = await zip.file("_rels/.rels")!.async("string");
    zip.file("_rels/.rels", relationships
      .replace(/Relationships/g, 'r:Relationships')
      .replace(/<Relationship /g, '<r:Relationship ')
      .replace('xmlns=', 'xmlns:r=')
      .replace(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
        _name === "strict namespace"
          ? 'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument'
          : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
      )
      .replace('Target="word/', 'TargetMode="Internal" Target="/word/'));
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "valid.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).resolves.toMatchObject({ id: baseFile.resource_id });
    expect(mocks.copyFile).toHaveBeenCalledOnce();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
  });

  it("rejects invalid UTF-8 in the main XML", async () => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    const xml = await zip.file("word/document.xml")!.async("string");
    zip.file("word/document.xml", Buffer.concat([
      Buffer.from(xml.slice(0, xml.indexOf("Hello"))),
      Buffer.from([0xff]),
      Buffer.from(xml.slice(xml.indexOf("Hello") + "Hello".length)),
    ]));
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it.each(["utf16le", "utf16be"])("accepts a UTF-16 main document (%s)", async (encoding) => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    const xml = (await zip.file("word/document.xml")!.async("string"))
      .replace('encoding="UTF-8"', 'encoding="UTF-16"');
    const encoded = Buffer.from('\uFEFF' + xml, "utf16le");
    zip.file("word/document.xml", encoding === "utf16be" ? encoded.swap16() : encoded);
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "valid.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).resolves.toMatchObject({ id: baseFile.resource_id });
  });

  it("accepts a DOCX generated by the existing document library", async () => {
    const bytes = await Packer.toBuffer(new Document({
      sections: [{ children: [new Paragraph("Hello")] }],
    }));
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "generated.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).resolves.toMatchObject({ id: baseFile.resource_id });
    expect(mocks.copyFile).toHaveBeenCalledOnce();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
  });

  it.each(["_rels/.rels", "word/document.xml"])("rejects %s with forged decompressed size metadata", async (part) => {
    const bytes = withDeclaredZipEntrySize(await minimalDocxBytes(), part, 1);
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));

    await expect(processUploadFile(fakeDb() as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });
  it.each([
    ["prefixed root and override", '<ct:Types xmlns:ct="http://schemas.openxmlformats.org/package/2006/content-types"><ct:Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></ct:Types>'],
    ["different override prefix", '<ct:Types xmlns:ct="http://schemas.openxmlformats.org/package/2006/content-types"><part:Override xmlns:part="http://schemas.openxmlformats.org/package/2006/content-types" PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></ct:Types>'],
    ["Unicode prefixes", '<型:Types xmlns:型="http://schemas.openxmlformats.org/package/2006/content-types"><型:Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></型:Types>'],
  ])("accepts DOCX content-types with %s", async (_name, xml) => {
    const bytes = await minimalDocxBytes(xml);
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "valid.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).resolves.toMatchObject({ id: baseFile.resource_id });
    expect(mocks.copyFile).toHaveBeenCalledOnce();
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
  });

  it("rejects malformed content-types XML", async () => {
    const zip = await JSZip.loadAsync(await minimalDocxBytes());
    const contentTypes = await zip.file("[Content_Types].xml")!.async("string");
    zip.file("[Content_Types].xml", contentTypes.replace('</Types>', ''));
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: "fake.docx", file_type: "docx", expected_size_bytes: bytes.length,
    })).rejects.toThrow("invalid_docx_package");
  });

  it("rejects a .docx upload whose content type is not assigned to word/document.xml", async () => {
    const bytes = await minimalDocxBytes(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <!-- application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml -->
</Types>`,
    );
    mocks.createFileReadStream.mockImplementation(() =>
      Readable.from([bytes]),
    );

    await expect(
      processUploadFile(fakeDb() as never, baseSession, {
        ...baseFile,
        filename: "fake.docx",
        file_type: "docx",
        content_type:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        expected_size_bytes: bytes.length,
      }),
    ).rejects.toThrow("invalid_docx_package");

    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it.each(["docx", "pptx"])("stores a new .%s as it is: no LibreOffice and no PDF rendition", async (fileType) => {
    const bytes = fileType === "docx" ? await minimalDocxBytes() : Buffer.from("deck");
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: { id: baseFile.resource_id }, error: null }] });

    await expect(processUploadFile(db as never, baseSession, {
      ...baseFile, filename: `file.${fileType}`, file_type: fileType, expected_size_bytes: bytes.length,
    })).resolves.toMatchObject({ pdf_storage_path: null });

    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    expect(mocks.uploadFileFromPath).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenCalledWith("create_document_version", expect.objectContaining({
      p_version: expect.objectContaining({ file_type: fileType, pdf_storage_path: null }),
    }));
  });

  it.each(["doc", "ppt"])("converts a .%s from temporary paths and streams the PDF upload", async (fileType) => {
    const document = {
      id: baseFile.resource_id,
      user_id: baseSession.user_id,
      folder_id: null,
      library_folder_id: null,
    };
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: document, error: null }] });
    mocks.officeFileToPdf.mockImplementation(
      async (inputPath: string, outputDirectory: string) => {
        expect(inputPath).toBe(join(outputDirectory, `source.${fileType}`));
        expect(await readFile(inputPath)).toEqual(pdfBytes);
        return join(outputDirectory, "source.pdf");
      },
    );

    await processUploadFile(db as never, baseSession, {
      ...baseFile, filename: `contract.${fileType}`, file_type: fileType,
    });

    expect(mocks.officeFileToPdf).toHaveBeenCalledOnce();
    expect(mocks.uploadFileFromPath).toHaveBeenCalledWith(
      expect.stringMatching(/^converted-pdfs\//),
      expect.stringMatching(/source\.pdf$/),
      "application/pdf",
    );
  });

  it("keeps the upload and reports a missing LibreOffice once, as a warning grouped by file type", async () => {
    // The worker on a host without soffice.
    const officeFile = {
      ...baseFile,
      filename: "PRIVATE_NAME.doc",
      file_type: "doc",
      content_type: "application/msword",
    };
    const document = {
      id: officeFile.resource_id,
      user_id: baseSession.user_id,
      folder_id: null,
      library_folder_id: null,
    };
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: document, error: null }] });
    mocks.officeFileToPdf.mockRejectedValue(
      Object.assign(new Error("LibreOffice (soffice) was not found"), {
        code: "conversion_unavailable",
      }),
    );
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const result = await processUploadFile(db as never, baseSession, officeFile);

    expect(result).toMatchObject({ id: officeFile.resource_id });
    expect(mocks.uploadFileFromPath).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledOnce();
    const [, payload] = consoleError.mock.calls[0]!;
    const logged = (payload as { error: unknown }).error;
    expect(diagnosticErrorTags(logged)).toEqual({
      failure_code: "conversion_unavailable",
    });
    expect(payload).toMatchObject({
      documentId: document.id,
      fileType: "doc",
    });
    // Extension only: the filename never reaches the log.
    expect(JSON.stringify(payload)).not.toContain("PRIVATE_NAME");
  });

  it("creates an idempotent skill asset as a document using its reserved resource id", async () => {
    const asset = {
      id: baseFile.resource_id,
      skill_id: "55555555-5555-4555-8555-555555555555",
      filename: baseFile.filename,
    };
    const db = fakeDb({
      documents: [{ data: null, error: null }, { data: asset, error: null }],
    });

    const result = await processUploadFile(
      db as never,
      {
        ...baseSession,
        purpose: "document_create",
        destination: { scope: "skill", skill_id: asset.skill_id },
      },
      baseFile,
    );

    expect(db.from).toHaveBeenCalledWith("documents");
    expect(db.rpc).toHaveBeenCalledWith("create_document_version", expect.objectContaining({ p_activate: true }));
    expect(result).toMatchObject({
      id: asset.id,
      skill_id: asset.skill_id,
      filename: asset.filename,
    });
    expect(mocks.copyFile).toHaveBeenCalledOnce();
  });

  it.each(["docx", "pdf"])("keeps the document's name on a new version, with the extension of the .%s that came", async (fileType) => {
    const bytes = fileType === "docx" ? await minimalDocxBytes() : pdfBytes;
    mocks.createFileReadStream.mockImplementation(() => Readable.from([bytes]));
    const db = fakeDb({
      documents: [{ data: { current_version_id: "v" }, error: null }],
      document_versions: [{ data: { filename: "Contrato.docx" }, error: null }],
    });

    const result = await processUploadFile(
      db as never,
      {
        ...baseSession,
        purpose: "document_version_create",
        // A page opened before this rule still names the version: it is not read.
        destination: {
          document_id: "55555555-5555-4555-8555-555555555555",
          filename: `Otro nombre.${fileType}`,
        },
      },
      { ...baseFile, filename: `Otro nombre.${fileType}`, file_type: fileType, expected_size_bytes: bytes.length },
    );

    expect(result).toMatchObject({ id: baseFile.resource_id, filename: `Contrato.${fileType}` });
    expect(mocks.copyFile).toHaveBeenCalledWith(
      baseFile.sealed_storage_path,
      expect.stringContaining("55555555-5555-4555-8555-555555555555"),
    );
    expect(db.rpc).toHaveBeenCalledWith("create_document_version", expect.objectContaining({ p_document_id: "55555555-5555-4555-8555-555555555555" }));
  });

  describe("an editor save: a new user_edit version on top of its base", () => {
    const documentId = "55555555-5555-4555-8555-555555555555";
    const baseVersionId = "77777777-7777-4777-8777-777777777777";
    // A Word save must be a real package: DOCX uploads are validated now.
    let docxBytes: Buffer;
    let docxFile: typeof baseFile & { filename: string; file_type: string; content_type: string; expected_size_bytes: number };
    beforeAll(async () => {
      docxBytes = await minimalDocxBytes();
      docxFile = {
        ...baseFile,
        filename: "edited.docx",
        file_type: "docx",
        content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        expected_size_bytes: docxBytes.length,
      };
    });
    const editSession = {
      ...baseSession,
      purpose: "document_version_create" as const,
      destination: { document_id: documentId, base_version_id: baseVersionId },
    };
    // The version the save was made on is read for its seal (default: not held).
    const notHeld = { id: baseVersionId, training_author_user_id: null, training_stage: null, content_sha256: "h" };
    const versionDb = (base: Record<string, unknown> = notHeld, stages: unknown[] = [], org: string | null = null, approvals: unknown[] = []) => fakeDb({
      // The name the document keeps is read first; the workspace when the version is written.
      documents: [{ data: { current_version_id: baseVersionId }, error: null }, { data: { org_id: org, project_id: null }, error: null }],
      document_versions: [
        { data: null, error: null },
        { data: { version_number: 2 }, error: null },
        { data: { id: baseFile.resource_id }, error: null },
      ],
    }, { document_versions: [base], training_stages: stages, training_version_approvals: approvals });

    it("creates a NEW version with source user_edit, tied to its base, without touching any other version or building a PDF", async () => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([docxBytes]));
      const db = versionDb();
      await processUploadFile(db as never, editSession, docxFile);
      const [name, args] = db.rpc.mock.calls[0] as [string, { p_version: Record<string, unknown> }];
      expect(name).toBe("create_document_version");
      expect(args.p_version).toMatchObject({
        source: "user_edit",
        base_version_id: baseVersionId,
        pdf_storage_path: null,
        content_sha256: createHash("sha256").update(docxBytes).digest("hex"),
      });
      expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
    });

    it("writes only a new version (RPC): no version row is updated, replaced or deleted, so the base keeps its file and SHA", async () => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([docxBytes]));
      const db = scriptedDb([{ data: { current_version_id: baseVersionId } }, { data: { filename: "Contrato.docx" } }, { data: [notHeld] }, { data: { org_id: null, project_id: null } }]);
      await processUploadFile(db as never, editSession, docxFile);
      expect(db.rpc).toHaveBeenCalledOnce();
      expect(db.calls.filter((call) => call.operation && call.operation !== "select")).toEqual([]);
      expect(mocks.deleteFile).not.toHaveBeenCalled();
    });

    const sealedByOther = { ...notHeld, training_author_user_id: "other-trainee", training_stage: "pasante" };
    const approved = [{ document_version_id: baseVersionId, content_sha256: "h" }];
    const pasante = [{ practice: null, stage: "pasante" }];
    it.each([
      ["a pasante", "held under another pasante", sealedByOther, pasante, [], "other-trainee"],
      ["a lawyer", "held under a pasante", sealedByOther, [], [], "other-trainee"],
      ["a pasante", "sealed and approved", sealedByOther, pasante, approved, baseSession.user_id],
      ["a lawyer", "sealed and approved", sealedByOther, [], approved, null],
      ["a pasante", "never sealed", notHeld, pasante, [], baseSession.user_id],
      ["a lawyer", "never sealed", notHeld, [], [], null],
    ])("%s saving on a version %s: the new version is held under whom its base and its maker say", async (_who, _what, base, stages, approvals, heldUnder) => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([docxBytes]));
      const db = versionDb(base, stages, "org-1", approvals);
      await processUploadFile(db as never, editSession, docxFile);
      const version = (db.rpc.mock.calls[0]![1] as { p_version: Record<string, unknown> }).p_version;
      if (heldUnder) expect(version).toMatchObject({ training_author_user_id: heldUnder, training_stage: "pasante" });
      else {
        expect(version).not.toHaveProperty("training_author_user_id");
        expect(version).not.toHaveProperty("training_stage");
      }
    });

    it("does not write a version when the version it was made on cannot be read", async () => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([docxBytes]));
      const db = fakeDb({ documents: [{ data: { org_id: "org-1", project_id: null }, error: null }] });
      await expect(processUploadFile(db as never, editSession, docxFile)).rejects.toMatchObject({ kind: "training.copy_source_missing" });
      expect(db.rpc).not.toHaveBeenCalled();
    });

    it("an ordinary upload is a user_upload with no base", async () => {
      const db = versionDb();
      await processUploadFile(db as never, { ...baseSession, purpose: "document_version_create", destination: { document_id: documentId } }, baseFile);
      const args = db.rpc.mock.calls[0]![1] as { p_version: Record<string, unknown> };
      expect(args.p_version).toMatchObject({ source: "user_upload" });
      expect(args.p_version).not.toHaveProperty("base_version_id");
    });

    it("refuses with document_changed when the document moved on", async () => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([docxBytes]));
      const db = versionDb();
      db.rpc.mockResolvedValueOnce({ data: null, error: { message: "document_version_conflict" } });
      await expect(processUploadFile(db as never, editSession, docxFile)).rejects.toMatchObject({
        message: "document_changed",
      });
    });

    it("an unrelated database failure is not reported as a conflict", async () => {
      mocks.createFileReadStream.mockImplementation(() => Readable.from([docxBytes]));
      const db = versionDb();
      db.rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
      await expect(processUploadFile(db as never, editSession, docxFile)).rejects.toMatchObject({ message: "boom" });
    });
  });

  it("replaces a document version; its trigger owns obsolete-object cleanup", async () => {
    const versionId = "55555555-5555-4555-8555-555555555555";
    const updatedVersion = {
      id: versionId,
      version_number: 2,
      source: "user_upload",
      filename: baseFile.filename,
    };
    const db = fakeDb({
      document_versions: [
        {
          data: {
            id: versionId,
            storage_path: "old/source.docx",
            pdf_storage_path: "old/rendition.pdf",
            version_number: 2,
            source: "user_upload",
          },
          error: null,
        },
        { data: updatedVersion, error: null },
      ],
    });

    const result = await processUploadFile(
      db as never,
      {
        ...baseSession,
        purpose: "document_version_replace",
        destination: {
          document_id: "66666666-6666-4666-8666-666666666666",
          version_id: versionId,
        },
      },
      { ...baseFile, filename: "replacement.pdf" },
    );

    expect(result).toEqual(updatedVersion);
    expect(mocks.deleteFile).not.toHaveBeenCalled();
  });

  describe("pasante seal", () => {
    const orgDoc = { data: { org_id: "org-1", project_id: null }, error: null };
    const pasante = [{ practice: null, stage: "pasante" }];
    const sealed = { training_author_user_id: baseSession.user_id, training_stage: "pasante" };
    const unsealed = (row: Record<string, unknown>) => {
      expect(row).not.toHaveProperty("training_author_user_id");
      expect(row).not.toHaveProperty("training_stage");
    };
    const document = { id: baseFile.resource_id, user_id: baseSession.user_id, folder_id: null, library_folder_id: null };
    const newVersionSession = {
      ...baseSession,
      purpose: "document_version_create" as const,
      destination: { document_id: "55555555-5555-4555-8555-555555555555" },
    };
    const newVersionDb = (stages: unknown[]) => fakeDb({
      documents: [{ data: { current_version_id: "v" }, error: null }, orgDoc],
      document_versions: [
        { data: null, error: null },
        { data: { version_number: 2 }, error: null },
        { data: { id: baseFile.resource_id }, error: null },
      ],
    }, { training_stages: stages });
    const rpcVersion = (db: { rpc: { mock: { calls: unknown[][] } } }) =>
      (db.rpc.mock.calls[0]![1] as { p_version: Record<string, unknown> }).p_version;

    it("seals a new document's V1 for a pasante", async () => {
      const db = fakeDb({ documents: [orgDoc, { data: document, error: null }] }, { training_stages: pasante });
      await processUploadFile(db as never, baseSession, baseFile);
      expect(rpcVersion(db)).toMatchObject(sealed);
    });

    it("does not seal a new document's V1 for a lawyer", async () => {
      const db = fakeDb({ documents: [orgDoc, { data: document, error: null }] }, { training_stages: [] });
      await processUploadFile(db as never, baseSession, baseFile);
      unsealed(rpcVersion(db));
    });

    it("seals a new version for a pasante", async () => {
      const db = newVersionDb(pasante);
      await processUploadFile(db as never, newVersionSession, baseFile);
      expect(rpcVersion(db)).toMatchObject(sealed);
    });

    it("does not seal a new version for a lawyer", async () => {
      const db = newVersionDb([]);
      await processUploadFile(db as never, newVersionSession, baseFile);
      unsealed(rpcVersion(db));
    });

    it.each([
      ["a pasante", [orgDoc, { data: pasante }], true],
      ["a lawyer", [orgDoc, { data: [] }], false],
    ])("%s replacing a version: the update payload is sealed only for the pasante", async (_who, reads, isSealed) => {
      const db = scriptedDb([{ data: { id: "v", storage_path: "old/source.pdf" } }, ...reads, { data: { id: "v" } }]);
      await processUploadFile(db as never, {
        ...baseSession, purpose: "document_version_replace",
        destination: { document_id: "doc", version_id: "v" },
      }, baseFile);
      const patch = db.calls.find((call) => call.operation === "update")?.payload as Record<string, unknown>;
      if (isSealed) expect(patch).toMatchObject(sealed);
      else unsealed(patch);
    });
  });

  it("rejects a sealed object whose size no longer matches the reservation", async () => {
    mocks.createFileReadStream.mockImplementation(() =>
      Readable.from([Buffer.from([1, 2])]),
    );

    await expect(
      processUploadFile(fakeDb() as never, baseSession, baseFile),
    ).rejects.toThrow("sealed_upload_size_mismatch");
    expect(mocks.uploadFileFromPath).not.toHaveBeenCalled();
  });

  it.each([
    ["docx", false],
    ["pptx", false],
    ["doc", true],
    ["ppt", true],
  ])("replaces .%s bytes and drops the obsolete rendition (new PDF: %s)", async (fileType, converts) => {
    const officeBytes = fileType === "docx" ? await minimalDocxBytes() : Buffer.from("office bytes");
    mocks.createFileReadStream.mockImplementation(() => Readable.from([officeBytes]));
    const db = scriptedDb([
      { data: { id: "v", filename: `Contrato.${fileType}`, storage_path: `old/source.${fileType}`, pdf_storage_path: "old/rendition.pdf", content_sha256: "a".repeat(64) } },
      { data: null },
      { data: { id: "v" } },
    ]);
    expect(await processUploadFile(db as never, {
      ...baseSession,
      purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v", expected_content_sha256: "a".repeat(64) },
    }, {
      ...baseFile,
      filename: `edited.${fileType}`,
      file_type: fileType,
      expected_size_bytes: officeBytes.length,
    })).toEqual({ id: "v" });

    expect(mocks.copyFile).toHaveBeenCalledOnce();
    expect(mocks.officeFileToPdf).toHaveBeenCalledTimes(converts ? 1 : 0);
    expect(mocks.uploadFileFromPath).toHaveBeenCalledTimes(converts ? 1 : 0);
    expect(db.calls).toContainEqual(expect.objectContaining({
      table: "document_versions", operation: "update",
      payload: expect.objectContaining({
        storage_path: expect.stringMatching(new RegExp(`/versions/[^/]+\\.${fileType}$`)),
        filename: `Contrato.${fileType}`,
        content_sha256: createHash("sha256").update(officeBytes).digest("hex"),
        pdf_storage_path: converts ? expect.stringContaining("converted-pdfs/") : null,
        page_count: null,
      }),
    }));
  });

  it("keeps a PDF source as its own rendition", async () => {
    const db = scriptedDb([
      { data: { id: "v", storage_path: "old/source.pdf" } },
      { data: null },
      { data: { id: "v" } },
    ]);
    await processUploadFile(db as never, {
      ...baseSession, purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v" },
    }, baseFile);
    const patch = db.calls.find((call) => call.operation === "update")?.payload as Record<string, unknown>;
    expect(patch.pdf_storage_path).toBe(patch.storage_path);
    expect(mocks.officeFileToPdf).not.toHaveBeenCalled();
  });

  it("rejects a stale editor save before copying any replacement bytes", async () => {
    const db = fakeDb({ document_versions: [{ data: { id: "v", storage_path: "old/key", content_sha256: "b".repeat(64) } }] });
    await expect(processUploadFile(db as never, {
      ...baseSession, purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v", expected_content_sha256: "a".repeat(64) },
    }, baseFile)).rejects.toThrow("document_changed");
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it("treats an already-committed editor save as a successful retry", async () => {
    const current = { id: "v", storage_path: "saved/key", content_sha256: createHash("sha256").update(pdfBytes).digest("hex") };
    const db = fakeDb({ document_versions: [{ data: current }] });
    expect(await processUploadFile(db as never, {
      ...baseSession, purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v", expected_content_sha256: "a".repeat(64) },
    }, baseFile)).toMatchObject({ id: "v" });
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it("reports a concurrent update during conversion and records orphaned replacement objects", async () => {
    const db = fakeDb({ document_versions: [
      { data: { id: "v", storage_path: "old/key", content_sha256: "a".repeat(64) } },
      { data: null, error: null },
    ] });
    const thrown = await processUploadFile(db as never, {
      ...baseSession, purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v", expected_content_sha256: "a".repeat(64) },
    }, baseFile).catch((error: unknown) => error);
    expect(thrown).toMatchObject({ message: "document_changed" });
    // The kind, not the message, is what reaches the report line.
    expect(diagnosticErrorTags(thrown)).toEqual({ error_kind: "upload.document_changed" });
  });

  it("hashes legacy stored bytes when the version has no recorded checksum", async () => {
    const db = fakeDb({ document_versions: [
      { data: { id: "v", storage_path: "old/key", content_sha256: null } },
      { data: { id: "v" } },
    ] });
    const expected = createHash("sha256").update(pdfBytes).digest("hex");
    expect(await processUploadFile(db as never, {
      ...baseSession, purpose: "document_version_replace",
      destination: { document_id: "doc", version_id: "v", expected_content_sha256: expected },
    }, baseFile)).toEqual({ id: "v" });
    expect(mocks.createFileReadStream).toHaveBeenCalledWith("old/key");
  });

  // The upsert that makes a retry idempotent is also what brings a document
  // the user deleted mid-processing back from the dead. Only a row this
  // upload already wrote (marker set) can have been deleted.
  it("refuses to recreate a document deleted while the upload was processing", async () => {
    const db = scriptedDb([{ data: null, error: null }]);

    const thrown = await processUploadFile(
      db as never,
      baseSession,
      createdFile,
    ).catch((error: unknown) => error);
    expect(thrown).toMatchObject({ message: expect.stringMatching(/document_deleted/) });
    expect(diagnosticErrorTags(thrown)).toEqual({ error_kind: "upload.document_deleted" });

    expect(db.calls.some((call) => call.operation === "upsert")).toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
    // Nothing was written to the destination either.
    expect(mocks.copyFile).not.toHaveBeenCalled();
  });

  it("stops when the destination vanishes between the copy and the version insert", async () => {
    const db = fakeDb();
    db.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "document_not_found" },
    } as never);

    await expect(
      processUploadFile(db as never, baseSession, baseFile),
    ).rejects.toThrow(/document_deleted/);
  });

  // The other half of the same race, which the attempt counter got wrong: a
  // first attempt that failed BEFORE the row existed (storage read, org
  // lookup, the upsert itself) leaves nothing to delete. The retry must
  // create the document, not report it deleted and give up.
  it("creates the document on a retry whose first attempt never wrote the row", async () => {
    const document = {
      id: baseFile.resource_id,
      user_id: baseSession.user_id,
      folder_id: null,
      library_folder_id: null,
    };
    // No marker on the file row, and no documents row either: the lookup
    // must not even be consulted, so the only scripted `documents` result is
    // the post-upsert update.
    const db = fakeDb({ documents: [{ data: null, error: null }, { data: document, error: null }] });

    const result = await processUploadFile(db as never, baseSession, {
      ...baseFile,
      document_created_at: null,
    });

    expect(result).toMatchObject({ id: baseFile.resource_id });
    // The row was written, and the marker recorded so the NEXT retry checks
    // for deletion instead of recreating.
    expect(db.from).toHaveBeenCalledWith("documents");
    expect(db.from).toHaveBeenCalledWith("upload_session_files");
    expect(mocks.enqueueStorageCleanup).not.toHaveBeenCalled();
  });

  it("stamps the marker only after the documents upsert succeeded", async () => {
    const db = scriptedDb([
      // documents.upsert fails (transient database error).
      { error: { code: "57P01", message: "terminating connection" } },
    ]);

    await expect(
      processUploadFile(db as never, baseSession, baseFile),
    ).rejects.toMatchObject({ code: "57P01" });

    const stamped = db.calls.some(
      (call) =>
        call.table === "upload_session_files" &&
        call.operation === "update" &&
        "document_created_at" in ((call.payload as object) ?? {}),
    );
    expect(stamped).toBe(false);
  });

  it("names a sealed object the store cannot serve as upload.sealed_missing", async () => {
    const { StorageOperationError } = await import("../../../lib/storage.js");
    const storageError = new StorageOperationError("download", {
      cause: Object.assign(new Error("gone"), { name: "NoSuchKey" }),
    });
    mocks.createFileReadStream.mockImplementation(() =>
      Readable.from(
        (async function* () {
          throw storageError;
        })(),
      ),
    );
    const db = fakeDb();

    const thrown = await processUploadFile(db as never, baseSession, baseFile)
      .catch((error: unknown) => error);

    expect(thrown).toMatchObject({ message: "sealed_upload_not_found", kind: "upload.sealed_missing", cause: storageError });
    // The deepest kind on the chain is the one reported: the store's own
    // answer, with its code; the wrapper's kind stays on the thrown object.
    expect(diagnosticErrorTags(thrown)).toEqual({
      error_kind: "storage.download_failed",
      storage_operation: "download",
      failure_code: "NoSuchKey",
    });
  });

  it("writes a matter's index once, when the last file of a session is processed", async () => {
    const projectId = "66666666-6666-4666-8666-666666666666";
    const files: Row[] = [1, 2].map((n) => ({
      ...baseFile,
      id: `22222222-2222-4222-8222-22222222222${n}`,
      resource_id: `33333333-3333-4333-8333-33333333333${n}`,
      filename: `alfa-${n}.pdf`,
    }));
    const tables: Record<string, Row[]> = {
      upload_sessions: [{ ...baseSession, destination: { scope: "project", project_id: projectId } }],
      upload_session_files: files,
      upload_processing_jobs: files.map((file, i) => ({ id: `job-${i}`, session_id: baseSession.id, file_id: file.id, attempts: 1, status: "running", locked_by: "worker-1" })),
      projects: [{ id: projectId, org_id: null }],
      documents: [],
      document_versions: [],
      user_profiles: [],
    };
    const db = {
      ...(memoryDb(tables).db as object),
      // What the database answers: completed once no file is left.
      rpc: async (name: string, args: { p_version?: Row }) =>
        name === "refresh_upload_session_status"
          ? { data: tables.upload_session_files.every((file) => file.status === "completed") ? "completed" : "processing", error: null }
          : { data: { ...args.p_version, version_number: 1 }, error: null },
    };

    await processUploadJob(db as never, "job-0", "worker-1");
    expect(tables.upload_session_files.map((file) => file.status)).toEqual(["completed", "uploaded"]);
    expect(mocks.refreshMatterIndex).not.toHaveBeenCalled();

    await processUploadJob(db as never, "job-1", "worker-1");
    expect(mocks.refreshMatterIndex).toHaveBeenCalledExactlyOnceWith(db, { projectId, userId: baseSession.user_id, userEmail: "owner@example.com" });
  });

  it("marks a failed created document and safely queues the job for retry", async () => {
    mocks.createFileReadStream.mockImplementation(() =>
      Readable.from(
        (async function* () {
          throw new Error("sealed object unavailable");
        })(),
      ),
    );
    const db = scriptedDb([
      {
        data: {
          id: "job-1",
          session_id: baseSession.id,
          file_id: baseFile.id,
          attempts: 1,
          locked_by: "worker-1",
        },
        error: null,
      },
      { data: baseSession, error: null },
      { data: baseFile, error: null },
      { data: { id: "job-1" }, error: null },
      { error: null },
      { data: { id: "job-1" }, error: null },
      { error: null },
      { error: null },
      { data: { id: "job-1" }, error: null },
      { data: { id: "job-1" }, error: null },
      { error: null },
    ]);

    const startedAt = Date.now();
    await processUploadJob(db as never, "job-1", "worker-1");

    // The worker is told when the retry comes due (5 s after a first
    // attempt), so an idle loop claims it then instead of at its next poll.
    expect(mocks.notifyUploadJobDueAt).toHaveBeenCalledOnce();
    const retryDueAt = mocks.notifyUploadJobDueAt.mock.calls[0][0] as number;
    expect(retryDueAt).toBeGreaterThanOrEqual(startedAt + 5_000);
    expect(retryDueAt).toBeLessThanOrEqual(Date.now() + 5_000);

    // The job names its flow once and marks the stages it passes, so the
    // failure above arrives in the report under documents.upload.complete with
    // the path it took (claimed, then failed inside process-file).
    expect(mocks.setOperation).toHaveBeenCalledWith("documents.upload.complete");
    expect(mocks.markStage.mock.calls.map(([stage]) => stage)).toEqual([
      "claim",
      "process-file",
    ]);

    expect(db.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "documents",
          operation: "update",
          payload: expect.objectContaining({ status: "error" }),
        }),
        expect.objectContaining({
          table: "upload_processing_jobs",
          operation: "update",
          payload: expect.objectContaining({ status: "queued" }),
        }),
        expect.objectContaining({
          table: "upload_session_files",
          operation: "update",
          payload: expect.objectContaining({ status: "uploaded" }),
        }),
      ]),
    );
    expect(db.remaining).toHaveLength(0);
  });

  // The measured resurrection: the job failed on P0002, retried, and the
  // retry's upsert put the document back with status ready and its object
  // live. A vanished destination has to end the job, not restart it.
  it("does not retry a job whose destination document was deleted", async () => {
    const db = scriptedDb([
      {
        data: {
          id: "job-1",
          session_id: baseSession.id,
          file_id: baseFile.id,
          // A retry: the first attempt is what the user deleted under.
          attempts: 2,
          locked_by: "worker-1",
        },
        error: null,
      },
      { data: baseSession, error: null },
      // The first attempt wrote the row before the user deleted it.
      { data: createdFile, error: null },
      { data: { id: "job-1" }, error: null },
      { error: null },
      // Still holds the job, checked before the destination is touched.
      { data: { id: "job-1" }, error: null },
      // The destination document lookup: gone.
      { data: null, error: null },
      { data: { id: "job-1" }, error: null },
      { error: null },
      { error: null },
      { data: { id: "job-1" }, error: null },
      { error: null },
      { data: null, error: null },
      { data: { id: "job-1" }, error: null },
    ]);

    await processUploadJob(db as never, "job-1", "worker-1");

    expect(db.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "upload_session_files",
          operation: "update",
          payload: expect.objectContaining({ error_code: "document_deleted" }),
        }),
      ]),
    );
    // No requeue: the job finishes as a partial failure instead.
    expect(
      db.calls.some(
        (call) =>
          call.table === "upload_processing_jobs" &&
          (call.payload as { status?: string } | undefined)?.status === "queued",
      ),
    ).toBe(false);
    // The bytes this upload wrote have no row pointing at them now, unless a
    // version stored by an earlier attempt turns out to use them: that is
    // decided when the cleanup runs, and only after a stale attempt has ended.
    expect(mocks.enqueueStorageCleanup).toHaveBeenCalledWith(
      db,
      expect.arrayContaining([expect.stringContaining(baseFile.resource_id)]),
      [],
      { unlessUsedByVersion: true, notBefore: expect.any(String) },
    );
  });

  describe("an owner who can no longer write to the destination", () => {
    const refusal = { ok: false, kind: "http", status: 404, body: { detail: "Project not found" } };
    const ok = { data: { id: "job-1" }, error: null };
    const done = { error: null };
    const claim = (attempts: number) => [
      { data: { id: "job-1", session_id: baseSession.id, file_id: baseFile.id, attempts, locked_by: "worker-1" }, error: null },
      { data: baseSession, error: null },
      { data: baseFile, error: null },
    ];
    const queuedAgain = (db: ReturnType<typeof scriptedDb>) =>
      db.calls.some(
        (call) =>
          call.table === "upload_processing_jobs" &&
          (call.payload as { status?: string } | undefined)?.status === "queued",
      );

    // Heartbeat, file -> processing; then the refusal; heartbeat, file -> error,
    // created-document close-out, heartbeat; failed-file sweep; job finished.
    const refusedAtTheStart = (attempts: number) =>
      scriptedDb([
        ...claim(attempts), ok, done, ok,
        ok, done, done, ok,
        { data: null, error: null }, { data: [], error: null }, ok,
      ]);

    it("fails the job for good on its first attempt: nothing written, no retry, the file says why", async () => {
      mocks.sessionDestinationWritable.mockResolvedValue(refusal);
      const db = refusedAtTheStart(1);

      await processUploadJob(db as never, "job-1", "worker-1");

      expect(db.calls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            table: "upload_session_files",
            operation: "update",
            payload: expect.objectContaining({ status: "error", error_code: "destination_unavailable" }),
          }),
          expect.objectContaining({
            table: "upload_processing_jobs",
            operation: "update",
            payload: expect.objectContaining({ status: "completed", error_code: "partial_failure" }),
          }),
        ]),
      );
      expect(queuedAgain(db)).toBe(false);
      expect(db.calls.some((call) => call.operation === "upsert")).toBe(false);
      expect(db.rpc).not.toHaveBeenCalledWith("create_document_version", expect.anything());
      expect(mocks.copyFile).not.toHaveBeenCalled();
    });

    it("is not retried on a later attempt either", async () => {
      mocks.sessionDestinationWritable.mockResolvedValue(refusal);
      const db = refusedAtTheStart(2);

      await processUploadJob(db as never, "job-1", "worker-1");

      expect(queuedAgain(db)).toBe(false);
    });

    it("closes the document row and hands the bytes to cleanup when the destination is lost after the copy", async () => {
      mocks.sessionDestinationWritable.mockResolvedValueOnce({ ok: true }).mockResolvedValue(refusal);
      const db = scriptedDb([
        ...claim(1), ok, done, ok,
        done, done, // documents row, marker
        ok, // still holds the job, before the copy
        ok, ok, done, done, ok,
        { data: { id: baseFile.resource_id }, error: null }, { data: [], error: null }, ok,
      ]);

      await processUploadJob(db as never, "job-1", "worker-1");

      expect(db.rpc).not.toHaveBeenCalledWith("create_document_version", expect.anything());
      expect(queuedAgain(db)).toBe(false);
      expect(db.calls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            table: "documents",
            operation: "update",
            payload: expect.objectContaining({ status: "error" }),
          }),
          expect.objectContaining({ table: "documents", operation: "delete" }),
        ]),
      );
      expect(mocks.deleteFile).toHaveBeenCalledWith(expect.stringContaining(baseFile.resource_id));
    });

    it("retries when the lookup itself fails: that is not a refusal", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      mocks.sessionDestinationWritable.mockResolvedValue({
        ok: false, kind: "internal", error: new Error("lookup failed"),
      });
      const db = scriptedDb([...claim(1), ok, done, ok, ok, done, done, ok, ok, done]);

      await processUploadJob(db as never, "job-1", "worker-1");

      expect(queuedAgain(db)).toBe(true);
    });
  });

  it("names a job, session or file row that is no longer there (MIKE-BACKEND-M)", async () => {
    const job = {
      id: "job-1",
      session_id: baseSession.id,
      file_id: baseFile.id,
      attempts: 1,
      locked_by: "worker-1",
    };
    const cases: Array<{ results: QueryResult[]; kind: string; message: string }> = [
      { results: [{ data: null, error: null }], kind: "upload.job_missing", message: "upload_job_not_found" },
      {
        results: [{ data: job, error: null }, { data: null, error: null }],
        kind: "upload.session_missing",
        message: "upload_session_not_found",
      },
      {
        results: [{ data: job, error: null }, { data: baseSession, error: null }, { data: null, error: null }],
        kind: "upload.file_missing",
        message: "upload_session_file_not_found",
      },
    ];
    for (const { results, kind, message } of cases) {
      const db = scriptedDb(results);
      const thrown = await processUploadJob(db as never, "job-1", "worker-1").then(
        () => null,
        (error: unknown) => error,
      );
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe(message);
      expect(diagnosticErrorTags(thrown).error_kind).toBe(kind);
    }
    expect(mocks.createFileReadStream).not.toHaveBeenCalled();
  });

  it("keeps a database failure on the lookup as the failure, with its code", async () => {
    const db = scriptedDb([{ data: null, error: { code: "57014", message: "canceling statement" } }]);
    const thrown = await processUploadJob(db as never, "job-1", "worker-1").then(
      () => null,
      (error: unknown) => error,
    );
    expect(diagnosticErrorTags(thrown).failure_code).toBe("57014");
    expect(diagnosticErrorTags(thrown).error_kind).toBeUndefined();
  });

  it("stops before processing when the database lease has been lost", async () => {
    const db = scriptedDb([
      {
        data: {
          id: "job-1",
          session_id: baseSession.id,
          file_id: baseFile.id,
          attempts: 1,
          locked_by: "worker-1",
        },
        error: null,
      },
      { data: baseSession, error: null },
      { data: baseFile, error: null },
      { data: null, error: null },
    ]);

    await expect(
      processUploadJob(db as never, "job-1", "worker-1"),
    ).rejects.toThrow("upload_job_lease_lost");
    expect(mocks.createFileReadStream).not.toHaveBeenCalled();
  });

  it("reports an editor conflict as terminal instead of retrying an overwrite", async () => {
    const db = scriptedDb([
      { data: { id: "job-1", session_id: baseSession.id, file_id: baseFile.id, attempts: 1, locked_by: "worker-1" } },
      { data: { ...baseSession, purpose: "document_version_replace", destination: { document_id: "doc", version_id: "v", expected_content_sha256: "a".repeat(64) } } },
      { data: baseFile },
      { data: { id: "job-1" } },
      { error: null },
      { data: { id: "job-1" } },
      { data: { id: "v", storage_path: "old/key", content_sha256: "b".repeat(64) } },
      { data: { id: "job-1" } },
      { error: null },
      { data: { id: "job-1" } },
      { data: [] },
      { data: { id: "job-1" } },
    ]);
    await processUploadJob(db as never, "job-1", "worker-1");
    expect(db.calls).toContainEqual(expect.objectContaining({ table: "upload_session_files", operation: "update", payload: expect.objectContaining({ error_code: "document_changed" }) }));
    expect(db.calls.some((call) => call.table === "upload_processing_jobs" && (call.payload as { status?: string })?.status === "queued")).toBe(false);
    expect(db.remaining).toHaveLength(0);
  });

  it("removes stale temporary upload directories left by an interrupted worker", async () => {
    const staleDirectory = join(processingTempRoot, "mike-upload-stale");
    await mkdir(staleDirectory);
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(staleDirectory, twoHoursAgo, twoHoursAgo);

    await cleanupUploadProcessingTempFiles();

    expect(await readdir(processingTempRoot)).toEqual([]);
  });

  it("claims for the whole pool from one loop, with the per-user cap", async () => {
    vi.useFakeTimers();
    const db = fakeDb();
    db.rpc.mockResolvedValue({ data: null, error: null });
    mocks.createServerSupabase.mockReturnValue(db);
    const claimCalls = () =>
      db.rpc.mock.calls.filter(
        ([name]) => name === "claim_upload_processing_job",
      );

    const stop = startUploadProcessingWorkers({
      concurrency: 16,
      maxRunningPerUser: 4,
    });
    try {
      await withInstantTempSweep(async () => {
        await vi.advanceTimersByTimeAsync(0);
        expect(claimCalls()).toHaveLength(1);
        expect(claimCalls()[0]).toEqual([
          "claim_upload_processing_job",
          expect.objectContaining({ target_max_running_per_user: 4 }),
        ]);
        // Sixteen slots do not mean sixteen polls: the second claim is the
        // idle loop's, a second later.
        await vi.advanceTimersByTimeAsync(999);
        expect(claimCalls()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(claimCalls()).toHaveLength(2);
      });
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("claims as soon as the API signals a queued job, not at the next idle poll", async () => {
    vi.useFakeTimers();
    const db = fakeDb();
    db.rpc.mockResolvedValue({ data: null, error: null });
    mocks.createServerSupabase.mockReturnValue(db);
    const claims = () =>
      db.rpc.mock.calls.filter(
        ([name]) => name === "claim_upload_processing_job",
      ).length;

    const stop = startUploadProcessingWorkers({
      concurrency: 8,
      maxRunningPerUser: 2,
    });
    try {
      await withInstantTempSweep(async () => {
        // Long idle: the loop is at its 15 s ceiling, and has just polled.
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        const before = claims();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(claims()).toBe(before);

        notifyUploadJobQueued();
        await vi.waitFor(async () => {
          await vi.advanceTimersByTimeAsync(0);
          expect(claims()).toBe(before + 1);
        });
      });
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("polls an empty queue at a bounded rate however many jobs may run at once", async () => {
    vi.useFakeTimers();
    const db = fakeDb();
    db.rpc.mockResolvedValue({ data: null, error: null });
    mocks.createServerSupabase.mockReturnValue(db);

    // The production default: 8 jobs at once, and nothing queued.
    const stop = startUploadProcessingWorkers({
      concurrency: 8,
      maxRunningPerUser: 2,
    });
    try {
      await withInstantTempSweep(async () => {
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        const claims = db.rpc.mock.calls.filter(
          ([name]) => name === "claim_upload_processing_job",
        ).length;
        // One claim per second per slot was 28,800 an hour (about 690,000
        // requests a day against an idle database). One loop at the 15 s idle
        // ceiling is 240, plus the few while it backs off.
        expect(claims).toBeLessThanOrEqual(300);
      });
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("keeps polling every second in a standalone worker, which no API signal reaches", async () => {
    vi.useFakeTimers();
    const db = fakeDb();
    db.rpc.mockResolvedValue({ data: null, error: null });
    mocks.createServerSupabase.mockReturnValue(db);

    const stop = startUploadProcessingWorkers({
      concurrency: 8,
      maxRunningPerUser: 2,
      hearsQueueSignal: false,
    });
    try {
      await withInstantTempSweep(async () => {
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        const claims = db.rpc.mock.calls.filter(
          ([name]) => name === "claim_upload_processing_job",
        ).length;
        // One loop at one claim a second, not one per slot.
        expect(claims).toBeGreaterThanOrEqual(3_590);
        expect(claims).toBeLessThanOrEqual(3_610);
      });
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("reports a claim loop that fails every tick once, with its code, and backs off", async () => {
    vi.useFakeTimers();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    const missingRpc = {
      code: "PGRST202",
      message: "Could not find the function public.claim_upload_processing_job",
      details: null,
      hint: null,
    };
    let claimError: typeof missingRpc | null = missingRpc;
    const db = fakeDb();
    db.rpc.mockImplementation(async (name: string) =>
      name === "claim_upload_processing_job" && claimError
        ? { data: null, error: claimError }
        : { data: null, error: null },
    );
    mocks.createServerSupabase.mockReturnValue(db);
    const claims = () =>
      db.rpc.mock.calls.filter(([name]) => name === "claim_upload_processing_job")
        .length;

    const stop = startUploadProcessingWorkers({
      concurrency: 2,
      maxRunningPerUser: 1,
    });
    try {
      await withInstantTempSweep(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        // One log line for the process, not one per tick per loop (~600).
        const failedLogs = () =>
          consoleError.mock.calls.filter(
            ([label]) => label === "[upload-worker] iteration failed",
          );
        const logged = failedLogs();
        expect(logged).toHaveLength(1);
        const reported = (logged[0][1] as { error: unknown }).error;
        expect(reported).toBeInstanceOf(Error);
        expect(diagnosticErrorTags(reported).failure_code).toBe("PGRST202");
        // Backed off to the 30 s ceiling instead of polling every second.
        expect(claims()).toBeLessThan(40);
        expect(consoleWarn).toHaveBeenCalledWith(
          expect.stringMatching(/^\[upload-worker\] iteration still failing \(Error:PGRST202\)/),
        );

        claimError = null;
        await vi.advanceTimersByTimeAsync(31_000);
        expect(consoleLog).toHaveBeenCalledWith(
          expect.stringMatching(/^\[upload-worker\] iteration recovered after \d+ consecutive failure/),
        );

        // The same failure returning minutes after it was reported is a flap,
        // not news: one event per class per window, however often it recurs.
        claimError = missingRpc;
        await vi.advanceTimersByTimeAsync(16_000);
        expect(failedLogs()).toHaveLength(1);
        expect(consoleWarn).toHaveBeenCalledWith(
          expect.stringMatching(/^\[upload-worker\] iteration failing again \(Error:PGRST202\)/),
        );

        // A different failure class is reported at once.
        claimError = null;
        await vi.advanceTimersByTimeAsync(31_000);
        claimError = { ...missingRpc, code: "40P01", message: "deadlock detected" };
        await vi.advanceTimersByTimeAsync(16_000);
        expect(failedLogs()).toHaveLength(2);
        expect(
          diagnosticErrorTags((failedLogs()[1][1] as { error: unknown }).error)
            .failure_code,
        ).toBe("40P01");
      });
    } finally {
      stop();
      vi.useRealTimers();
      consoleError.mockRestore();
      consoleWarn.mockRestore();
      consoleLog.mockRestore();
    }
  });

  it("expires stale sessions, removes temporary objects, and deletes retained rows", async () => {
    const db = scriptedDb([
      { error: null },
      { error: null },
      {
        data: [
          {
            id: "job-exhausted",
            session_id: "session-exhausted",
            file_id: "file-exhausted",
          },
        ],
        error: null,
      },
      // The session and the file of the job it retires.
      { data: null, error: null },
      { data: null, error: null },
      { error: null },
      { error: null },
      { data: [], error: null },
      { data: [{ id: "session-clean" }], error: null },
      {
        data: [
          {
            staging_storage_path: "staging-object",
            sealed_storage_path: "sealed-object",
          },
        ],
        error: null,
      },
      { error: null },
      { data: [{ id: "old-session" }], error: null },
      { error: null },
    ]);

    await cleanupUploadSessions(db as never);

    expect(mocks.deleteFile).toHaveBeenCalledWith("staging-object");
    expect(mocks.deleteFile).toHaveBeenCalledWith("sealed-object");
    expect(db.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "upload_processing_jobs",
          operation: "update",
          payload: expect.objectContaining({ status: "error" }),
        }),
        expect.objectContaining({
          table: "upload_sessions",
          operation: "delete",
        }),
      ]),
    );
    expect(db.remaining).toHaveLength(0);
  });

  it("reports a job that stopped renewing its lease, once per job", async () => {
    const now = Date.now();
    const abandoned = {
      id: "job-abandoned",
      attempts: 1,
      locked_at: new Date(now - 4 * 60_000).toISOString(),
    };
    const sweep = () =>
      scriptedDb([
        { error: null },
        { error: null },
        { data: [], error: null },
        { data: [abandoned], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ]);

    const db = sweep();
    await cleanupUploadSessions(db as never);
    await cleanupUploadSessions(sweep() as never);

    expect(db.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: "upload_processing_jobs", operation: "select" }),
      ]),
    );
    expect(mocks.reportError).toHaveBeenCalledTimes(1);
    const [error, context] = mocks.reportError.mock.calls[0] as [Error & { kind: string }, Record<string, any>];
    expect(error.kind).toBe("upload.job_abandoned");
    expect(context).toMatchObject({
      level: "warning",
      fingerprint: ["upload-job-abandoned"],
      extra: { job_id: "job-abandoned", attempts: 1 },
    });
    expect(context.extra.silent_seconds).toBeGreaterThanOrEqual(240);
  });

  // A document uploaded on its own is filed under the workspace its session
  // named; inside a project or a skill, that decides.
  describe("the organization a new document is filed under", () => {
    const ORG = "66666666-6666-4666-8666-666666666666";
    /** The row written to `documents` while one file is processed. */
    async function documentRowFor(destination: Record<string, unknown>) {
      const document = {
        id: baseFile.resource_id,
        user_id: baseSession.user_id,
        folder_id: null,
        library_folder_id: null,
      };
      const db = fakeDb({ documents: [{ data: null, error: null }, { data: document, error: null }] });
      const rows: Record<string, unknown>[] = [];
      const from = db.from;
      db.from = vi.fn((table: string) => {
        const query = from(table);
        if (table === "documents") {
          const upsert = query.upsert.bind(query);
          query.upsert = (...args: unknown[]) => {
            rows.push(args[0] as Record<string, unknown>);
            return (upsert as (...a: unknown[]) => typeof query)(...args);
          };
        }
        return query;
      }) as typeof db.from;
      await processUploadFile(
        db as never,
        { ...baseSession, destination } as never,
        baseFile,
      );
      expect(rows).toHaveLength(1);
      return rows[0];
    }

    it.each([
      ["a standalone upload", { scope: "standalone", org_id: ORG }],
      ["a library upload", { scope: "library", library_kind: "file", org_id: ORG }],
    ])("is the workspace named by %s", async (_label, destination) => {
      expect(await documentRowFor(destination)).toMatchObject({
        org_id: ORG,
        project_id: null,
      });
    });

    it("is none — Personal — when the upload names no organization", async () => {
      expect(await documentRowFor({ scope: "standalone" })).toMatchObject({
        org_id: null,
      });
    });
  });
});
