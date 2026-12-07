import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";

// The matter's Papelera at the service level: moving a document there deletes
// nothing, restoring brings it back where it was, the list shows only what is
// there, and the web's existing delete is allowed only from there. Who may
// act is who may delete a document today. Every action is recorded first.
const h = vi.hoisted(() => ({
    role: "editor" as "owner" | "editor" | "viewer",
    creator: true,
    projectAccess: true,
    removed: [] as string[],
}));
vi.mock("../../../lib/access", async (original) => ({
    ...(await original<typeof import("../../../lib/access")>()),
    // The real rule for the Papelera lives in ensureDocAccess; here it is the person's role that varies.
    ensureDocAccess: vi.fn(async (doc: { trashed_at?: string | null }) =>
        doc.trashed_at ? { ok: false } : { ok: true, isCreator: h.creator, orgRole: null, projectRole: h.role },
    ),
    checkProjectAccess: vi.fn(async () => (h.projectAccess ? { ok: true, projectRole: h.role, orgRole: null } : { ok: false })),
    createDocumentAccessChecker: () => async (doc: { trashed_at?: string | null }) =>
        doc.trashed_at ? { ok: false } : { ok: true, isCreator: h.creator, orgRole: null, projectRole: h.role },
}));
vi.mock("../documents.shared", async (original) => ({
    ...(await original<typeof import("../documents.shared")>()),
    deleteDocumentAndVersionFiles: vi.fn(async (db: { from: (t: string) => { delete: () => { eq: (c: string, v: string) => Promise<unknown> } } }, id: string) => {
        h.removed.push(id);
        return db.from("documents").delete().eq("id", id);
    }),
}));

import { deleteDocument } from "../documents.access";
import {
    ALREADY_IN_TRASH_CODE,
    INDEX_DOCUMENT_CODE,
    listTrashedDocuments,
    NOT_IN_TRASH_CODE,
    restoreDocument,
    TRASH_UNDO_DAYS,
    trashDocument,
    UNDO_WINDOW_PASSED_CODE,
    withinUndoWindow,
} from "../documents.trash";

const P = "p1";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const ana = { userId: "u-ana", userEmail: "ana@firm.test" };

function world(over: Record<string, unknown> = {}, extra: Record<string, Record<string, unknown>[]> = {}) {
    const fake = tableDb({
        projects: [{ id: P, index_document_id: "doc-index" }],
        project_subfolders: [
            { id: "f-contratos", project_id: P, name: "Contratos" },
            { id: "f-otro", project_id: "p2", name: "Otro asunto" },
        ],
        documents: [
            { id: "d1", project_id: P, user_id: "u-ana", org_id: null, workflow_id: null, folder_id: "f-contratos", current_version_id: "v1", trashed_at: null, ...over },
            { id: "doc-index", project_id: P, user_id: "u-ana", org_id: null, workflow_id: null, folder_id: null, current_version_id: "vi", trashed_at: null },
            { id: "lib1", project_id: null, user_id: "u-ana", org_id: null, workflow_id: null, folder_id: null, current_version_id: "vl", trashed_at: null },
        ],
        document_versions: [
            { id: "v1", document_id: "d1", filename: "Contrato.docx", file_type: "docx", size_bytes: 10, deleted_at: null, storage_path: "p/v1" },
            { id: "vi", document_id: "doc-index", filename: "00 - Índice.md", file_type: "md", size_bytes: 1, deleted_at: null, storage_path: "p/vi" },
            { id: "vl", document_id: "lib1", filename: "Libre.docx", file_type: "docx", size_bytes: 1, deleted_at: null, storage_path: "p/vl" },
        ],
        audit_events: [],
        ...extra,
    });
    return fake;
}
const doc = (fake: ReturnType<typeof world>, id = "d1") => fake.tables.documents.find((d) => d.id === id)!;
const events = (fake: ReturnType<typeof world>) => fake.tables.audit_events;

beforeEach(() => {
    h.role = "editor";
    h.creator = true;
    h.projectAccess = true;
    h.removed.length = 0;
});

