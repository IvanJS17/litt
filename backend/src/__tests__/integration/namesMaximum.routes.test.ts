import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { supabaseState, resetSupabaseState } from "../helpers/supabaseMock";


// ---------------------------------------------------------------------------
// Hoisted mock fns we want to reconfigure per-test.
// ---------------------------------------------------------------------------
const { checkProjectAccess, checkWorkflowAccess, deleteUserProjects, getOrgRole } = vi.hoisted(
    () => ({
        checkProjectAccess: vi.fn(),
        checkWorkflowAccess: vi.fn(),
        deleteUserProjects: vi.fn(),
        getOrgRole: vi.fn(),
    }),
);

// ---------------------------------------------------------------------------
// Supabase + auth stubs, shared with the other route suites via ../helpers/.
// Every suite here mounts `app`, which loads every router, so they all need the
// same fakes; see helpers/supabaseMock.ts for how `supabaseState` (seeded in
// beforeEach below) drives the responses.
//
// `vi.mock` factories are hoisted above the imports, so they cannot close over
// a top-level import binding — they pull the helper in dynamically instead. The
// explicit ".js" is what TypeScript's node16 module resolution requires of a
// dynamic (ECMAScript) import; Vite resolves it back to the .ts source, and
// both specifiers resolve to the same module instance as the static import
// above, so the state object the tests mutate is the one the stub reads.
// ---------------------------------------------------------------------------
vi.mock("../../lib/supabase", async () => {
    const { mockSupabase } = await import("../helpers/supabaseMock.js");
    return { createServerSupabase: vi.fn(() => mockSupabase()) };
});

vi.mock("../../middleware/auth", async () => {
    const { authMock } = await import("../helpers/authMock.js");
    return authMock();
});

vi.mock("../../lib/access", async (importOriginal) => ({
    // Pure helpers (visibility parsing) come from the real module; only the
    // database-backed checks are stubbed.
    ...(await importOriginal<typeof import("../../lib/access")>()),
    checkProjectAccess: (...args: unknown[]) => checkProjectAccess(...args),
    checkWorkflowAccess: (...args: unknown[]) => checkWorkflowAccess(...args),
    ensureDocAccess: vi.fn(async () => ({ ok: true, isCreator: true })),
    createDocumentAccessChecker: (userId: string, email: string | undefined, db: Parameters<typeof ensureDocAccess>[3]) =>
      (doc: Parameters<typeof ensureDocAccess>[0]) => ensureDocAccess(doc, userId, email, db),
    ensureReviewAccess: vi.fn(async () => ({ ok: true, isCreator: true })),
    filterAccessibleDocumentIds: vi.fn(async (ids: string[]) => ids),
    listAccessibleProjectIds: vi.fn(async () => []),
    getOrgRole: (...args: unknown[]) => getOrgRole(...args),
}));

vi.mock("../../application/accounts/dataCleanup", () => ({
    deleteUserProjects: (...args: unknown[]) => deleteUserProjects(...args),
    deleteAllUserChats: vi.fn(async () => {}),
    deleteAllUserTabularReviews: vi.fn(async () => {}),
    deleteUserAccountData: vi.fn(async () => {}),
}));

vi.mock("../../lib/documentVersions", () => ({
    attachActiveVersionPaths: vi.fn(async () => {}),
    attachLatestVersionNumbers: vi.fn(async () => {}),
    contentSha256: vi.fn(() => "0".repeat(64)),
    loadActiveVersion: vi.fn(async () => null),
}));

import { app } from "../../app";
import { TEST_USER_ID } from "../helpers/authMock";
import { ensureDocAccess } from "../../lib/access";
import { resetEnsuredDefaultUsersForTests } from "../../lib/workflowCatalog";

const AUTH = ["Authorization", "Bearer test"] as const;

// Names are counted in code points: an astral character is two UTF-16 units.
const NAME_MAX = 200;
const name = (n: number) => "\u{1D49C}".repeat(n);

beforeEach(() => {
    vi.clearAllMocks();
    resetSupabaseState();
    resetEnsuredDefaultUsersForTests();
    getOrgRole.mockResolvedValue(null);
    checkWorkflowAccess.mockImplementation(async (_id: string, userId: string) => ({
        ok: true,
        isCreator: true,
        orgRole: null,
        projectRole: "owner",
        workflow: supabaseState.tables.workflows?.data ?? { id: "w1", user_id: userId },
    }));
});

describe("names have a maximum where they are written", () => {
    it.each([
        ["create", "post", "/workflows"],
        ["update", "patch", "/workflows/w1"],
    ] as const)("a workflow title on %s: at the maximum accepted, one over refused", async (_label, method, path) => {
        supabaseState.tables.workflows = { data: { id: "w1", user_id: TEST_USER_ID, title: "t" }, error: null };
        const send = (title: string) =>
            request(app)[method](path).set(...AUTH).send({ metadata: { title, type: "assistant" } });
        const over = await send(name(NAME_MAX + 1));
        expect(over.status).toBe(400);
        expect(supabaseState.inserts.filter((i) => i.table === "workflows")).toHaveLength(0);
        const at = await send(name(NAME_MAX));
        expect(at.status).toBeLessThan(300);
    });

    it("a library folder name on create and rename: at the maximum accepted, one over refused", async () => {
        supabaseState.tables.library_folders = {
            data: { id: "f1", user_id: TEST_USER_ID, library_kind: "file", org_id: null, name: "x" },
            error: null,
        };
        const create = (n: string) =>
            request(app).post("/library/files/folders").set(...AUTH).send({ name: n });
        const rename = (n: string) =>
            request(app).patch("/library/files/folders/f1").set(...AUTH).send({ name: n });
        expect((await create(name(NAME_MAX + 1))).status).toBe(400);
        expect((await rename(name(NAME_MAX + 1))).status).toBe(400);
        expect((await create(name(NAME_MAX))).status).toBe(201);
        expect((await rename(name(NAME_MAX))).status).toBe(200);
    });

    it("a folder name made by a folder upload keeps its own maximum of 255", async () => {
        supabaseState.rpc = { data: [{ id: "f1" }], error: null };
        const resolve = (n: string) =>
            request(app)
                .post("/library/files/folder-paths/resolve")
                .set(...AUTH)
                .send({ segments: ["ok", n] });
        expect((await resolve("a".repeat(256))).status).toBe(400);
        expect(supabaseState.rpcCalls.filter((c) => c.fn === "resolve_library_folder_path")).toHaveLength(0);
        expect((await resolve("a".repeat(255))).status).toBe(200);
    });
});
