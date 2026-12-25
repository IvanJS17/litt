import { describe, expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";

// export_documents (MCP) takes each document's file out through describeDocumentExport /
// locateDocumentExport / readDocumentExport. A document in a matter's Papelera is not a
// document of the matter until it is restored: all of them answer «not found» for it,
// with the real access check (not a double), and read no bytes.
const read = vi.hoisted(() => ({ downloaded: [] as string[], size: 10 }));
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    headFile: vi.fn(async () => ({ size: read.size })),
    downloadFile: vi.fn(async (key: string) => {
        read.downloaded.push(key);
        return new Uint8Array([1, 2, 3]).buffer;
    }),
}));
vi.mock("../../../lib/documentVersions", async (original) => ({
    ...(await original<typeof import("../../../lib/documentVersions")>()),
    loadActiveVersion: vi.fn(async () => ({
        id: "v1", storage_path: "docs/d1/v1.docx", pdf_storage_path: null, version_number: 1, filename: "Contrato.docx",
        source: "upload", file_type: "docx", size_bytes: 10, content_sha256: "abc", training_stage: null,
    })),
}));
vi.mock("../../../lib/trainingRelease", async (original) => ({
    ...(await original<typeof import("../../../lib/trainingRelease")>()),
    assertVersionReleasable: vi.fn(async () => ({ ok: true })),
}));

import { describeDocumentExport, DOCUMENT_EXPORT_MAX_BYTES, locateDocumentExport, readDocumentExport } from "../documents.download";

const world = (trashedAt: string | null) =>
    tableDb({ documents: [{ id: "d1", user_id: "u1", project_id: null, org_id: null, skill_id: null, archived_at: null, trashed_at: trashedAt }] }).db;
const ask = { documentId: "d1", userId: "u1", userEmail: "ana@firm.test", versionId: null };

describe("export_documents and a matter's Papelera", () => {
    it("describes and reads a document that is not in the Papelera", async () => {
        expect(await describeDocumentExport(world(null), ask)).toMatchObject({ ok: true });
        expect(await readDocumentExport(world(null), ask)).toMatchObject({ ok: true });
    });

    it("refuses every step for a document in the Papelera, without reading its bytes", async () => {
        read.downloaded.length = 0;
        expect(await describeDocumentExport(world("2026-12-01T00:00:00Z"), ask)).toMatchObject({ ok: false, kind: "not_found" });
        expect(await locateDocumentExport(world("2026-12-01T00:00:00Z"), ask)).toMatchObject({ ok: false, kind: "not_found" });
        expect(await readDocumentExport(world("2026-12-01T00:00:00Z"), ask)).toMatchObject({ ok: false, kind: "not_found" });
        expect(read.downloaded).toEqual([]);
    });
});

describe("what is known of an export before its file is read", () => {
    it("says which version would leave, its hash, name and size", async () => {
        read.downloaded.length = 0;
        expect(await locateDocumentExport(world(null), ask)).toMatchObject({ ok: true, storedAsIs: true, file: { version_id: "v1", content_sha256: "abc", filename: "Contrato.docx", size_bytes: 10 } });
        expect(await locateDocumentExport(world(null), { ...ask, variant: "clean" })).toMatchObject({ ok: true, storedAsIs: false, file: { filename: "Contrato (copia limpia).docx" } });
        expect(read.downloaded).toEqual([]);
    });

    it("refuses at the first step a stored file larger than one reply carries", async () => {
        read.downloaded.length = 0;
        read.size = DOCUMENT_EXPORT_MAX_BYTES;
        expect(await describeDocumentExport(world(null), ask)).toMatchObject({ ok: true });
        read.size = DOCUMENT_EXPORT_MAX_BYTES + 1;
        expect(await describeDocumentExport(world(null), ask)).toMatchObject({ ok: false, code: "file_too_large" });
        expect(read.downloaded).toEqual([]);
        read.size = 10;
    });
});
