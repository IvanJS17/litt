import { createHash } from "node:crypto";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Taking a whole batch of edits back: the same rows as withdrawing document by
// document, one storage limit per space over the whole batch, and what is kept
// or removed when something refuses or the database does not answer. The Word
// engine is the real one.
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
    uploadFile: vi.fn(async (path: string, content: ArrayBuffer) => {
        h.uploaded.push({ path, size: content.byteLength, content: Buffer.from(content) });
        h.bytes.set(path, Buffer.from(content));
    }),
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
import { StorageQuotaExceededError } from "../../../lib/storageQuota";
import { readDocumentBatch, withdrawDocumentBatch } from "../documents.batchWithdrawal";
import { applyDocumentEditBatch } from "../documents.editBatch";
import { resolveChanges } from "../documents.editResolution";
import { applyTrackedEditsToDocument } from "../documents.trackedEdits";
import { readDocumentStates } from "../documents.states";

const OTHER_DOC = "bbbbbbbb-0000-4000-8000-000000000009";
const OTHER_VERSION = "cccccccc-0000-4000-8000-000000000009";
const GRANT = "99999999-1111-4111-8111-111111111111";
const ANOTHER_GRANT = "99999999-1111-4111-8111-222222222222";
const BATCH = "99999999-2222-4222-8222-222222222222";
const ADDED = "El anticipo es de 300 pesos.";
const person = { userId: PEOPLE.owner.id, userEmail: PEOPLE.owner.email };
const batch = { batchId: BATCH, originGrantId: GRANT };

async function word(lines: string[]) {
    const zip = new JSZip();
    const body = lines.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join("");
    const rels = "http://schemas.openxmlformats.org/package/2006/relationships";
    zip.file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: "nodebuffer" });
}

type World = Awaited<ReturnType<typeof world>>;

/** Two Word documents of the public matter with a batch applied to both, and a database that activates and can refuse. */
async function world(edit = { find: "Parte A", replace: "Parte B", context_before: "La ", context_after: " paga" }) {
    const built = buildWorld();
    const { tables } = built;
    tables.document_edits = [];
    const doc = tables.documents.find((d) => d.id === DOC_PUBLIC)!;
    tables.documents.push({ ...doc, id: OTHER_DOC, current_version_id: OTHER_VERSION });
    const version = tables.document_versions.find((v) => v.id === VERSION_PUBLIC)!;
    tables.document_versions.push({ ...version, id: OTHER_VERSION, document_id: OTHER_DOC, storage_path: "p/9", filename: "anexo.docx" });
    const raw = built.db as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };
    const rpc = raw.rpc.bind(raw);
    raw.rpc = async (fn, args) => {
        if (fn !== "activate_document_version") return rpc(fn, args);
        tables.documents.find((d) => d.id === args.p_document_id)!.current_version_id = args.p_version_id;
        return { data: true, error: null };
    };
    const current = (documentId: string) => String(tables.documents.find((d) => d.id === documentId)!.current_version_id);
    const applied = await applyDocumentEditBatch(built.db, {
        ...person,
        ...batch,
        documents: [DOC_PUBLIC, OTHER_DOC].map((documentId) => ({
            documentId,
            baseVersionId: current(documentId),
            baseStoragePath: documentId === DOC_PUBLIC ? "p/1" : "p/9",
            edits: [{ ...edit, reason: "Cambia quién paga" }],
            paragraphs: [{ op: "insert_after" as const, anchor: "Firmas.", text: ADDED }],
            rows: [],
        })),
    });
    expect(applied.ok).toBe(true);
    h.uploaded = [];
    h.deleted = [];
    h.room.mockClear();
    h.report.mockClear();
    const rows = (documentId: string) => tables.document_edits.filter((e) => e.document_id === documentId);
    /** A change of one connection made on the document's current version, outside the batch. */
    const propose = async (documentId: string, grant: string, find: string, replace: string, before: string, after: string) => {
        const out = await applyTrackedEditsToDocument({
            ...person, db: built.db, documentId, expectedVersionId: current(documentId),
            edits: [{ find, replace, context_before: before, context_after: after }], paragraphs: [], rows: [], comments: [],
            allOrNothing: true, originGrantId: grant,
        });
        expect(out.ok).toBe(true);
        h.uploaded = [];
        h.room.mockClear();
        return out.ok ? out.annotations[0].edit_id! : "";
    };
    return { db: built.db, raw, tables, current, rows, propose };
}

