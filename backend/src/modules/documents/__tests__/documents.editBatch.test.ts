import { createHash } from "node:crypto";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A batch of edits over several documents: the same rows as a single edit, one
// storage limit per space over the whole batch, and what is kept or removed
// when the database refuses, or does not answer. The Word engine is the real one.
const h = vi.hoisted(() => ({
    bytes: new Map<string, Buffer>(),
    uploaded: [] as { path: string; size: number; content: Buffer }[],
    deleted: [] as string[],
    room: vi.fn(async (..._args: unknown[]) => undefined),
    report: vi.fn(),
}));
vi.mock("../../../lib/storage", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/storage")>()),
    downloadFile: vi.fn(async (path: string) => h.bytes.get(path) ?? null),
    uploadFile: vi.fn(async (path: string, content: ArrayBuffer) => void h.uploaded.push({ path, size: content.byteLength, content: Buffer.from(content) })),
    deleteFileBestEffort: vi.fn(async (path: string) => void h.deleted.push(path)),
}));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
    requireStorageRoom: h.room,
}));
vi.mock("../documents.indexing", () => ({ processDocumentTextInline: vi.fn(async () => undefined) }));
vi.mock("../../../lib/observability/report", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/observability/report")>()),
    reportError: h.report,
}));

import { buildWorld, DOC_PUBLIC, PEOPLE, VERSION_PUBLIC } from "../../../__tests__/helpers/mcpToolsWorld";
import { applyDocumentEditBatch, previewDocumentEdits, type BatchDocumentEdits } from "../documents.editBatch";
import { applyTrackedEditsToDocument } from "../documents.trackedEdits";

const OTHER_DOC = "bbbbbbbb-0000-4000-8000-000000000009";
const OTHER_VERSION = "cccccccc-0000-4000-8000-000000000009";
const GRANT = "99999999-1111-4111-8111-111111111111";
const BATCH = "99999999-2222-4222-8222-222222222222";
const person = { userId: PEOPLE.owner.id, userEmail: PEOPLE.owner.email };

async function word(lines: string[]) {
    const zip = new JSZip();
    const body = lines.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join("");
    const rels = "http://schemas.openxmlformats.org/package/2006/relationships";
    zip.file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: "nodebuffer" });
}

/** Two Word documents of the public matter, and a database that activates and can refuse. */
function world() {
    const built = buildWorld();
    const { tables } = built;
    tables.document_edits = [];
    const doc = tables.documents.find((d) => d.id === DOC_PUBLIC)!;
    tables.documents.push({ ...doc, id: OTHER_DOC, current_version_id: OTHER_VERSION });
    const version = tables.document_versions.find((v) => v.id === VERSION_PUBLIC)!;
    tables.document_versions.push({ ...version, id: OTHER_VERSION, document_id: OTHER_DOC, storage_path: "p/9", filename: "anexo.docx" });
    const db = built.db as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };
    const rpc = db.rpc.bind(db);
    db.rpc = async (fn, args) => {
        if (fn !== "activate_document_version") return rpc(fn, args);
        tables.documents.find((d) => d.id === args.p_document_id)!.current_version_id = args.p_version_id;
        return { data: true, error: null };
    };
    return { db: built.db, raw: db, tables };
}

const change: Omit<BatchDocumentEdits, "documentId" | "baseVersionId"> = {
    edits: [{ find: "Parte A", replace: "Parte B", context_before: "La ", context_after: " paga", reason: "Cambia quién paga" }],
    paragraphs: [{ op: "insert_after", anchor: "Firmas.", text: "El anticipo es de 300 pesos." }],
    rows: [],
};
const first: BatchDocumentEdits = { documentId: DOC_PUBLIC, baseVersionId: VERSION_PUBLIC, ...change };
const second: BatchDocumentEdits = { documentId: OTHER_DOC, baseVersionId: OTHER_VERSION, ...change };
const based = (items: BatchDocumentEdits[]) =>
    items.map((item) => ({ ...item, baseStoragePath: item.documentId === DOC_PUBLIC ? "p/1" : "p/9" }));
