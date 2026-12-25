import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  taken: new Set<string>(),
  room: vi.fn(),
  uploadFile: vi.fn(),
  downloadFile: vi.fn(),
  create: vi.fn(),
  derived: vi.fn(),
  active: vi.fn(),
  trashed: new Set<string>(),
  access: vi.fn(),
  enabled: true,
}));

vi.mock("../../../lib/storage", () => ({
  get storageEnabled() {
    return mocks.enabled;
  },
  uploadFile: mocks.uploadFile,
  downloadFile: mocks.downloadFile,
  deleteFileBestEffort: vi.fn(),
  versionStorageKey: (user: string, doc: string, slug: string, name: string) => `v/${user}/${doc}/${slug}/${name}`,
}));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: mocks.room,
}));
vi.mock("../../../lib/access", () => ({ checkProjectAccess: mocks.access }));
vi.mock("../../../lib/documentVersions", () => ({ loadActiveVersion: mocks.active, contentSha256: () => "sha" }));
vi.mock("../documents.lifecycle", () => ({ createDocumentVersion: mocks.create }));
vi.mock("../documents.convert", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../documents.convert")>()),
  namesInContainer: async () => mocks.taken,
  storeDerivedDocument: mocks.derived,
}));

import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { StorageQuotaExceededError } from "../../../lib/storageQuota";
import { appendConversation, conversationFilename, storeWhatsappFile } from "../documents.whatsapp";

const base = { projectId: "p-1", orgId: "o-1", userId: "u-1" };
const store = memoryDb({ documents: [{ id: "doc-1", project_id: "p-1" }], project_subfolders: [] });
const db = store.db as never;
const bytes = (text: string) => new TextEncoder().encode(text).buffer;

beforeEach(() => {
  mocks.taken = new Set();
  store.tables.documents![0]!.trashed_at = null;
  mocks.enabled = true;
  store.tables.project_subfolders = [];
  mocks.access.mockReset().mockResolvedValue({ ok: true, projectRole: "owner", project: { org_id: "o-1" } });
  mocks.room.mockReset().mockResolvedValue(undefined);
  mocks.uploadFile.mockReset().mockResolvedValue(undefined);
  mocks.downloadFile.mockReset().mockResolvedValue(bytes("# titulo\n\nantes\n"));
  mocks.active.mockReset().mockResolvedValue({ id: "ver-1", version_number: 3, storage_path: "k", file_type: "md", filename: "WhatsApp – G – 2026-12-08.md" });
  mocks.create.mockReset().mockResolvedValue({ data: { id: "ver-2" }, error: null });
  mocks.derived.mockReset().mockImplementation(async (_db: unknown, args: { filename: string }) => ({ ok: true, data: { document_id: "doc-new", version_id: "ver-new", filename: args.filename } }));
});

describe("a file from a WhatsApp group", () => {
  it("is stored as a new document in the folder «WhatsApp», which is made once", async () => {
    const first = await storeWhatsappFile(db, { ...base, filename: "Contrato.pdf", bytes: Buffer.from("%PDF-"), fileType: "pdf" });
    const second = await storeWhatsappFile(db, { ...base, filename: "Otro.pdf", bytes: Buffer.from("%PDF-"), fileType: "pdf" });
    expect(first).toMatchObject({ ok: true, data: { filename: "Contrato.pdf" } });
    expect(second.ok).toBe(true);
    expect(store.tables.project_subfolders).toHaveLength(1);
    expect(store.tables.project_subfolders![0]).toMatchObject({ name: "WhatsApp", project_id: "p-1", parent_folder_id: null });
    expect(mocks.derived).toHaveBeenCalledWith(db, expect.objectContaining({ source: "whatsapp", doc: expect.objectContaining({ folder_id: store.tables.project_subfolders![0]!.id }) }));
  });
  it("is not stored for a person who cannot write in the matter, nor when storage is off", async () => {
    mocks.access.mockResolvedValue({ ok: true, projectRole: "viewer", project: { org_id: "o-1" } });
    expect(await storeWhatsappFile(db, { ...base, filename: "a.pdf", bytes: Buffer.from("%PDF-"), fileType: "pdf" })).toMatchObject({ ok: false, kind: "forbidden" });
    mocks.access.mockResolvedValue({ ok: false });
    expect(await storeWhatsappFile(db, { ...base, filename: "a.pdf", bytes: Buffer.from("%PDF-"), fileType: "pdf" })).toMatchObject({ ok: false, kind: "not_found" });
    mocks.enabled = false;
    expect(await storeWhatsappFile(db, { ...base, filename: "a.pdf", bytes: Buffer.from("%PDF-"), fileType: "pdf" })).toMatchObject({ ok: false, kind: "unavailable" });
    expect(mocks.derived).not.toHaveBeenCalled();
  });
});

describe("the conversation document of a day", () => {
  const args = { ...base, title: conversationFilename("G", "2026-12-08"), addition: "**10:00 · Ana**\nhola\n" };

  it("is made when the day has none", async () => {
    const result = await appendConversation(db, { ...args, documentId: null });
    expect(result).toMatchObject({ ok: true, data: { document_id: "doc-new", created: true } });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("gets its next version, with what it had and the new lines, asking the storage limit first", async () => {
    const result = await appendConversation(db, { ...args, documentId: "doc-1" });
    expect(result).toMatchObject({ ok: true, data: { document_id: "doc-1", version_id: "ver-2", created: false } });
    expect(mocks.room).toHaveBeenCalledWith(db, expect.objectContaining({ purpose: "document_version_create", destination: { document_id: "doc-1" } }), expect.any(Number));
    const uploaded = Buffer.from(mocks.uploadFile.mock.calls[0]![1] as ArrayBuffer).toString("utf8");
    expect(uploaded).toBe("# titulo\n\nantes\n**10:00 · Ana**\nhola\n");
    expect(mocks.create).toHaveBeenCalledWith(db, expect.objectContaining({ source: "whatsapp", document_id: "doc-1", base_version_id: "ver-1", file_type: "md" }));
    // The database numbers it, after every version of the document.
    expect(mocks.create.mock.calls[0]![1]).not.toHaveProperty("version_number");
    expect(mocks.room.mock.invocationCallOrder[0]).toBeLessThan(mocks.uploadFile.mock.invocationCallOrder[0]!);
  });

  it("starts a new document when the person moved the day's one to the Papelera, or replaced it with a file that is not text", async () => {
    store.tables.documents![0]!.trashed_at = "2026-12-08T00:00:00Z";
    expect(await appendConversation(db, { ...args, documentId: "doc-1" })).toMatchObject({ ok: true, data: { created: true } });
    store.tables.documents![0]!.trashed_at = null;
    mocks.active.mockResolvedValue({ id: "ver-1", storage_path: "k", file_type: "docx", filename: "x.docx" });
    expect(await appendConversation(db, { ...args, documentId: "doc-1" })).toMatchObject({ ok: true, data: { created: true } });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("tries once more when the document moved on while it was written, and refuses when storage is full", async () => {
    mocks.create.mockResolvedValueOnce({ data: null, error: { message: "document_version_conflict" } }).mockResolvedValue({ data: { id: "ver-3" }, error: null });
    const retried = await appendConversation(db, { ...args, documentId: "doc-1" });
    expect(retried.ok).toBe(true);
    mocks.room.mockRejectedValue(new StorageQuotaExceededError());
    expect(await appendConversation(db, { ...args, documentId: "doc-1" })).toMatchObject({ ok: false, code: "storage_quota_exceeded" });
  });
});