/** What the channel hands over: every document with something pending, on the version it read. */
const asked = async (w: World) =>
    (await readDocumentBatch(w.db, batch))
        .filter((d) => d.pendingEditIds.length)
        .map((d) => ({ documentId: d.documentId, baseVersionId: w.current(d.documentId), editIds: d.pendingEditIds }));
const withdraw = async (w: World) => withdrawDocumentBatch(w.db, { ...person, ...batch, documents: await asked(w) });

/** The database as the next call leaves it: nothing of the withdrawal in any document. */
function nothingWritten(w: World, before: string) {
    expect(JSON.stringify([w.tables.documents, w.tables.document_versions, w.tables.document_edits])).toBe(before);
    expect(h.deleted).toEqual(h.uploaded.map((u) => u.path));
}
const snapshot = (w: World) => JSON.stringify([w.tables.documents, w.tables.document_versions, w.tables.document_edits]);

beforeEach(async () => {
    vi.stubEnv("DOWNLOAD_SIGNING_SECRET", "test-signing-secret");
    h.room.mockReset();
    h.bytes.clear();
    h.bytes.set("p/1", await word(["La Parte A paga la renta.", "Firmas."]));
    h.bytes.set("p/9", await word(["La Parte A paga la renta.", "Firmas."]));
});
afterEach(() => vi.useRealTimers());

describe("a batch withdrawal writes what a withdrawal of one document writes", () => {
    /** Every field except identifiers, instants, the stored object's random name, and its size and hash. */
    const comparable = (row: Record<string, unknown>) =>
        Object.fromEntries(
            Object.entries(row)
                .filter(([key]) => !["id", "created_at", "version_id", "base_version_id", "resolved_at", "resolved_version_id", "content_sha256", "size_bytes"].includes(key))
                .map(([key, value]) => [key, key === "storage_path" ? String(value).replace(/[0-9a-f-]{36}(?=\.docx$)/, "*") : value]),
        );
    const left = (w: World) => ({
        version: comparable(w.tables.document_versions.find((v) => v.id === w.current(DOC_PUBLIC))!),
        edits: w.rows(DOC_PUBLIC).map(comparable),
    });

    it("leaves the same version row and change rows, field by field, also for a change that leaves with a paragraph", async () => {
        // The engine writes the instant into each mark: both runs read the same clock.
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-05T10:00:00Z") });
        const run = async () => {
            const w = await world();
            // A later change of the same connection wholly inside the batch's new paragraph.
            const inside = await w.propose(DOC_PUBLIC, GRANT, "300", "350", "de ", " pesos");
            return { w, inside };
        };
        const one = await run();
        const base = one.w.current(DOC_PUBLIC);
        const ids = (await readDocumentBatch(one.w.db, batch)).find((d) => d.documentId === DOC_PUBLIC)!.pendingEditIds;
        const single = await resolveChanges(one.w.db, {
            ...person, mode: "reject", documentId: DOC_PUBLIC, editIds: ids, expectedVersionId: base,
            via: "mcp_withdrawal", withdrawingGrantId: GRANT,
        });
        const many = await run();
        const manyBase = many.w.current(DOC_PUBLIC);
        const done = await withdraw(many.w);

        expect(single.ok && done.ok).toBe(true);
        expect(left(many.w)).toEqual(left(one.w));
        expect(left(many.w).version).toMatchObject({ source: "user_edit", created_by: person.userId, filename: "contrato.docx", version_number: 4 });
        expect(left(many.w).edits.map((e) => [e.status, e.resolved_via, e.resolved_by])).toEqual(Array(3).fill(["rejected", "mcp_withdrawal", person.userId]));
        // Each row points at the version its own run made, on the base it was built from.
        const row = many.w.tables.document_versions.find((v) => v.id === many.w.current(DOC_PUBLIC))!;
        expect(row.base_version_id).toBe(manyBase);
        expect(new Set(many.w.rows(DOC_PUBLIC).map((e) => e.resolved_version_id))).toEqual(new Set([row.id]));
        const stored = h.uploaded.find((u) => u.path === row.storage_path)!;
        expect(row.size_bytes).toBe(stored.content.byteLength);
        expect(row.content_sha256).toBe(createHash("sha256").update(stored.content).digest("hex"));
        expect(done.ok && done.documents[0]).toMatchObject({ documentId: DOC_PUBLIC, fromVersionId: manyBase, versionNumber: 4, closedEditIds: [many.inside], remainingPending: 0 });
        expect(single.ok && single.data.closed_edit_ids).toEqual([one.inside]);
    });
});