const apply = (db: ReturnType<typeof world>["db"], items: BatchDocumentEdits[] = [first, second]) =>
    applyDocumentEditBatch(db, { ...person, batchId: BATCH, originGrantId: GRANT, documents: based(items) });

beforeEach(async () => {
    vi.stubEnv("DOWNLOAD_SIGNING_SECRET", "test-signing-secret");
    h.uploaded = [];
    h.deleted = [];
    h.room.mockClear();
    h.report.mockClear();
    h.bytes.set("p/1", await word(["La Parte A paga la renta.", "Firmas."]));
    h.bytes.set("p/9", await word(["La Parte A paga la renta.", "Firmas."]));
});

describe("a batch writes what a single edit writes", () => {
    afterEach(() => vi.useRealTimers());

    /** Every field except identifiers, instants, the stored object's random name, its size and hash (the compressed container differs run to run) and the batch. */
    const comparable = (row: Record<string, unknown>) =>
        Object.fromEntries(
            Object.entries(row)
                .filter(([key]) => !["id", "created_at", "version_id", "batch_id", "content_sha256", "size_bytes"].includes(key))
                .map(([key, value]) => [key, key === "storage_path" ? String(value).replace(/[0-9a-f]{32}/, "*") : value]),
        );
    const written = (tables: ReturnType<typeof world>["tables"]) => ({
        versions: tables.document_versions.filter((v) => v.document_id === DOC_PUBLIC && v.id !== VERSION_PUBLIC).map(comparable),
        edits: tables.document_edits.filter((e) => e.document_id === DOC_PUBLIC).map(comparable),
    });

    it("leaves the same version row and change rows, field by field, as the single edit", async () => {
        // The engine writes the instant into each mark and change id: both runs read the same clock.
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-05T10:00:00Z") });
        const single = world();
        const one = await applyTrackedEditsToDocument({
            ...person, db: single.db, documentId: DOC_PUBLIC, expectedVersionId: VERSION_PUBLIC,
            edits: change.edits, paragraphs: change.paragraphs, rows: change.rows, comments: [],
            allOrNothing: true, originGrantId: GRANT,
        });
        expect(one.ok).toBe(true);
        const batch = world();
        const many = await apply(batch.db, [first]);
        expect(many.ok).toBe(true);

        expect(written(batch.tables)).toEqual(written(single.tables));
        // Each row's size and hash are of the file that run stored.
        for (const tables of [single.tables, batch.tables]) {
            const row = tables.document_versions.find((v) => v.document_id === DOC_PUBLIC && v.id !== VERSION_PUBLIC)!;
            const stored = h.uploaded.find((u) => u.path === row.storage_path)!;
            expect(row.size_bytes).toBe(stored.content.byteLength);
            expect(row.content_sha256).toBe(createHash("sha256").update(stored.content).digest("hex"));
        }
        expect(written(batch.tables).versions).toEqual([expect.objectContaining({ source: "assistant_edit", created_by: person.userId, base_version_id: VERSION_PUBLIC, filename: "contrato.docx" })]);
        expect(written(batch.tables).edits).toHaveLength(2);
        expect(batch.tables.document_edits.map((e) => [e.batch_id, e.origin_grant_id])).toEqual([[BATCH, GRANT], [BATCH, GRANT]]);
    });

    it("previews the substitutions and the paragraphs, and writes nothing", async () => {
        const { db, tables } = world();

        const seen = await previewDocumentEdits(db, { ...person, item: first });

        expect(seen).toMatchObject({ ok: true, storagePath: "p/1", title: "contrato.docx", failed: [] });
        expect(seen.ok && seen.changes).toEqual([
            { list: "edits", index: 0, deleted_text: "A", inserted_text: "B" },
            { list: "paragraph_edits", index: 0, deleted_text: "", inserted_text: "El anticipo es de 300 pesos." },
        ]);
        expect(h.uploaded).toEqual([]);
        expect(tables.document_edits).toEqual([]);
    });
});