describe("trashDocument", () => {
    it("marks the document as in the Papelera and keeps everything: the row, its versions, the folder it came from", async () => {
        const fake = world();
        const out = await trashDocument(fake.db, { ...ana, documentId: "d1", projectId: P, via: "mcp" });
        expect(out).toMatchObject({ ok: true, data: { document_id: "d1", project_id: P, filename: "Contrato.docx" } });
        expect(doc(fake)).toMatchObject({ trashed_by: "u-ana", trashed_via: "mcp", trashed_from_folder_id: "f-contratos", folder_id: null });
        expect(typeof doc(fake).trashed_at).toBe("string");
        // Nothing deleted: the document, its version and its bytes.
        expect(fake.calls.filter((c) => c.op === "delete")).toEqual([]);
        expect(fake.tables.document_versions).toHaveLength(3);
        expect(h.removed).toEqual([]);
    });

    it("tells when the person can undo with one call: 30 days from now", async () => {
        const fake = world();
        const out = await trashDocument(fake.db, { ...ana, documentId: "d1", via: "web" });
        if (!out.ok) throw new Error("expected ok");
        const days = (Date.parse(out.data.restorable_until) - Date.parse(out.data.trashed_at)) / DAY;
        expect(days).toBe(TRASH_UNDO_DAYS);
        expect(TRASH_UNDO_DAYS).toBe(30);
    });

    it("records who, from where and which document before changing anything, with the channel as the surface", async () => {
        const fake = world();
        await trashDocument(fake.db, { ...ana, documentId: "d1", via: "web" });
        expect(events(fake)).toEqual([
            expect.objectContaining({
                user_id: "u-ana",
                action: "document.trashed",
                surface: "web",
                project_id: P,
                document_id: "d1",
                title: "Contrato.docx",
                detail: { via: "web", from_folder_id: "f-contratos" },
            }),
        ]);
        const viaMcp = world();
        await trashDocument(viaMcp.db, { ...ana, documentId: "d1", via: "mcp" });
        expect(events(viaMcp)[0]).toMatchObject({ surface: "mcp", detail: { via: "mcp" } });
    });

    it("changes nothing when the record cannot be written", async () => {
        const fake = world();
        const db = {
            ...fake.db,
            from: (table: string) =>
                table === "audit_events" ? { insert: async () => ({ error: { message: "down" } }) } : (fake.db as never as { from: (t: string) => unknown }).from(table),
        } as never;
        const out = await trashDocument(db, { ...ana, documentId: "d1", via: "mcp" });
        expect(out).toMatchObject({ ok: false, kind: "error" });
        expect(doc(fake).trashed_at).toBeNull();
        expect(doc(fake).folder_id).toBe("f-contratos");
    });

    it("refuses a viewer, and a person who is not its author, as the web's delete does", async () => {
        const viewer = world();
        h.role = "viewer";
        expect(await trashDocument(viewer.db, { ...ana, documentId: "d1", via: "mcp" })).toMatchObject({ ok: false, kind: "forbidden" });
        expect(doc(viewer).trashed_at).toBeNull();
        expect(events(viewer)).toEqual([]);
        const colleague = world({ user_id: "u-bea" });
        h.role = "editor";
        h.creator = false;
        expect(await trashDocument(colleague.db, { ...ana, documentId: "d1", via: "mcp" })).toMatchObject({ ok: false, kind: "forbidden" });
        // The container's owners may only where the author's account is gone (the web's delete rule).
        h.role = "owner";
        expect(await trashDocument(colleague.db, { ...ana, documentId: "d1", via: "mcp" })).toMatchObject({ ok: false, kind: "forbidden" });
        const orphan = world({ user_id: null });
        expect(await trashDocument(orphan.db, { ...ana, documentId: "d1", via: "mcp" })).toMatchObject({ ok: true });
    });

    it("finds nothing for a document of another matter, one that is not in a matter, or one that is already there", async () => {
        const fake = world();
        expect(await trashDocument(fake.db, { ...ana, documentId: "d1", projectId: "p2", via: "mcp" })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await trashDocument(fake.db, { ...ana, documentId: "lib1", via: "mcp" })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await trashDocument(fake.db, { ...ana, documentId: "nope", via: "mcp" })).toMatchObject({ ok: false, kind: "not_found" });
        await trashDocument(fake.db, { ...ana, documentId: "d1", via: "web" });
        expect(await trashDocument(fake.db, { ...ana, documentId: "d1", via: "web" })).toMatchObject({ ok: false, kind: "conflict", code: ALREADY_IN_TRASH_CODE });
    });

    it("does not take away the matter's index, which LiTT writes", async () => {
        const fake = world();
        expect(await trashDocument(fake.db, { ...ana, documentId: "doc-index", via: "mcp" })).toMatchObject({ ok: false, kind: "conflict", code: INDEX_DOCUMENT_CODE });
        expect(doc(fake, "doc-index").trashed_at).toBeNull();
    });
});