describe("a later change made on the words a batch inserted", () => {
    const RENT = { find: "X", replace: "Alfa Beta", context_before: "renta ", context_after: " cada" };
    const forms: [string, [string, string, string, string]][] = [
        ["typed in the middle of them", ["Alfa Beta", "Alfa Gamma Beta", "renta ", " cada"]],
        ["from inside them to outside", ["Beta cada", "Gamma todo", "Alfa ", " mes"]],
    ];
    beforeEach(async () => {
        for (const path of ["p/1", "p/9"]) h.bytes.set(path, await word(["La Parte A paga la renta X cada mes.", "Firmas."]));
    });

    it.each(forms)("is withdrawn with them or not at all when it is the connection's own, %s", async (_form, change) => {
        const w = await world(RENT);
        const later = await w.propose(DOC_PUBLIC, GRANT, ...change);
        const before = snapshot(w);

        expect(await withdraw(w)).toMatchObject({ ok: false, documentId: DOC_PUBLIC, failure: { code: "withdraw_together", detail: expect.stringContaining(later) } });
        nothingWritten(w, before);

        const ids = (await readDocumentBatch(w.db, batch)).find((d) => d.documentId === DOC_PUBLIC)!.pendingEditIds;
        const together = await resolveChanges(w.db, {
            ...person, mode: "reject", documentId: DOC_PUBLIC, editIds: [...ids, later], expectedVersionId: w.current(DOC_PUBLIC),
            via: "mcp_withdrawal", withdrawingGrantId: GRANT,
        });
        expect(together.ok && together.data.closed_edit_ids).toEqual([]);
        expect(w.rows(DOC_PUBLIC).map((e) => e.status)).toEqual(Array(3).fill("rejected"));
    });

    it.each(forms)("stops the withdrawal when it is another connection's, %s", async (_form, change) => {
        const w = await world(RENT);
        await w.propose(DOC_PUBLIC, ANOTHER_GRANT, ...change);
        const before = snapshot(w);

        expect(await withdraw(w)).toMatchObject({ ok: false, documentId: DOC_PUBLIC, failure: { code: "would_close_other_changes" } });
        nothingWritten(w, before);
    });
});