describe("a batch is written whole or not at all", () => {
    it("asks the storage limit for everything the batch adds to the space so far", async () => {
        const { db } = world();

        expect((await apply(db)).ok).toBe(true);

        const [a, b] = h.uploaded.map((u) => u.size);
        expect(h.room.mock.calls.map((call) => call[2])).toEqual([a, a + b]);
    });

    it("writes nothing when a base holds another object than the one the caller read", async () => {
        const { db, tables } = world();
        tables.document_versions.find((v) => v.id === OTHER_VERSION)!.storage_path = "p/9-rewritten";
        h.bytes.set("p/9-rewritten", h.bytes.get("p/9")!);

        const out = await apply(db);

        expect(out).toMatchObject({ ok: false, code: "batch_stale", documentId: OTHER_DOC });
        // Refused before that document's file is stored; the first one's is removed.
        expect(h.uploaded).toHaveLength(1);
        expect(h.deleted).toEqual(h.uploaded.map((u) => u.path));
        expect(tables.document_edits).toEqual([]);
    });

    it("removes the stored files and names the document when a later one cannot be applied", async () => {
        const { db, tables } = world();
        const missing = { ...second, edits: [{ find: "Parte Z", replace: "Parte B", context_before: "", context_after: "" }] };

        const out = await apply(db, [first, missing]);

        expect(out).toMatchObject({ ok: false, code: "edit_not_applied", documentId: OTHER_DOC, failed: [{ list: "edits", index: 0 }] });
        expect(h.deleted).toEqual(h.uploaded.map((u) => u.path));
        expect(h.uploaded).toHaveLength(1);
        expect(tables.document_edits).toEqual([]);
        expect(tables.document_versions.filter((v) => v.source === "assistant_edit")).toEqual([]);
    });

    it("removes the stored files when the database refuses a document, and names it", async () => {
        const { db, raw, tables } = world();
        const rpc = raw.rpc;
        raw.rpc = async (fn, args) => {
            // Somebody else saves the second document between the files and the transaction.
            if (fn === "commit_document_edit_batch") tables.documents.find((d) => d.id === OTHER_DOC)!.current_version_id = "cccccccc-0000-4000-8000-00000000000a";
            return rpc(fn, args);
        };

        const out = await apply(db);

        expect(out).toMatchObject({ ok: false, code: "batch_stale", documentId: OTHER_DOC });
        // An answer for the caller, who prepares again: not a failure to report.
        expect(h.report).not.toHaveBeenCalled();
        expect(h.deleted).toEqual(h.uploaded.map((u) => u.path));
        expect(h.deleted).toHaveLength(2);
        expect(tables.document_edits).toEqual([]);
        expect(tables.documents.find((d) => d.id === DOC_PUBLIC)!.current_version_id).toBe(VERSION_PUBLIC);
    });

    it("answers success when the reply was lost after the transaction committed", async () => {
        const { db, raw, tables } = world();
        const rpc = raw.rpc;
        raw.rpc = async (fn, args) => {
            const answer = await rpc(fn, args);
            return fn === "commit_document_edit_batch" ? { data: null, error: { message: "connection closed" } } : answer;
        };

        const out = await apply(db);

        expect(out.ok).toBe(true);
        expect(out.ok && out.documents.map((d) => d.versionNumber)).toEqual([2, 2]);
        expect(tables.document_edits).toHaveLength(4);
        expect(h.deleted).toEqual([]);
    });

    it("keeps the files when it cannot tell whether anything was written", async () => {
        const { db, raw, tables } = world();
        const rpc = raw.rpc;
        raw.rpc = async (fn, args) =>
            fn === "commit_document_edit_batch" ? { data: null, error: { message: "connection closed" } } : rpc(fn, args);

        const out = await apply(db);

        expect(out).toMatchObject({ ok: false, code: "batch_unconfirmed" });
        expect(h.report).toHaveBeenCalledTimes(1);
        expect(h.uploaded).toHaveLength(2);
        expect(h.deleted).toEqual([]);
        expect(tables.document_edits).toEqual([]);
    });
});
