import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// The matter's Papelera over HTTP: what each route answers for what the
// service decided. The rules themselves (who may, what is kept, what is
// recorded) are the service's and have their own tests.
const h = vi.hoisted(() => ({
    trash: vi.fn(),
    restore: vi.fn(),
    list: vi.fn(),
    purge: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => ({ from: vi.fn(), rpc: vi.fn() })),
}));
vi.mock("../../middleware/auth", () => ({
    requireAuth: (_req: unknown, res: { locals: Record<string, unknown> }, next: () => void) => {
        res.locals.userId = "u1";
        res.locals.userEmail = "u1@test.local";
        next();
    },
    requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../../modules/projects/projects.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/projects/projects.service")>()),
    trashMatterDocument: (...a: unknown[]) => h.trash(...a),
    restoreMatterDocument: (...a: unknown[]) => h.restore(...a),
    listMatterTrash: (...a: unknown[]) => h.list(...a),
    purgeMatterDocument: (...a: unknown[]) => h.purge(...a),
}));

import { app } from "../../app";

const AUTH = ["Authorization", "Bearer test"] as const;
const P = "11111111-1111-4111-8111-111111111111";
const D = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
    vi.clearAllMocks();
});

describe("GET /projects/:projectId/trash", () => {
    it("answers the list the service gives", async () => {
        h.list.mockResolvedValue({ ok: true, data: { undo_days: 30, entries: [{ document_id: D }] } });
        const res = await request(app).get(`/projects/${P}/trash`).set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ undo_days: 30, entries: [{ document_id: D }] });
        expect(h.list.mock.calls[0][1]).toEqual({ projectId: P, userId: "u1", userEmail: "u1@test.local" });
    });

    it("answers 404 to a person who cannot open the matter", async () => {
        h.list.mockResolvedValue({ ok: false, kind: "not_found", detail: "Project not found" });
        expect((await request(app).get(`/projects/${P}/trash`).set(...AUTH)).status).toBe(404);
    });
});

describe("POST …/documents/:documentId/trash and /restore", () => {
    it("moves to the Papelera on behalf of the web", async () => {
        h.trash.mockResolvedValue({ ok: true, data: { document_id: D, restorable_until: "x" } });
        const res = await request(app).post(`/projects/${P}/documents/${D}/trash`).set(...AUTH);
        expect(res.status).toBe(200);
        expect(h.trash.mock.calls[0][1]).toMatchObject({ projectId: P, documentId: D, userId: "u1", via: "web" });
    });

    it("says why it cannot: already there, not allowed, not found", async () => {
        h.trash.mockResolvedValueOnce({ ok: false, kind: "conflict", code: "already_in_trash", detail: "This document is already in the Papelera." });
        const conflict = await request(app).post(`/projects/${P}/documents/${D}/trash`).set(...AUTH);
        expect(conflict.status).toBe(409);
        expect(conflict.body.code).toBe("already_in_trash");
        h.trash.mockResolvedValueOnce({ ok: false, kind: "forbidden", detail: "You do not have permission to move to the Papelera this document." });
        expect((await request(app).post(`/projects/${P}/documents/${D}/trash`).set(...AUTH)).status).toBe(403);
        h.trash.mockResolvedValueOnce({ ok: false, kind: "not_found", detail: "Document not found" });
        expect((await request(app).post(`/projects/${P}/documents/${D}/trash`).set(...AUTH)).status).toBe(404);
    });

    it("restores for the web with no 30-day limit: only a connected application has one", async () => {
        h.restore.mockResolvedValue({ ok: true, data: { document_id: D, folder_id: null, folder_missing: false } });
        const res = await request(app).post(`/projects/${P}/documents/${D}/restore`).set(...AUTH);
        expect(res.status).toBe(200);
        const args = h.restore.mock.calls[0][1];
        expect(args).toMatchObject({ projectId: P, documentId: D, via: "web" });
        expect(args.undoWindowOnly).toBeUndefined();
    });
});

describe("DELETE /projects/:projectId/trash/:documentId", () => {
    it("deletes for good what is in the Papelera", async () => {
        h.purge.mockResolvedValue({ ok: true, data: { index_updated: true } });
        const res = await request(app).delete(`/projects/${P}/trash/${D}`).set(...AUTH);
        expect(res.status).toBe(204);
        expect(h.purge.mock.calls[0][1]).toEqual({ projectId: P, documentId: D, userId: "u1", userEmail: "u1@test.local" });
    });

    it("refuses what is not in the Papelera, and who may not delete it", async () => {
        h.purge.mockResolvedValueOnce({ ok: false, kind: "conflict", code: "move_to_trash_first", detail: "Move this document to the Papelera first; it is deleted for good from there." });
        const conflict = await request(app).delete(`/projects/${P}/trash/${D}`).set(...AUTH);
        expect(conflict.status).toBe(409);
        expect(conflict.body.code).toBe("move_to_trash_first");
        h.purge.mockResolvedValueOnce({ ok: false, kind: "forbidden", detail: "You do not have permission to delete this document." });
        expect((await request(app).delete(`/projects/${P}/trash/${D}`).set(...AUTH)).status).toBe(403);
    });
});
