import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  taken: new Set<string>(),
  room: vi.fn(),
  uploadFile: vi.fn(),
  create: vi.fn(),
  enabled: true,
}));

vi.mock("../../../lib/storage", () => ({
  get storageEnabled() {
    return mocks.enabled;
  },
  uploadFile: mocks.uploadFile,
  deleteFile: vi.fn(),
  versionStorageKey: (user: string, doc: string, slug: string, name: string) => `v/${user}/${doc}/${slug}/${name}`,
}));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: mocks.room,
}));
vi.mock("../documents.lifecycle", () => ({ createDocumentVersion: mocks.create }));
vi.mock("../documents.convert", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../documents.convert")>()),
  namesInContainer: async () => mocks.taken,
}));

import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { StorageQuotaExceededError } from "../../../lib/storageQuota";
import { storeEmailIntakeDocument, uniqueFilename } from "../documents.emailIntake";

const base = { projectId: "p-1", orgId: "o-1", userId: "u-1", fileType: "pdf", bytes: Buffer.from([1, 2, 3]) };
const store = memoryDb({ documents: [], document_versions: [] });
const db = store.db as never;

beforeEach(() => {
  mocks.taken = new Set();
  mocks.enabled = true;
  mocks.room.mockReset().mockResolvedValue(undefined);
  mocks.uploadFile.mockReset().mockResolvedValue(undefined);
  mocks.create.mockReset().mockImplementation(async (_db: unknown, args: { documentId?: string }) => ({ ok: true, data: { id: "ver-1", ...args } }));
});

describe("uniqueFilename", () => {
  it("keeps a free name and numbers a repeated one before its extension, ignoring case", () => {
    expect(uniqueFilename("Contrato.pdf", new Set())).toBe("Contrato.pdf");
    expect(uniqueFilename("Contrato.pdf", new Set(["contrato.pdf"]))).toBe("Contrato (2).pdf");
    expect(uniqueFilename("Contrato.pdf", new Set(["contrato.pdf", "contrato (2).pdf"]))).toBe("Contrato (3).pdf");
    expect(uniqueFilename("sin-extension", new Set(["sin-extension"]))).toBe("sin-extension (2)");
  });
});

describe("storing a document that came with an email", () => {
  it("asks the storage limit for the bytes before it writes anything", async () => {
    mocks.room.mockRejectedValue(new StorageQuotaExceededError());
    const result = await storeEmailIntakeDocument(db, { ...base, filename: "Anexo.pdf" });
    expect(result).toMatchObject({ ok: false, kind: "unprocessable", code: "storage_quota_exceeded" });
    expect(mocks.room).toHaveBeenCalledWith(db, expect.objectContaining({ purpose: "document_create", destination: { scope: "project", project_id: "p-1" } }), 3);
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("gives a repeated name a number, counting what the matter already has and what this delivery stored", async () => {
    mocks.taken = new Set(["anexo.pdf"]);
    const first = await storeEmailIntakeDocument(db, { ...base, filename: "Anexo.pdf", alsoTaken: new Set(["anexo (2).pdf"]) });
    expect(first).toMatchObject({ ok: true, data: { filename: "Anexo (3).pdf" } });
    expect(store.tables.documents).toHaveLength(1);
  });

  it("stores nothing when file storage is off", async () => {
    mocks.enabled = false;
    expect(await storeEmailIntakeDocument(db, { ...base, filename: "Anexo.pdf" })).toMatchObject({ ok: false, kind: "unavailable" });
    expect(mocks.room).not.toHaveBeenCalled();
  });
});
