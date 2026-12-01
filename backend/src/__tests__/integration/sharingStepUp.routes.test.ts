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

const FIRM = "11111111-1111-4111-8111-111111111111";
// Ids the training routes take as targets must be uuids.
const MEMBER = "22222222-2222-4222-8222-222222222222";
const MENTOR2 = "33333333-3333-4333-8333-333333333333";
const PUPIL1 = "44444444-4444-4444-8444-444444444444";
const MENTOR3 = "55555555-5555-4555-8555-555555555555";
const AUTH = ["Authorization", "Bearer test"] as const;
const ORIGIN = "http://localhost:3000";

function world() {
    const tables: Record<string, Row[]> = {
        organizations: [{ id: FIRM, name: "Despacho Aurora", deleted_at: null }],
        org_members: [
            { id: "m1", org_id: FIRM, user_id: "owner", role: "owner" },
            { id: "m2", org_id: FIRM, user_id: MEMBER, role: "member" },
            { id: "m3", org_id: FIRM, user_id: MENTOR2, role: "member" },
            { id: "m4", org_id: FIRM, user_id: PUPIL1, role: "member" },
            { id: "m5", org_id: FIRM, user_id: MENTOR3, role: "member" },
        ],
        user_profiles: [
            { user_id: "owner", email: "owner@firm.example", mfa_on_login: false, terms_accepted_version: LEGAL_VERSION },
            { user_id: MEMBER, email: "member@firm.example", terms_accepted_version: LEGAL_VERSION },
            { user_id: MENTOR2, email: "mentor2@firm.example", terms_accepted_version: LEGAL_VERSION },
            { user_id: PUPIL1, email: "pupil1@firm.example", terms_accepted_version: LEGAL_VERSION },
            { user_id: MENTOR3, email: "mentor3@firm.example", terms_accepted_version: LEGAL_VERSION },
            { user_id: "new", email: "new@firm.example", terms_accepted_version: LEGAL_VERSION },
            { user_id: "reader", email: "reader@firm.example", terms_accepted_version: LEGAL_VERSION },
        ],
        projects: [{ id: "p1", user_id: "owner", org_id: null, name: "Matter", visibility: "private", archived_at: null }],
        project_access_grants: [{ id: "g1", project_id: "p1", email: "reader@firm.example", role: "viewer" }],
        chats: [{ id: "c1", user_id: "owner", project_id: null, title: "Chat" }],
        chat_access_grants: [{ id: "cg1", chat_id: "c1", email: "reader@firm.example", role: "viewer" }],
        tabular_review_access_grants: [{ id: "rg1", tabular_review_id: "r1", email: "reader@firm.example", role: "viewer" }],
        tabular_reviews: [
            { id: "r1", user_id: "owner", project_id: null, title: "Review" },
            { id: "r2", user_id: "owner", project_id: "p1", title: "Review in a matter" },
        ],
        workflows: [{ id: "w1", user_id: "owner", org_id: null, title: "Workflow", visibility: "private" }],
        workflow_shares: [{ id: "s1", workflow_id: "w1", shared_with_email: "reader@firm.example", role: "viewer" }],
        training_mentors: [
            { org_id: FIRM, user_id: MENTOR2 },
            { org_id: FIRM, user_id: MENTOR3 },
        ],
        training_pupils: [{ org_id: FIRM, trainee_user_id: PUPIL1, mentor_user_id: MENTOR2 }],
    };
    const mem = memoryDb(tables, { private_matter_denied_project_ids: () => [] });
    (mem.db as { auth?: unknown }).auth = {
        getUser: async () => ({
            data: { user: { id: "owner", email: "owner@firm.example", email_confirmed_at: "2026-01-01" } },
            error: null,
        }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: h.assurance, error: null }) },
    };
    // The in-memory database has no upsert: write one as update-or-insert on the conflict columns.
    const from = mem.db.from.bind(mem.db) as (table: string) => any;
    (mem.db as { from: unknown }).from = (table: string) => {
        const query = from(table);
        query.upsert = (payload: Row | Row[], options: { onConflict: string }) => {
            const keys = options.onConflict.split(",");
            for (const item of [payload].flat()) {
                const existing = tables[table].find((r) => keys.every((k) => r[k] === item[k]));
                if (existing) Object.assign(existing, item);
                else tables[table].push({ id: `${table}-${tables[table].length + 1}`, ...item });
            }
            return from(table).select("*");
        };
        return query;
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
type Tables = Record<string, Row[]>;
const row = (t: Tables, table: string, id: string) => t[table].find((r) => r.id === id);
// Each change: its request, the status of a request that goes through, and what it leaves stored.
const CHANGES: [string, () => request.Test, number, (t: Tables) => boolean][] = [
    ["matter access grant", () => send("post", "/projects/p1/access", { email: "new@firm.example", role: "viewer" }), 201, (t) => t.project_access_grants.some((g) => g.email === "new@firm.example")],
    ["matter access revoke", () => send("delete", `/projects/p1/access/${reader}`), 204, (t) => !t.project_access_grants.some((g) => g.email === "reader@firm.example")],
    ["matter visibility", () => send("patch", "/projects/p1", { visibility: "private" }), 200, (t) => row(t, "projects", "p1")?.visibility === "private"],
    ["conversation access grant", () => send("post", "/chat/c1/access", { email: "new@firm.example", role: "viewer" }), 201, (t) => t.chat_access_grants.some((g) => g.email === "new@firm.example")],
    ["conversation access revoke", () => send("delete", `/chat/c1/access/${reader}`), 204, (t) => !t.chat_access_grants.some((g) => g.email === "reader@firm.example")],
    ["review access grant", () => send("post", "/tabular-review/r1/access", { email: "new@firm.example", role: "viewer" }), 201, (t) => t.tabular_review_access_grants.some((g) => g.email === "new@firm.example")],
    ["review access revoke", () => send("delete", `/tabular-review/r1/access/${reader}`), 204, (t) => !t.tabular_review_access_grants.some((g) => g.email === "reader@firm.example")],
    ["review move into a matter", () => send("patch", "/tabular-review/r1", { project_id: "p1" }), 200, (t) => row(t, "tabular_reviews", "r1")?.project_id === "p1"],
    ["review move out of a matter", () => send("patch", "/tabular-review/r2", { project_id: null }), 200, (t) => row(t, "tabular_reviews", "r2")?.project_id === null],
    ["workflow share", () => send("post", "/workflows/w1/share", { emails: ["new@firm.example"], role: "viewer" }), 204, (t) => t.workflow_shares.some((g) => g.shared_with_email === "new@firm.example")],
    ["workflow share revoke", () => send("delete", "/workflows/w1/shares/s1"), 204, (t) => !t.workflow_shares.some((g) => g.id === "s1")],
    ["workflow visibility", () => send("patch", "/workflows/w1", { visibility: "private" }), 200, (t) => row(t, "workflows", "w1")?.visibility === "private"],
    ["mentor designation", () => send("post", `/orgs/${FIRM}/training/mentors`, { user_id: MEMBER }), 201, (t) => t.training_mentors.some((m) => m.user_id === MEMBER)],
    ["mentor removal", () => send("delete", `/orgs/${FIRM}/training/mentors/${MENTOR3}`), 204, (t) => !t.training_mentors.some((m) => m.user_id === MENTOR3)],
    ["pupil assignment", () => send("post", `/orgs/${FIRM}/training/pupils`, { user_id: MEMBER, mentor_user_id: MENTOR2 }), 201, (t) => t.training_pupils.some((m) => m.trainee_user_id === MEMBER)],
    ["pupil release", () => send("delete", `/orgs/${FIRM}/training/pupils/${PUPIL1}`), 204, (t) => !t.training_pupils.some((m) => m.trainee_user_id === PUPIL1)],
];
const snapshot = () => JSON.stringify(h.state!.tables);

describe("second factor on changes to who can reach something", () => {
    it.each(CHANGES)("%s: an enrolled account at aal1 is refused and nothing is written", async (_name, call, _status, _applied) => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const before = snapshot();
        const res = await call();
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("mfa_verification_required");
        expect(snapshot()).toBe(before);
    });

    it.each(CHANGES)("%s: an account with no second factor is not asked for one, and the change is made", async (_name, call, status, applied) => {
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
        expect(res.status).toBe(status);
        expect(applied(h.state!.tables)).toBe(true);
    });

    it.each(CHANGES)("%s: the same account at aal2 is not refused for the second factor, and the change is made", async (_name, call, status, applied) => {
        h.assurance = { currentLevel: "aal2", nextLevel: "aal2" };
        const res = await call();
        expect(res.body.code).not.toBe("mfa_verification_required");
        expect(res.status).toBe(status);
        expect(applied(h.state!.tables)).toBe(true);
    });

    it.each([
        ["matter", "/projects/p1", { name: "Renamed matter" }],
        ["workflow", "/workflows/w1", { metadata: { title: "Renamed workflow" } }],
        ["review", "/tabular-review/r1", { title: "Renamed review" }],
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
