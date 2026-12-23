import { beforeEach, expect, it, vi } from "vitest";
import type { DocIndex, DocStore } from "../../types";
import type { Db } from "../../../../../lib/supabase";
const mocks = vi.hoisted(() => ({ active: vi.fn(), text: vi.fn(), extract: vi.fn(), bytes: vi.fn(), cached: vi.fn() }));
vi.mock("../../../../../lib/storage", async load => ({ ...await load<object>(), downloadFileIfAvailable: mocks.cached }));
vi.mock("../../../../../lib/documentVersions", async load => ({ ...await load<object>(), loadActiveVersion: mocks.active }));
vi.mock("../../../../../lib/documentTextCache", async load => ({ ...await load<object>(), loadVersionTextState: mocks.text }));
vi.mock("../../../../documents/documents.service", async load => ({ ...await load<object>(), loadCurrentVersionBytes: mocks.bytes }));
vi.mock("../../../../../lib/extraction/isolated", async load => ({ ...await load<object>(), withExtractionRequest: (work: (extract: typeof mocks.extract) => unknown) => work(mocks.extract) }));
import { readDocumentContent } from "../documentOps";
import { tryClaimLargeFile } from "../../../../../lib/extraction/largeFile";
// A database that says the person may open the document, and an actor to ask it for.
const OPEN = { rpc: async () => ({ data: true, error: null }) } as unknown as Db;
const actor = { userId: "reader", userEmail: null };
const index: DocIndex = { D1: { document_id: "doc", filename: "test.docx", version_id: "version" } };
const store = (): DocStore => new Map([["D1", { storage_path: "source", filename: "test.docx", file_type: "docx" }]]);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.active.mockResolvedValue({ id: "version", version_number: 1, storage_path: "source", text_revision: "r1" });
  mocks.text.mockResolvedValue({ revision: "r1", text: "Cached contract", textlessPageCount: 0 });
  mocks.bytes.mockResolvedValue({ bytes: Buffer.from("bytes"), storage_path: "source" });
  mocks.extract.mockResolvedValue("Parsed contract");
});
it("serves current persisted text without downloading or parsing", async () => {
  expect(await readDocumentContent("D1", store(), () => {}, index, OPEN, { actor })).toBe("Cached contract");
  expect(mocks.bytes).not.toHaveBeenCalled(); expect(mocks.extract).not.toHaveBeenCalled();
});
it("reuses the turn's fallback extraction for citation verification", async () => {
  mocks.text.mockResolvedValue({ revision: "r1", text: null, textlessPageCount: 0 });
  const docs = store();
  expect(await readDocumentContent("D1", docs, () => {}, index, OPEN, { actor })).toBe("Parsed contract");
  expect(await readDocumentContent("D1", docs, () => {}, index, OPEN, { emitEvents: false, actor })).toBe("Parsed contract");
  expect(mocks.extract).toHaveBeenCalledTimes(1); expect(mocks.bytes).toHaveBeenCalledTimes(1);
});
it("invalidates an in-place edit even if version ID and storage path are reused", async () => {
  const docs = store();
  await readDocumentContent("D1", docs, () => {}, index, OPEN, { actor });
  mocks.active.mockResolvedValue({ id: "version", storage_path: "source", text_revision: "r2" });
  mocks.text.mockResolvedValue({ revision: "r2", text: "Edited contract", textlessPageCount: 0 });
  expect(await readDocumentContent("D1", docs, () => {}, index, OPEN, { emitEvents: false, actor })).toBe("Edited contract");
  expect(mocks.text).toHaveBeenCalledTimes(2);
});
it("keeps turn caches separate", async () => {
  await readDocumentContent("D1", store(), () => {}, index, OPEN, { actor });
  await readDocumentContent("D1", store(), () => {}, index, OPEN, { actor });
  expect(mocks.text).toHaveBeenCalledTimes(2);
});
it("reads a Markdown document through the plain-text reader, not mammoth", async () => {
  mocks.text.mockResolvedValue({ revision: "r1", text: null, textlessPageCount: 0 });
  const docs: DocStore = new Map([["D1", { storage_path: "source", filename: "notes.md", file_type: "md" }]]);
  mocks.extract.mockResolvedValue("# Notes");
  expect(await readDocumentContent("D1", docs, () => {}, index, OPEN, { actor })).toBe("# Notes");
  expect(mocks.extract).toHaveBeenCalledWith("markdownText", expect.anything());
});
it.each([
  ["stored text", "stored"],
  ["freshly extracted text", "extracted"],
])("reports the part of a very long %s that was not read, instead of returning all of it", async (_label, source) => {
  vi.stubEnv("OCR_READING_MAX_BYTES", "100000");
  const long = "a".repeat(100_000) + "b".repeat(25_000);
  if (source === "stored") mocks.text.mockResolvedValue({ revision: "r1", text: long, textlessPageCount: 0 });
  else {
    mocks.text.mockResolvedValue({ revision: "r1", text: null, textlessPageCount: 0 });
    mocks.extract.mockResolvedValue(long);
  }
  const read = await readDocumentContent("D1", store(), () => {}, index, OPEN, { actor });
  expect(read.startsWith("a".repeat(100_000))).toBe(true);
  expect(read).not.toContain("bbbb");
  expect(read).toContain("25000 of 125000 characters were not read");
  vi.unstubAllEnvs();
});

it("returns a text at the reading limit whole, with no notice", async () => {
  vi.stubEnv("OCR_READING_MAX_BYTES", "100000");
  const exact = "a".repeat(100_000);
  mocks.text.mockResolvedValue({ revision: "r1", text: exact, textlessPageCount: 0 });
  expect(await readDocumentContent("D1", store(), () => {}, index, OPEN, { actor })).toBe(exact);
  vi.unstubAllEnvs();
});

it("does not download a large file while another large one is being read: it answers busy", async () => {
  mocks.text.mockResolvedValue({ revision: "r1", text: null, textlessPageCount: 0 });
  mocks.active.mockResolvedValue({ id: "version", storage_path: "source", text_revision: "r1", size_bytes: 100 * 1024 * 1024 });
  const release = tryClaimLargeFile()!;
  try {
    expect(await readDocumentContent("D1", store(), () => {}, index, OPEN, { actor })).toBe("Document processing is busy. Try again shortly.");
    expect(mocks.bytes).not.toHaveBeenCalled();
  } finally {
    release();
  }
});

it("waits for its turn before downloading a .doc that LibreOffice has to read", async () => {
  mocks.active.mockResolvedValue({ id: "version", storage_path: "source", text_revision: "r1", size_bytes: 1024 });
  mocks.text.mockResolvedValue({ revision: "r1", text: null, textlessPageCount: 0 });
  const docs: DocStore = new Map([["D1", { storage_path: "source", filename: "old.doc", file_type: "doc" }]]);
  const release = tryClaimLargeFile()!;
  let pending: Promise<string>;
  try {
    pending = readDocumentContent("D1", docs, () => {}, index, OPEN, { actor });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mocks.bytes).not.toHaveBeenCalled();
  } finally {
    release();
  }
  expect(await pending).toBe("Parsed contract");
});