describe("a batch is taken back whole or not at all", () => {
    it("reads each document's pending changes, skipping what was withdrawn and marking what a person decided", async () => {
        const w = await world();
        const read = async (originGrantId = GRANT) =>
            (await readDocumentBatch(w.db, { batchId: BATCH, originGrantId })).map((d) => [d.documentId, d.pendingEditIds.length, d.decidedByPerson]);

        expect(await read()).toEqual([[DOC_PUBLIC, 2, false], [OTHER_DOC, 2, false]]);
        expect(await read(ANOTHER_GRANT)).toEqual([]);
        for (const row of w.rows(DOC_PUBLIC)) Object.assign(row, { status: "rejected", resolved_via: "mcp_withdrawal" });
        Object.assign(w.rows(OTHER_DOC)[0], { status: "rejected", resolved_via: "web" });
        expect(await read()).toEqual([[DOC_PUBLIC, 0, false], [OTHER_DOC, 1, true]]);
    });

    // A change a file from outside closed ("gone") was decided by nobody.
    it("counts a gone change as neither accepted nor rejected, and takes back what is left of its batch", async () => {
        const w = await world();
        const [closed, left] = w.rows(OTHER_DOC);
        Object.assign(closed, { status: "gone", resolved_at: "2026-12-02T00:00:00Z", resolved_via: null, resolved_by: null });

        const states = await readDocumentStates(w.db, [{ id: OTHER_DOC, current_version_id: w.current(OTHER_DOC) }], "2026-01-01T00:00:00Z");
        expect(states.ok && states.data.get(OTHER_DOC)).toMatchObject({ pending_changes: 1, changes_accepted: 0, changes_rejected: 0 });
        expect((await readDocumentBatch(w.db, batch)).map((d) => d.decidedByPerson)).toEqual([false, false]);

        expect((await withdraw(w)).ok).toBe(true);
        expect([closed.status, left.status]).toEqual(["gone", "rejected"]);
    });

    it("asks the storage limit for everything the withdrawal adds to the space so far", async () => {
        const w = await world();

        expect((await withdraw(w)).ok).toBe(true);

        const [a, b] = h.uploaded.map((u) => u.size);
        expect(h.room.mock.calls.map((call) => call[2])).toEqual([a, a + b]);
        expect(h.deleted).toEqual([]);
    });

    it("removes the stored files and names the document when its space has no room", async () => {
        const w = await world();
        h.room.mockImplementationOnce(async () => undefined).mockImplementationOnce(async () => {
            throw new StorageQuotaExceededError();
        });
        const before = snapshot(w);

        const out = await withdraw(w);

        expect(out).toMatchObject({ ok: false, documentId: OTHER_DOC, failure: { kind: "unprocessable", code: "storage_quota_exceeded" } });
        expect(h.uploaded).toHaveLength(1);
        nothingWritten(w, before);
    });

    it.each([
        ["another connection's change inside a paragraph of the batch", ANOTHER_GRANT, "300", "350", "de ", " pesos", "would_close_other_changes"],
        ["a later change of its own on the words of the batch, outside it", GRANT, "B", "C", "La Parte ", " paga", "withdraw_together"],
    ])("writes nothing in any document for %s", async (_label, grant, find, replace, context, after, code) => {
        const w = await world();
        const later = await w.propose(OTHER_DOC, grant, find, replace, context, after);
        const before = snapshot(w);

        const out = await withdraw(w);

        expect(out).toMatchObject({ ok: false, documentId: OTHER_DOC, failure: { kind: "conflict", code } });
        if (code === "withdraw_together") {
            expect(!out.ok && "detail" in out.failure && out.failure.detail).toContain(`not part of this batch: ${later}.`);
        }
        // The first document's file was already stored.
        expect(h.uploaded).toHaveLength(1);
        nothingWritten(w, before);
    });

    it("removes the stored files when a document moves between the files and the transaction", async () => {
        const w = await world();
        const rpc = w.raw.rpc;
        const moved = "cccccccc-0000-4000-8000-00000000000a";
        w.raw.rpc = async (fn, args) => {
            if (fn === "withdraw_document_edit_batch") w.tables.documents.find((d) => d.id === OTHER_DOC)!.current_version_id = moved;
            return rpc(fn, args);
        };
        const rowsBefore = JSON.stringify([w.tables.document_versions, w.tables.document_edits]);

        const out = await withdraw(w);

        expect(out).toMatchObject({ ok: false, documentId: OTHER_DOC, failure: { code: "document_version_conflict" } });
        expect(JSON.stringify([w.tables.document_versions, w.tables.document_edits])).toBe(rowsBefore);
        expect(h.deleted).toEqual(h.uploaded.map((u) => u.path));
        expect(h.deleted).toHaveLength(2);
        // An answer for the caller: not a failure to report.
        expect(h.report).not.toHaveBeenCalled();
    });

    it("answers success when the reply was lost after the transaction committed", async () => {
        const w = await world();
        const rpc = w.raw.rpc;
        w.raw.rpc = async (fn, args) => {
            const answer = await rpc(fn, args);
            return fn === "withdraw_document_edit_batch" ? { data: null, error: { message: "connection closed" } } : answer;
        };

        const out = await withdraw(w);

        expect(out.ok && out.documents.map((d) => d.versionNumber)).toEqual([3, 3]);
        expect(h.deleted).toEqual([]);
    });

    it("keeps the files when it cannot tell whether anything was written", async () => {
        const w = await world();
        const rpc = w.raw.rpc;
        w.raw.rpc = async (fn, args) =>
            fn === "withdraw_document_edit_batch" ? { data: null, error: { message: "connection closed" } } : rpc(fn, args);

        const out = await withdraw(w);

        expect(out).toMatchObject({ ok: false, failure: { code: "batch_unconfirmed" } });
        expect(h.uploaded).toHaveLength(2);
        expect(h.deleted).toEqual([]);
        expect(h.report).toHaveBeenCalledTimes(1);
    });
});