describe("restoreDocument", () => {
    it("puts the document back in the folder it came from", async () => {
        const fake = world();
        await trashDocument(fake.db, { ...ana, documentId: "d1", via: "mcp" });
        const out = await restoreDocument(fake.db, { ...ana, documentId: "d1", projectId: P, via: "mcp", undoWindowOnly: true });
        expect(out).toMatchObject({ ok: true, data: { folder_id: "f-contratos", folder_missing: false, filename: "Contrato.docx" } });
        expect(doc(fake)).toMatchObject({ trashed_at: null, trashed_by: null, trashed_via: null, trashed_from_folder_id: null, folder_id: "f-contratos" });
        expect(events(fake).map((e) => e.action)).toEqual(["document.trashed", "document.restored"]);
        expect(events(fake)[1]).toMatchObject({ surface: "mcp" });
    });

    it("puts it at the top level when the folder is gone, and says so", async () => {
        const fake = world();
        await trashDocument(fake.db, { ...ana, documentId: "d1", via: "web" });
        fake.tables.project_subfolders = fake.tables.project_subfolders.filter((f) => f.id !== "f-contratos");
        const out = await restoreDocument(fake.db, { ...ana, documentId: "d1", via: "web" });
        expect(out).toMatchObject({ ok: true, data: { folder_id: null, folder_missing: true } });
        expect(doc(fake).folder_id).toBeNull();
    });

    it("lets a connected application undo within 30 days only, and the web for as long as the document is there", async () => {
        const fake = world({ trashed_at: daysAgo(31), trashed_by: "u-ana", trashed_via: "mcp", trashed_from_folder_id: "f-contratos", folder_id: null });
        const viaMcp = await restoreDocument(fake.db, { ...ana, documentId: "d1", via: "mcp", undoWindowOnly: true });
        expect(viaMcp).toMatchObject({ ok: false, kind: "conflict", code: UNDO_WINDOW_PASSED_CODE });
        expect(doc(fake).trashed_at).not.toBeNull();
        const old = world({ trashed_at: daysAgo(400), trashed_by: "u-ana", trashed_via: "web", trashed_from_folder_id: "f-contratos", folder_id: null });
        expect(await restoreDocument(old.db, { ...ana, documentId: "d1", via: "web" })).toMatchObject({ ok: true });
        const recent = world({ trashed_at: daysAgo(29), trashed_by: "u-ana", trashed_via: "mcp", trashed_from_folder_id: null, folder_id: null });
        expect(await restoreDocument(recent.db, { ...ana, documentId: "d1", via: "mcp", undoWindowOnly: true })).toMatchObject({ ok: true });
    });

    it("refuses what is not in the Papelera and a viewer", async () => {
        const fake = world();
        expect(await restoreDocument(fake.db, { ...ana, documentId: "d1", via: "web" })).toMatchObject({ ok: false, kind: "conflict", code: NOT_IN_TRASH_CODE });
        await trashDocument(fake.db, { ...ana, documentId: "d1", via: "web" });
        h.role = "viewer";
        expect(await restoreDocument(fake.db, { ...ana, documentId: "d1", via: "web" })).toMatchObject({ ok: false, kind: "forbidden" });
        expect(doc(fake).trashed_at).not.toBeNull();
    });
});

