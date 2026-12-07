import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Permanent destruction of document bytes (the class): every route that ends
// with a document, a version or a whole container of documents gone for good
// goes through the REAL requireAuth and requireMfaIfEnrolled. A signed-in
// account that has a second factor must have verified it in this session; an
// account with none is not asked. Moving to the Papelera and restoring destroy
// nothing and never ask. The services are replaced by spies: this test is
// about whether the service is reached.
const h = vi.hoisted(() => {
    const state = {
        assurance: { currentLevel: "aal1", nextLevel: "aal1" },
        db: null as any,
        calls: [] as string[],
        spy: (name: string, result: unknown) => async () => {
            state.calls.push(name);
            return result;
        },
    };
    return state;
});
vi.mock("../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => h.db) }));
vi.mock("../../lib/userLookup", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/userLookup")>()),
    syncProfileEmail: vi.fn(async () => null),
}));

vi.mock("../../modules/documents/documents.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/documents/documents.service")>()),
    deleteDocument: h.spy("deleteDocument", { ok: true }),
    deleteVersion: h.spy("deleteVersion", { ok: true, payload: {} }),
}));
vi.mock("../../modules/projects/projects.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/projects/projects.service")>()),
    purgeMatterDocument: h.spy("purgeMatterDocument", { ok: true }),
    deleteProjectFolder: h.spy("deleteProjectFolder", { ok: true }),
    deleteProject: h.spy("deleteProject", { ok: true }),
    trashMatterDocument: h.spy("trashMatterDocument", { ok: true, data: { document_id: "d1" } }),
    restoreMatterDocument: h.spy("restoreMatterDocument", { ok: true, data: { document_id: "d1" } }),
}));
vi.mock("../../modules/library/library.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/library/library.service")>()),
    deleteLibraryFolder: h.spy("deleteLibraryFolder", { ok: true, data: null }),
    bulkDeleteLibraryDocuments: h.spy("bulkDeleteLibraryDocuments", { ok: true, data: { deletedIds: ["d1"] } }),
}));
vi.mock("../../modules/workflows/workflows.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../modules/workflows/workflows.service")>()),
    deleteWorkflow: h.spy("deleteWorkflow", { ok: true }),
    deleteWorkflowAsset: h.spy("deleteWorkflowAsset", { ok: true }),
}));
import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";
import { LEGAL_VERSION } from "../../modules/user/user.service";

const AUTH = ["Authorization", "Bearer test"] as const;
const ORIGIN = "http://localhost:3000";
const P = "11111111-1111-4111-8111-111111111111";
const D = "22222222-2222-4222-8222-222222222222";
const V = "33333333-3333-4333-8333-333333333333";
const F = "44444444-4444-4444-8444-444444444444";
const W = "55555555-5555-4555-8555-555555555555";
const A = "66666666-6666-4666-8666-666666666666";

beforeEach(() => {
    const tables: Record<string, Row[]> = {
        user_profiles: [{ user_id: "owner", email: "owner@firm.example", terms_accepted_version: LEGAL_VERSION }],
    };
    const mem = memoryDb(tables, {});
    (mem.db as { auth?: unknown }).auth = {
        getUser: async () => ({
            data: { user: { id: "owner", email: "owner@firm.example", email_confirmed_at: "2026-01-01" } },
            error: null,
        }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: h.assurance, error: null }) },
    };
    h.db = mem.db;
    h.calls = [];
    h.assurance = { currentLevel: "aal1", nextLevel: "aal1" };
    vi.stubEnv("SUPABASE_URL", "http://identity.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "service-key");
});

const send = (method: "post" | "delete", path: string) => request(app)[method](path).set(...AUTH).set("Origin", ORIGIN);

// Each route that permanently destroys document bytes: its request and the service it reaches.
const DESTROYS: [string, () => request.Test, string][] = [
    ["delete for good from the Papelera (matter route)", () => send("delete", `/projects/${P}/trash/${D}`), "purgeMatterDocument"],
    ["delete a document for good (the web's delete; a personal document, or one in a matter's Papelera)", () => send("delete", `/single-documents/${D}`), "deleteDocument"],
    ["delete a document version", () => send("delete", `/single-documents/${D}/versions/${V}`), "deleteVersion"],
    ["delete a matter's folder with its documents", () => send("delete", `/projects/${P}/folders/${F}`), "deleteProjectFolder"],
    ["delete a whole matter", () => send("delete", `/projects/${P}`), "deleteProject"],
    ["delete a library folder with its documents", () => send("delete", `/library/file/folders/${F}`), "deleteLibraryFolder"],
    ["bulk delete library documents (a POST)", () => send("post", "/library/files/documents/bulk-delete").send({ ids: [D] }), "bulkDeleteLibraryDocuments"],
    ["delete a workflow with its attached documents", () => send("delete", `/workflows/${W}`), "deleteWorkflow"],
    ["delete a workflow's attached document", () => send("delete", `/workflows/${W}/assets/${A}`), "deleteWorkflowAsset"],
];

describe("second factor on permanently destroying document bytes", () => {
    it.each(DESTROYS)("%s: an enrolled account at aal1 is refused and nothing is destroyed", async (_n, call, service) => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const res = await call();
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("mfa_verification_required");
        expect(h.calls).not.toContain(service);
    });

    it.each(DESTROYS)("%s: the same account at aal2 goes through", async (_n, call, service) => {
        h.assurance = { currentLevel: "aal2", nextLevel: "aal2" };
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
        expect(res.status).toBeLessThan(300);
        expect(h.calls).toContain(service);
    });

    it.each(DESTROYS)("%s: an account with no second factor is not asked for one", async (_n, call, service) => {
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
        expect(res.status).toBeLessThan(300);
        expect(h.calls).toContain(service);
    });

    it.each([
        ["move to the Papelera", () => send("post", `/projects/${P}/documents/${D}/trash`), "trashMatterDocument"],
        ["restore from the Papelera", () => send("post", `/projects/${P}/documents/${D}/restore`), "restoreMatterDocument"],
    ] as const)("%s destroys nothing, so an enrolled account at aal1 is not asked", async (_n, call, service) => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const res = await call();
        expect(res.status).toBe(200);
        expect(h.calls).toContain(service);
    });
});
