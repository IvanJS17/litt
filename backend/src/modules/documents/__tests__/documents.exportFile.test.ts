import { beforeEach, describe, expect, it, vi } from "vitest";

// The file of ONE document that a person may take out of LiTT through a
// connected application. The rule is the web's: whoever may open the document
// and whose version is not a pasante's unapproved draft (the same two checks
// as the web's signed download link). The bytes are read from storage and
// handed back; nothing is stored, so no storage quota is asked.
const h = vi.hoisted(() => ({
    access: { ok: true } as { ok: boolean; kind?: string; doc?: Record<string, unknown> },
    version: null as null | Record<string, unknown>,
    releasable: { ok: true } as Record<string, unknown>,
    head: { size: 10 } as null | { size: number },
    bytes: new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer | null,
    downloaded: [] as string[],
    signed: [] as string[],
}));
// Not about file names: the workspace uses the included convention.
vi.mock("../../../lib/downloadNamingStore", () => ({
    resolveDownloadNaming: async () => ({ elements: ["document", "version"], separator: "_", date: "DDMMYYYY" }),
}));
vi.mock("../documents.access", async (original) => ({
    ...(await original<typeof import("../documents.access")>()),
    ensureDocumentAccess: vi.fn(async () => h.access),
}));
vi.mock("../../../lib/documentVersions", async (original) => ({
    ...(await original<typeof import("../../../lib/documentVersions")>()),
    loadActiveVersion: vi.fn(async () => h.version),
}));
vi.mock("../../../lib/trainingRelease", async (original) => ({
    ...(await original<typeof import("../../../lib/trainingRelease")>()),
    assertVersionReleasable: vi.fn(async () => h.releasable),
}));
vi.mock("../../../lib/storage", async (original) => ({
    ...(await original<typeof import("../../../lib/storage")>()),
    headFile: vi.fn(async () => h.head),
    downloadFile: vi.fn(async (key: string) => {
        h.downloaded.push(key);
        return h.bytes;
    }),
    getSignedUrl: vi.fn(async (key: string) => {
        h.signed.push(key);
        return "https://files.test/x";
    }),
}));

import {
    DOCUMENT_EXPORT_MAX_BYTES,
    describeDocumentExport,
    getDownloadUrl,
    readDocumentExport,
} from "../documents.download";

const db = {} as never;
const ask = { documentId: "d1", userId: "u1", userEmail: "ana@firm.test", versionId: null };
const HELD = { ok: false, kind: "conflict", code: "training_approval_required", detail: "A mentor has not approved this draft." };

beforeEach(() => {
    h.access = { ok: true, doc: { project_id: null, org_id: null } };
    h.version = {
        id: "v1",
        storage_path: "docs/d1/v1.docx",
        pdf_storage_path: null,
        version_number: 3,
        filename: "Contrato.docx",
        source: "upload",
        file_type: "docx",
        size_bytes: 10,
        content_sha256: "abc",
        training_stage: null,
    };
    h.releasable = { ok: true };
    h.head = { size: 10 };
    h.bytes = new Uint8Array([1, 2, 3, 4]).buffer;
    h.downloaded.length = 0;
    h.signed.length = 0;
});

describe("describeDocumentExport", () => {
    it("describes the file without reading its bytes", async () => {
        const out = await describeDocumentExport(db, ask);
        expect(out).toMatchObject({
            ok: true,
            file: { document_id: "d1", version_id: "v1", version_number: 3, filename: "Contrato_V3.docx", file_type: "docx", size_bytes: 10 },
        });
        expect(h.downloaded).toEqual([]);
    });

    it("answers not found to a person who cannot open the document", async () => {
        h.access = { ok: false, kind: "not_found" };
        expect(await describeDocumentExport(db, ask)).toMatchObject({ ok: false, kind: "not_found" });
        expect(h.downloaded).toEqual([]);
    });

    it("refuses a pasante's draft a mentor has not approved, exactly as the web's download link does", async () => {
        h.releasable = HELD;
        const exported = await describeDocumentExport(db, ask);
        const link = await getDownloadUrl("d1", "u1", "ana@firm.test", null, db);
        expect(exported).toMatchObject({ ok: false, kind: "conflict", code: "training_approval_required" });
        expect(link).toMatchObject({ ok: false, kind: "conflict", code: "training_approval_required" });
        expect(h.downloaded).toEqual([]);
        expect(h.signed).toEqual([]);
    });

    it("refuses a version the document no longer has", async () => {
        h.version = null;
        expect(await describeDocumentExport(db, ask)).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("says when the stored bytes are gone", async () => {
        h.head = null;
        expect(await describeDocumentExport(db, ask)).toMatchObject({ ok: false, kind: "not_found" });
    });
});

describe("readDocumentExport", () => {
    it("returns the bytes of the version that was described, with their hash", async () => {
        const out = await readDocumentExport(db, ask);
        expect(out.ok).toBe(true);
        if (!out.ok) return;
        expect([...out.bytes]).toEqual([1, 2, 3, 4]);
        expect(out.file.version_id).toBe("v1");
        expect(out.file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(h.downloaded).toEqual(["docs/d1/v1.docx"]);
    });

    it("reads nothing of a draft that is held", async () => {
        h.releasable = HELD;
        expect(await readDocumentExport(db, ask)).toMatchObject({ ok: false, kind: "conflict" });
        expect(h.downloaded).toEqual([]);
    });

    it("refuses a file above the limit before reading it", async () => {
        h.head = { size: DOCUMENT_EXPORT_MAX_BYTES + 1 };
        expect(await readDocumentExport(db, ask)).toMatchObject({ ok: false, kind: "validation", code: "file_too_large" });
        expect(h.downloaded).toEqual([]);
    });

    it("refuses bytes that grew past the limit between the check and the read", async () => {
        h.bytes = new Uint8Array(DOCUMENT_EXPORT_MAX_BYTES + 1).buffer;
        expect(await readDocumentExport(db, ask)).toMatchObject({ ok: false, kind: "validation", code: "file_too_large" });
    });
});