describe("listTrashedDocuments", () => {
    it("lists only what is in the Papelera, newest first, whatever its age: nothing leaves it by itself", async () => {
        const fake = world({ trashed_at: daysAgo(400), trashed_by: "u-ana", trashed_via: "web", trashed_from_folder_id: "f-contratos", folder_id: null });
        fake.tables.documents.push({
            id: "d2", project_id: P, user_id: "u-ana", org_id: null, workflow_id: null, folder_id: null, current_version_id: "v2",
            trashed_at: daysAgo(2), trashed_by: "u-bea", trashed_via: "mcp", trashed_from_folder_id: null,
        });
        fake.tables.document_versions.push({ id: "v2", document_id: "d2", filename: "Acuse.pdf", file_type: "pdf", size_bytes: 5, deleted_at: null, storage_path: "p/v2" });
        const out = await listTrashedDocuments(fake.db, { ...ana, projectId: P });
        if (!out.ok) throw new Error("expected ok");
        expect(out.data.undo_days).toBe(30);
        expect(out.data.entries.map((e) => e.document_id)).toEqual(["d2", "d1"]);
        expect(out.data.entries[0]).toMatchObject({ filename: "Acuse.pdf", trashed_via: "mcp", trashed_by_you: false, within_undo_window: true, can_restore: true, can_delete: true });
        expect(out.data.entries[1]).toMatchObject({ filename: "Contrato.docx", within_undo_window: false, from_folder_name: "Contratos", trashed_by_you: true });
        // Nothing was deleted by reading it.
        expect(fake.calls.filter((c) => c.op === "delete")).toEqual([]);
    });

    it("shows a viewer what is there but gives them no way to restore or delete", async () => {
        const fake = world({ trashed_at: daysAgo(1), trashed_by: "u-bea", trashed_via: "web", trashed_from_folder_id: null, folder_id: null });
        h.role = "viewer";
        const out = await listTrashedDocuments(fake.db, { ...ana, projectId: P });
        if (!out.ok) throw new Error("expected ok");
        expect(out.data.entries[0]).toMatchObject({ can_restore: false, can_delete: false });
    });

    it("finds nothing for a person who cannot open the matter", async () => {
        h.projectAccess = false;
        expect(await listTrashedDocuments(world().db, { ...ana, projectId: P })).toMatchObject({ ok: false, kind: "not_found" });
    });
});

describe("deleting for good", () => {
    it("is refused for a matter's document that is not in the Papelera: nothing is deleted, nothing recorded", async () => {
        const fake = world();
        const out = await deleteDocument("d1", "u-ana", fake.db, "ana@firm.test");
        expect(out).toMatchObject({ ok: false, kind: "not_in_trash" });
        expect(h.removed).toEqual([]);
        expect(doc(fake)).toBeDefined();
        expect(events(fake)).toEqual([]);
    });

    it("deletes a document that is in the Papelera for the person who may delete it, recording it first", async () => {
        const fake = world({ trashed_at: daysAgo(3), trashed_by: "u-ana", trashed_via: "mcp", trashed_from_folder_id: null, folder_id: null });
        expect(await deleteDocument("d1", "u-ana", fake.db, "ana@firm.test", { projectId: P })).toEqual({ ok: true });
        expect(h.removed).toEqual(["d1"]);
        expect(fake.tables.documents.some((d) => d.id === "d1")).toBe(false);
        expect(events(fake)).toEqual([
            expect.objectContaining({ action: "document.purged", surface: "web", project_id: P, document_id: "d1", title: "Contrato.docx" }),
        ]);
    });

    it("is refused for someone who may not delete it, and for the wrong matter", async () => {
        const fake = world({ trashed_at: daysAgo(3), trashed_by: "u-ana", trashed_via: "mcp", trashed_from_folder_id: null, folder_id: null });
        h.role = "viewer";
        expect(await deleteDocument("d1", "u-bea", fake.db, "bea@firm.test", { projectId: P })).toMatchObject({ ok: false, kind: "forbidden" });
        h.role = "editor";
        expect(await deleteDocument("d1", "u-ana", fake.db, "ana@firm.test", { projectId: "p2" })).toEqual({ ok: false });
        expect(h.removed).toEqual([]);
    });

    it("deletes nothing when the record cannot be written", async () => {
        const fake = world({ trashed_at: daysAgo(3), trashed_by: "u-ana", trashed_via: "web", trashed_from_folder_id: null, folder_id: null });
        const db = {
            ...fake.db,
            from: (table: string) =>
                table === "audit_events" ? { insert: async () => ({ error: { message: "down" } }) } : (fake.db as never as { from: (t: string) => unknown }).from(table),
        } as never;
        expect(await deleteDocument("d1", "u-ana", db, "ana@firm.test")).toMatchObject({ ok: false, error: expect.anything() });
        expect(h.removed).toEqual([]);
        expect(fake.tables.documents.some((d) => d.id === "d1")).toBe(true);
    });

    it("still deletes a library document as before: the Papelera is the matter's", async () => {
        const fake = world();
        expect(await deleteDocument("lib1", "u-ana", fake.db, "ana@firm.test")).toEqual({ ok: true });
        expect(h.removed).toEqual(["lib1"]);
    });
});

describe("the 30 days", () => {
    it("are a window for undoing, not a deadline for the document", () => {
        const now = Date.now();
        expect(withinUndoWindow(new Date(now - 29 * DAY).toISOString(), now)).toBe(true);
        expect(withinUndoWindow(new Date(now - 31 * DAY).toISOString(), now)).toBe(false);
    });
});
