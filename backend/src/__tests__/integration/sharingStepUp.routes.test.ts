import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Changes to who can reach a matter, a conversation, a review or a workflow,
// to a matter's or workflow's visibility, and to who mentors whom, over HTTP
// through the REAL requireAuth and requireMfaIfEnrolled: a signed-in account
// that has a second factor must have verified it in this session before any of
// them is written; an account with no factor is not asked for one.
const h = vi.hoisted(() => ({
    assurance: { currentLevel: "aal1", nextLevel: "aal1" },
    state: null as null | { db: any; tables: Record<string, Row[]> },
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => h.state!.db),
}));
vi.mock("../../lib/userLookup", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/userLookup")>()),
    syncProfileEmail: vi.fn(async () => null),
}));
import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";
import { LEGAL_VERSION } from "../../modules/user/user.service";

const AUTH = ["Authorization", "Bearer test"] as const;
const ORIGIN = "http://localhost:3000";

function world() {
    const tables: Record<string, Row[]> = {
        organizations: [{ id: "firm", name: "Despacho Aurora", deleted_at: null }],
        org_members: [
            { id: "m1", org_id: "firm", user_id: "owner", role: "owner" },
            { id: "m2", org_id: "firm", user_id: "member", role: "member" },
        ],
        user_profiles: [
            { user_id: "owner", email: "owner@firm.example", mfa_on_login: false, terms_accepted_version: LEGAL_VERSION },
            { user_id: "member", email: "member@firm.example", terms_accepted_version: LEGAL_VERSION },
        ],
        projects: [{ id: "p1", user_id: "owner", org_id: null, name: "Matter", visibility: "private", archived_at: null }],
        project_access_grants: [{ id: "g1", project_id: "p1", email: "reader@firm.example", role: "viewer" }],
        chats: [{ id: "c1", user_id: "owner", project_id: null, title: "Chat" }],
        chat_access_grants: [{ id: "cg1", chat_id: "c1", email: "reader@firm.example", role: "viewer" }],
        tabular_reviews: [{ id: "r1", user_id: "owner", project_id: null, title: "Review" }],
        workflows: [{ id: "w1", user_id: "owner", org_id: null, title: "Workflow", visibility: "private" }],
        workflow_shares: [{ id: "s1", workflow_id: "w1", shared_with_email: "reader@firm.example", role: "viewer" }],
        training_mentors: [],
        training_pupils: [],
    };
    const mem = memoryDb(tables, { private_matter_denied_project_ids: () => [] });
    (mem.db as { auth?: unknown }).auth = {
        getUser: async () => ({
            data: { user: { id: "owner", email: "owner@firm.example", email_confirmed_at: "2026-01-01" } },
            error: null,
        }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: h.assurance, error: null }) },
    };
    return { tables, db: mem.db };
}

beforeEach(() => {
    h.state = world();
    h.assurance = { currentLevel: "aal1", nextLevel: "aal1" };
    vi.stubEnv("SUPABASE_URL", "http://identity.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "service-key");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ users: [] })));
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

const send = (method: "post" | "patch" | "delete" | "put", path: string, body?: object) =>
    request(app)[method](path).set(...AUTH).set("Origin", ORIGIN).send(body);

const reader = "reader%40firm.example";
const CHANGES: [string, () => request.Test][] = [
    ["matter access grant", () => send("post", "/projects/p1/access", { email: "new@firm.example", role: "viewer" })],
    ["matter access revoke", () => send("delete", `/projects/p1/access/${reader}`)],
    ["matter visibility", () => send("patch", "/projects/p1", { visibility: "private" })],
    ["conversation access grant", () => send("post", "/chat/c1/access", { email: "new@firm.example", role: "viewer" })],
    ["conversation access revoke", () => send("delete", `/chat/c1/access/${reader}`)],
    ["review access grant", () => send("post", "/tabular-review/r1/access", { email: "new@firm.example", role: "viewer" })],
    ["review access revoke", () => send("delete", `/tabular-review/r1/access/${reader}`)],
    ["workflow share", () => send("post", "/workflows/w1/share", { emails: ["new@firm.example"], role: "viewer" })],
    ["workflow share revoke", () => send("delete", "/workflows/w1/shares/s1")],
    ["workflow visibility", () => send("patch", "/workflows/w1", { visibility: "private" })],
    ["mentor designation", () => send("post", "/orgs/firm/training/mentors", { user_id: "member" })],
    ["mentor removal", () => send("delete", "/orgs/firm/training/mentors/member")],
    ["pupil assignment", () => send("post", "/orgs/firm/training/pupils", { user_id: "member", mentor_user_id: "owner" })],
    ["pupil release", () => send("delete", "/orgs/firm/training/pupils/member")],
];
const snapshot = () => JSON.stringify(h.state!.tables);

describe("second factor on changes to who can reach something", () => {
    it.each(CHANGES)("%s: an enrolled account at aal1 is refused and nothing is written", async (_name, call) => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const before = snapshot();
        const res = await call();
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("mfa_verification_required");
        expect(snapshot()).toBe(before);
    });

    it.each(CHANGES)("%s: an account with no second factor is not asked for one", async (_name, call) => {
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
    });

    it.each(CHANGES)("%s: the same account at aal2 is not refused for the second factor", async (_name, call) => {
        h.assurance = { currentLevel: "aal2", nextLevel: "aal2" };
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
    });

    it.each([
        ["matter", "/projects/p1", { name: "Renamed matter" }],
        ["workflow", "/workflows/w1", { metadata: { title: "Renamed workflow" } }],
    ] as const)("a %s update that carries no visibility is not asked for the second factor", async (_name, path, body) => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const res = await send("patch", path, body);
        expect(res.status).toBe(200);
    });

    it("a matter visibility switch of an account with no second factor still succeeds", async () => {
        const res = await send("patch", "/projects/p1", { visibility: "private" });
        expect(res.status).toBe(200);
    });
});
