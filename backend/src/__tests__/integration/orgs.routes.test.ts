import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ownerlessRpcResult } from "../helpers/ownerlessRpc";
import { handoverRpcResult } from "../helpers/handoverRpc";
import { fakeIdentityService } from "../helpers/fakeIdentityService";

// ---------------------------------------------------------------------------
// Organizations, invitations and project organization overrides, over HTTP.
//
// lib/orgs.ts and lib/projectAccess.ts are unit-tested against their own
// fakes; what this file pins down is the part only the router owns — which
// failure kind becomes which status code, who is allowed through each
// endpoint, and the response shapes the web UI is written against.
//
// The Supabase stub here is STATEFUL, so an invitation created through POST
// really is the row a later accept/cancel finds.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;
let idCounter: number;
let currentUser: { id: string; email: string };
// Force one table's writes to fail, so the router's db_error arm can be
// exercised over real HTTP rather than reasoned about.
let writeErrors: Record<string, { message: string; code?: string }>;
// Reads of one table and column list ("table:cols") fail.
let readErrors: Record<string, { message: string; code?: string }>;
// When set, a withdrawal's write of its invitation waits on it.
let gateCancellations: null | (() => Promise<void>);

function resetState() {
    idCounter = 1;
    writeErrors = {};
    readErrors = {};
    gateCancellations = null;
    currentUser = { id: "owner-1", email: "owner@firm.example" };
    tables = {
        organizations: [{ id: "org-1", name: "Acme LLP", created_by: "owner-1" }],
        org_members: [
            {
                id: "m-1",
                org_id: "org-1",
                user_id: "owner-1",
                role: "owner",
                created_at: "t1",
            },
            {
                id: "m-2",
                org_id: "org-1",
                user_id: "member-1",
                role: "member",
                created_at: "t2",
            },
        ],
        org_invitations: [],
        user_profiles: [
            {
                user_id: "owner-1",
                email: "owner@firm.example",
                display_name: "Ada",
            },
            {
                user_id: "member-1",
                email: "member@firm.example",
                display_name: "Mel",
            },
        ],
        projects: [
            {
                id: "proj-1",
                user_id: "owner-1",
                org_id: "org-1",
                // Open to the whole organization: the cases below are about
                // roles and overrides, not about privacy.
                visibility: "organization",
                name: "Matter Alpha",
                created_at: "t1",
            },
        ],
        chats: [
            {
                id: "chat-1",
                user_id: "member-1",
                project_id: "proj-1",
                org_id: "org-1",
                title: "Research thread",
                created_at: "t2",
            },
        ],
        tabular_reviews: [
            {
                id: "review-1",
                user_id: "owner-1",
                project_id: "proj-1",
                org_id: "org-1",
                title: "Disclosure review",
                created_at: "t3",
            },
        ],
        skills: [
            {
                id: "skill-1",
                user_id: "owner-1",
                org_id: "org-1",
                visibility: "organization",
                title: "Disclosure skill",
                type: "tabular",
                created_at: "t4",
            },
        ],
        playbooks: [
            {
                id: "playbook-1",
                user_id: "member-1",
                org_id: "org-1",
                // Private on purpose: a purge reaches every member's work,
                // not only what the organization's owners already own.
                visibility: "private",
                name: "Supplier terms",
                created_at: "t5",
            },
        ],
        project_access_grants: [],
        project_org_access_overrides: [],
        audit_events: [],
        documents: [],
        project_subfolders: [],
    };
}
resetState();

function query(table: string) {
    const filters: (
        | { type: "eq"; col: string; val: unknown }
        | { type: "neq"; col: string; val: unknown }
        | { type: "in"; col: string; vals: unknown[] }
    )[] = [];
    let op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
    let columns: unknown;
    let payload: Row | Row[] | null = null;
    let conflictCols: string[] = [];

    const ensure = () => (tables[table] ??= []);
    const matches = (rows: Row[]) =>
        rows.filter((r) =>
            filters.every((f) => {
                if (f.type === "eq") return r[f.col] === f.val;
                if (f.type === "neq") return r[f.col] !== f.val;
                return f.vals.includes(r[f.col]);
            }),
        );

    function resolveMany(): Promise<{
        data: Row[] | null;
        error: { message: string; code?: string } | null;
    }> {
        const arr = ensure();
        if (op === "select" && readErrors[`${table}:${columns}`]) {
            return Promise.resolve({
                data: null,
                error: readErrors[`${table}:${columns}`],
            });
        }
        if (op !== "select" && writeErrors[table]) {
            return Promise.resolve({ data: null, error: writeErrors[table] });
        }
        if (op === "insert" || op === "upsert") {
            const rows = Array.isArray(payload) ? payload : [payload as Row];
            const out: Row[] = [];
            for (const r of rows) {
                const existing =
                    op === "upsert" && conflictCols.length > 0
                        ? arr.find((e) =>
                              conflictCols.every((c) => e[c] === r[c]),
                          )
                        : undefined;
                if (existing) {
                    Object.assign(existing, r);
                    out.push(existing);
                } else {
                    const created = {
                        id: `row-${idCounter++}`,
                        created_at: `t${idCounter}`,
                        ...r,
                    };
                    arr.push(created);
                    out.push(created);
                }
            }
            return Promise.resolve({ data: out, error: null });
        }
        const matched = matches(arr);
        if (op === "update") {
            for (const r of matched) Object.assign(r, payload as Row);
            return Promise.resolve({ data: matched, error: null });
        }
        if (op === "delete") {
            tables[table] = arr.filter((r) => !matched.includes(r));
            return Promise.resolve({ data: matched, error: null });
        }
        return Promise.resolve({ data: matched, error: null });
    }

    const builder: Record<string, unknown> = {
        select: (cols?: unknown) => {
            columns = cols;
            return builder;
        },
        order: () => builder,
        limit: () => builder,
        range: () => builder,
        // Keyset cursors: this fixture returns every match on each page and
        // the pager stops when a page does not advance.
        gt: () => builder,
        eq: (col: string, val: unknown) => {
            filters.push({ type: "eq", col, val });
            return builder;
        },
        is: (col: string, val: unknown) => {
            // Existing fixtures omit nullable columns.
            for (const row of tables[table] ?? []) if (!(col in row)) row[col] = null;
            filters.push({ type: "eq", col, val });
            return builder;
        },
        // `.filter(col, "eq" | "is", val)` — the connector workspace filter.
        filter: (col: string, _operator: string, val: unknown) => {
            for (const row of tables[table] ?? []) if (!(col in row)) row[col] = null;
            filters.push({ type: "eq", col, val });
            return builder;
        },
        // `.not(col, "is", null)` — the only negation the routes use.
        not: (col: string, operator: string, val: unknown) => {
            if (operator === "is" && val === null) {
                filters.push({ type: "neq", col, val: null });
            }
            return builder;
        },
        neq: (col: string, val: unknown) => {
            filters.push({ type: "neq", col, val });
            return builder;
        },
        in: (col: string, vals: unknown[]) => {
            filters.push({ type: "in", col, vals });
            return builder;
        },
        insert: (p: Row | Row[]) => {
            op = "insert";
            payload = p;
            return builder;
        },
        upsert: (p: Row | Row[], opts?: { onConflict?: string }) => {
            op = "upsert";
            payload = p;
            conflictCols = (opts?.onConflict ?? "")
                .split(",")
                .map((c) => c.trim())
                .filter(Boolean);
            return builder;
        },
        update: (p: Row) => {
            op = "update";
            payload = p;
            return builder;
        },
        delete: () => {
            op = "delete";
            return builder;
        },
        single: async () => {
            const { data, error } = await resolveMany();
            return { data: data?.[0] ?? null, error };
        },
        maybeSingle: async () => {
            const { data, error } = await resolveMany();
            return { data: data?.[0] ?? null, error };
        },
        then: (
            resolve: (v: {
                data: Row[] | null;
                error: { message: string; code?: string } | null;
            }) => unknown,
            reject?: (e: unknown) => unknown,
        ) =>
            (gateCancellations &&
            op === "update" &&
            table === "org_invitations" &&
            (payload as Row).status === "cancelled"
                ? gateCancellations()
                : Promise.resolve()
            )
                .then(() => resolveMany())
                .then(resolve, reject),
    };
    return builder;
}

const inviteMail = vi.hoisted(() => vi.fn());
const updateIdentity = vi.hoisted(() => vi.fn());
const idp = fakeIdentityService();
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => ({
        from: (t: string) => query(t),
        rpc: vi.fn((name?: string, args?: Record<string, unknown>) => {
            if (name === "soft_delete_organization") {
                if (writeErrors.organizations) return Promise.resolve({ data: null, error: writeErrors.organizations });
                const org = tables.organizations.find((row) => row.id === args?.p_org_id);
                if (org) org.deleted_at = new Date().toISOString();
                return Promise.resolve({ data: null, error: null });
            }
            // Whether an item has an Owner left is the database's to say.
            const ownerless = ownerlessRpcResult(tables, name ?? "", args);
            if (ownerless) return Promise.resolve(ownerless);
            // ... and so is what a departing member alone owns.
            const handover = handoverRpcResult(tables, name ?? "", args);
            if (handover) return Promise.resolve(handover);
            // The one function these routes rely on for its effect: replace
            // an organization's model list for one provider.
            if (name === "replace_org_router_models" && args) {
                if (writeErrors.org_router_models)
                    return Promise.resolve({
                        data: null,
                        error: writeErrors.org_router_models,
                    });
                const kept = (tables.org_router_models ?? []).filter(
                    (row) =>
                        row.org_id !== args.target_org_id ||
                        row.router !== args.target_router,
                );
                tables.org_router_models = [
                    ...kept,
                    ...(args.target_model_ids as string[]).map(
                        (model_id, sort_order) => ({
                            org_id: args.target_org_id,
                            router: args.target_router,
                            model_id,
                            sort_order,
                        }),
                    ),
                ];
            }
            return Promise.resolve({ data: [], error: null });
        }),
        auth: {
            getUser: () =>
                Promise.resolve({
                    data: { user: { id: currentUser.id } },
                    error: null,
                }),
            admin: {
                inviteUserByEmail: inviteMail,
                updateUserById: updateIdentity,
                getUserById: (id: string) => idp.getUserById(id),
                deleteUser: (id: string) => idp.deleteUser(id),
            },
        },
    })),
}));

vi.mock("../../middleware/auth", () => ({
    requireAuth: (
        _req: unknown,
        res: { locals: Record<string, unknown> },
        next: () => void,
    ) => {
        res.locals.userId = currentUser.id;
        res.locals.userEmail = currentUser.email;
        next();
    },
    requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) =>
        next(),
}));

vi.mock("../../lib/documentVersions", () => ({
    attachActiveVersionPaths: vi.fn(async () => {}),
    attachLatestVersionNumbers: vi.fn(async () => {}),
    contentSha256: vi.fn(() => "0".repeat(64)),
    loadActiveVersion: vi.fn(async () => null),
}));

import { app } from "../../app";

const AUTH = ["Authorization", "Bearer test"] as const;
const as = (id: string, email: string) => {
    currentUser = { id, email };
};

beforeEach(() => {
    vi.clearAllMocks();
    resetState();
    idp.reset();
    idp.attachTables(() => tables);
    inviteMail.mockReset().mockImplementation(idp.invite);
    updateIdentity.mockReset().mockImplementation(idp.updateUserById);
    vi.stubEnv("SUPABASE_URL", "http://identity.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "service-key");
    vi.stubGlobal("fetch", vi.fn(idp.fetch));
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

describe("GET /orgs", () => {
    it("returns each membership with the caller's role and roster size", async () => {
        as("member-1", "member@firm.example");
        const res = await request(app).get("/orgs").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body).toEqual([
            expect.objectContaining({
                id: "org-1",
                name: "Acme LLP",
                role: "member",
                member_count: 2,
            }),
        ]);
    });

    it("says whether the caller may use a personal mailbox in each organization", async () => {
        tables.email_intake_authorizations = [{ org_id: "org-1", user_id: "member-1" }];
        as("member-1", "member@firm.example");
        const allowed = await request(app).get("/orgs").set(...AUTH);
        expect(allowed.body[0].personal_mailbox_authorized).toBe(true);
        as("owner-1", "owner@firm.example");
        const notAllowed = await request(app).get("/orgs").set(...AUTH);
        expect(notAllowed.body[0].personal_mailbox_authorized).toBe(false);
    });

    it("is empty for someone in no organization", async () => {
        as("loner", "loner@example.com");
        const res = await request(app).get("/orgs").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
    });
});

// Every account has an organization of its own, behind the scenes. Over HTTP
// it is not an organization at all: not listed, and every route that names
// one answers for it as for an id that names nothing — to its owner too.
describe("a personal organization", () => {
    beforeEach(() => {
        tables.organizations.push({
            id: "mine",
            name: "Personal",
            kind: "personal",
            personal_user_id: "owner-1",
            created_by: "owner-1",
        });
        tables.org_members.push({
            id: "m-mine",
            org_id: "mine",
            user_id: "owner-1",
            role: "owner",
            created_at: "t0",
        });
    });

    it("is not among the caller's organizations", async () => {
        const res = await request(app).get("/orgs").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body.map((org: { id: string }) => org.id)).toEqual([
            "org-1",
        ]);
    });

    it.each([
        ["get", "/orgs/mine", undefined],
        ["patch", "/orgs/mine", { name: "Mine, renamed" }],
        ["delete", "/orgs/mine", undefined],
        ["get", "/orgs/mine/logo", undefined],
        ["put", "/orgs/mine/logo", { data_url: "data:image/png;base64,AAAA" }],
        ["delete", "/orgs/mine/logo", undefined],
        ["get", "/orgs/mine/resources", undefined],
        ["get", "/orgs/mine/members", undefined],
        ["patch", "/orgs/mine/members/owner-1", { role: "member" }],
        ["delete", "/orgs/mine/members/owner-1", undefined],
        ["get", "/orgs/mine/members/owner-1/handover", undefined],
        ["post", "/orgs/mine/invitations", { email: "friend@example.com" }],
        ["get", "/orgs/mine/invitations", undefined],
        ["delete", "/orgs/mine/invitations/inv-1", undefined],
        ["post", "/orgs/mine/invitations/inv-1/resend", undefined],
        ["get", "/orgs/mine/api-keys", undefined],
        ["put", "/orgs/mine/api-keys/policy", { capability: "ai", allowed: false }],
        ["put", "/orgs/mine/api-keys/openrouter/models", { models: [] }],
        ["put", "/orgs/mine/api-keys/openai", { api_key: "sk-test" }],
        ["patch", "/orgs/mine/api-keys/openai", { enabled: false }],
    ] as const)("%s %s answers 404, to its owner too", async (method, path, body) => {
        const before = JSON.stringify(tables);
        const pending = request(app)[method](path).set(...AUTH);
        const res = await (body ? pending.send(body) : pending);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ detail: "Organization not found" });
        // Nothing was renamed, removed, invited or saved on the way.
        expect(JSON.stringify(tables)).toBe(before);
    });

    it("is refused by every route that names an organization, including ones added later", () => {
        // The cases above are the routes that exist today. This reads the
        // router itself, so a new /:orgId route cannot be added without the
        // guard: each must use requireOrgAuth (reads) or requireOrgMutation
        // (writes, which add the second factor), never requireAuth alone.
        const source = readFileSync(
            resolve(__dirname, "../../modules/orgs/orgs.routes.ts"),
            "utf8",
        );
        const routes = [
            ...source.matchAll(
                /orgsRouter\.(?:get|post|put|patch|delete)\(\s*"(\/:orgId[^"]*)",\s*(\w+),/g,
            ),
        ].map(([, path, guard]) => ({ path, guard }));
        expect(routes.length).toBeGreaterThanOrEqual(21);
        expect(
            routes.filter(
                (route) =>
                    route.guard !== "requireOrgAuth" &&
                    route.guard !== "requireOrgMutation",
            ),
        ).toEqual(
            [],
        );
    });

    it("leaves a team organization's routes as they were", async () => {
        const res = await request(app).get("/orgs/org-1").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id: "org-1", role: "owner" });
    });
});

describe("POST /orgs", () => {
    it("creates the org and makes the caller its first owner", async () => {
        as("founder", "founder@new.example");
        const res = await request(app)
            .post("/orgs")
            .set(...AUTH)
            .send({ name: "  New Firm  " });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ name: "New Firm", role: "owner" });
        expect(
            tables.org_members.filter((m) => m.user_id === "founder"),
        ).toEqual([expect.objectContaining({ role: "owner" })]);
    });

    it("400s a blank name", async () => {
        const res = await request(app)
            .post("/orgs")
            .set(...AUTH)
            .send({ name: "   " });
        expect(res.status).toBe(400);
    });
});

describe("PATCH /orgs/:orgId", () => {
    it("records a rename with the old and new names", async () => {
        const res = await request(app)
            .patch("/orgs/org-1")
            .set(...AUTH)
            .send({ name: "  Acme Partners  " });
        expect(res.status).toBe(200);
        expect(tables.audit_events.at(-1)).toMatchObject({
            action: "org.renamed",
            org_id: "org-1",
            user_id: "owner-1",
            user_email: "owner@firm.example",
            title: "Acme Partners",
            surface: "organization",
            detail: { previous_name: "Acme LLP", name: "Acme Partners" },
        });
    });

    it("fails without a rename event when the previous name cannot be read", async () => {
        readErrors["organizations:name"] = { message: "boom" };
        const res = await request(app)
            .patch("/orgs/org-1")
            .set(...AUTH)
            .send({ name: "Acme Partners" });
        expect(res.status).toBe(500);
        expect(tables.audit_events).toEqual([]);
        expect(tables.organizations[0].name).toBe("Acme LLP");
    });

    it("records nothing when the name is unchanged", async () => {
        const res = await request(app)
            .patch("/orgs/org-1")
            .set(...AUTH)
            .send({ name: "Acme LLP" });
        expect(res.status).toBe(200);
        expect(tables.audit_events).toEqual([]);
    });
});

describe("org membership", () => {
    it("404s an org the caller does not belong to", async () => {
        as("stranger", "stranger@example.com");
        const res = await request(app).get("/orgs/org-1").set(...AUTH);
        expect(res.status).toBe(404);
    });

    it("lists members with their identity for the roster UI", async () => {
        const res = await request(app).get("/orgs/org-1/members").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body).toEqual([
            expect.objectContaining({
                user_id: "owner-1",
                role: "owner",
                email: "owner@firm.example",
                display_name: "Ada",
            }),
            expect.objectContaining({
                user_id: "member-1",
                role: "member",
                email: "member@firm.example",
            }),
        ]);
    });

    it("409s an attempt to demote the last owner", async () => {
        const res = await request(app)
            .patch("/orgs/org-1/members/owner-1")
            .set(...AUTH)
            .send({ role: "member" });
        expect(res.status).toBe(409);
        expect(res.body.detail).toBe(
            "An organization must keep at least one owner.",
        );
    });

    it("403s a plain member trying to re-role somebody", async () => {
        as("member-1", "member@firm.example");
        const res = await request(app)
            .patch("/orgs/org-1/members/owner-1")
            .set(...AUTH)
            .send({ role: "member" });
        expect(res.status).toBe(403);
        expect(res.body.detail).toBe("Only an organization admin can do that.");
    });

    it("403s an admin trying to appoint another admin, naming the owner role", async () => {
        // A separate refusal from the member's: "only an admin can do that"
        // would be untrue for somebody who is one.
        tables.org_members[1].role = "admin";
        tables.org_members.push({
            id: "m-3",
            org_id: "org-1",
            user_id: "member-2",
            role: "member",
            created_at: "t3",
        });
        as("member-1", "member@firm.example");
        const res = await request(app)
            .patch("/orgs/org-1/members/member-2")
            .set(...AUTH)
            .send({ role: "admin" });
        expect(res.status).toBe(403);
        expect(res.body.detail).toBe("Only an organization owner can do that.");
        expect(tables.org_members[2].role).toBe("member");
    });

    it("403s an admin trying to remove an owner", async () => {
        tables.org_members[1].role = "admin";
        as("member-1", "member@firm.example");
        const res = await request(app)
            .delete("/orgs/org-1/members/owner-1")
            .set(...AUTH);
        expect(res.status).toBe(403);
        expect(res.body.detail).toBe("Only an organization owner can do that.");
        expect(tables.org_members).toHaveLength(2);
    });

    it("lets a member leave on their own (204)", async () => {
        as("member-1", "member@firm.example");
        const res = await request(app)
            .delete("/orgs/org-1/members/member-1")
            .set(...AUTH);
        expect(res.status).toBe(204);
        expect(tables.org_members.map((m) => m.user_id)).toEqual(["owner-1"]);
    });

    it("409s with a code when removing or leaving as a training mentor with pupils", async () => {
        tables.training_pupils = [{ org_id: "org-1", trainee_user_id: "owner-1", mentor_user_id: "member-1" }];
        as("owner-1", "owner@firm.example");
        const removed = await request(app).delete("/orgs/org-1/members/member-1").set(...AUTH);
        expect(removed.status).toBe(409);
        expect(removed.body.code).toBe("training_mentor_has_pupils");
        as("member-1", "member@firm.example");
        const left = await request(app).delete("/orgs/org-1/members/member-1").set(...AUTH);
        expect(left.status).toBe(409);
        expect(left.body.code).toBe("training_mentor_has_pupils");
        expect(tables.org_members.map((m) => m.user_id)).toContain("member-1");
        tables.training_pupils = [];
        expect((await request(app).delete("/orgs/org-1/members/member-1").set(...AUTH)).status).toBe(204);
    });

    // A member's public projects and skills that nobody else owns are
    // handed to a named successor before they can go.
    describe("with work only they own", () => {
        beforeEach(() => {
            tables.projects.push({
                id: "proj-public",
                user_id: "member-1",
                org_id: "org-1",
                visibility: "organization",
                name: "Public matter",
            });
            tables.chats.push({
                id: "chat-own",
                user_id: "member-1",
                project_id: null,
                org_id: "org-1",
            });
        });

        it("tells an admin what removing them would hand over and delete", async () => {
            const res = await request(app)
                .get("/orgs/org-1/members/member-1/handover")
                .set(...AUTH);
            expect(res.status).toBe(200);
            expect(res.body).toEqual({
                projects: [{ id: "proj-public", title: "Public matter" }],
                skills: [],
                chats: 1,
                reviews: 0,
                documents: 0,
                sharedChats: 0,
                sharedReviews: 0,
                sharedDocuments: 0,
                privateProjects: 0,
                privateSkills: 0,
            });
        });

        it("tells the member the same about leaving, and nobody else", async () => {
            as("member-1", "member@firm.example");
            const own = await request(app)
                .get("/orgs/org-1/members/member-1/handover")
                .set(...AUTH);
            expect(own.status).toBe(200);
            // A plain member asking about somebody else.
            const other = await request(app)
                .get("/orgs/org-1/members/owner-1/handover")
                .set(...AUTH);
            expect(other.status).toBe(403);
        });

        it("defaults the bulk handover to a remaining organization owner", async () => {
            const res = await request(app).delete("/orgs/org-1/members/member-1").set(...AUTH);
            expect(res.status).toBe(204);
            expect(tables.org_members.map((m) => m.user_id)).toEqual(["owner-1"]);
            expect(tables.projects.find((p) => p.id === "proj-public")).toBeDefined();
        });

        it("400s a successor who is not another member", async () => {
            const res = await request(app)
                .delete("/orgs/org-1/members/member-1?assign_to=member-1")
                .set(...AUTH);
            expect(res.status).toBe(400);
            expect(tables.org_members).toHaveLength(2);
        });

        it("hands the work to the named successor and removes the member (204)", async () => {
            const res = await request(app)
                .delete("/orgs/org-1/members/member-1?assign_to=owner-1")
                .set(...AUTH);
            expect(res.status).toBe(204);
            expect(tables.org_members.map((m) => m.user_id)).toEqual([
                "owner-1",
            ]);
            // Org owners already own public items; their grant is implicit.
            expect(tables.project_org_access_overrides).toEqual([]);
        });

        it("lets a member who is leaving name their own successor", async () => {
            as("member-1", "member@firm.example");
            const res = await request(app)
                .delete("/orgs/org-1/members/member-1?assign_to=owner-1")
                .set(...AUTH);
            expect(res.status).toBe(204);
        });
    });

    it("has no endpoint that adds a member directly", async () => {
        // Membership only ever arrives through an accepted invitation.
        const res = await request(app)
            .post("/orgs/org-1/members")
            .set(...AUTH)
            .send({ email: "someone@example.com", role: "member" });
        expect(res.status).toBe(404);
    });
});

describe("unsupported organization endpoints", () => {
    // LiTT C5 and the matrix row "Account and organization deletion"
    // (docs/UPSTREAM_SYNC_PLAN.md §3, docs/UPSTREAM_COMPATIBILITY_LEDGER.md
    // §16.2.4): until the retention decision (TD-008) these answer 405 before
    // their first mutation. The organization-wide resource list also stays
    // closed until it filters by matter membership. Changing this block needs
    // an explicit Reviewer verdict, not a slice adjustment.
    const UNSUPPORTED = [
        ["delete", "/orgs/org-1"],
        ["get", "/orgs/org-1/resources"],
        ["delete", "/orgs/org-1/data/chats"],
        ["delete", "/orgs/org-1/data/tabular-reviews"],
        ["delete", "/orgs/org-1/data/projects"],
        ["delete", "/orgs/org-1/data/memories"],
        ["delete", "/orgs/org-1/data/playbooks"],
        ["delete", "/orgs/org-1/data/everything"],
    ] as const;

    it.each(UNSUPPORTED)(
        "%s %s answers 405 to an owner and touches no row",
        async (method, path) => {
            const before = JSON.stringify(tables);
            const res = await request(app)[method](path).set(...AUTH);
            expect(res.status).toBe(405);
            expect(res.body).toEqual({ detail: "Not supported" });
            expect(JSON.stringify(tables)).toBe(before);
        },
    );

    it.each(UNSUPPORTED)(
        "%s %s answers 405 to a plain member too",
        async (method, path) => {
            as("member-1", "member@firm.example");
            const before = JSON.stringify(tables);
            const res = await request(app)[method](path).set(...AUTH);
            expect(res.status).toBe(405);
            expect(JSON.stringify(tables)).toBe(before);
        },
    );
});

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

async function invite(email: string, role = "member") {
    return request(app)
        .post("/orgs/org-1/invitations")
        .set(...AUTH)
        .send({ email, role });
}

describe("organization invitations", () => {
    it("an owner invites an email, and no membership appears", async () => {
        const res = await invite("New@Hire.example", "admin");
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            email: "new@hire.example",
            role: "admin",
            status: "pending",
        });
        expect(tables.org_members.filter((m) => m.org_id === "org-1")).toHaveLength(2);
    });

    it("403s a plain member trying to invite", async () => {
        as("member-1", "member@firm.example");
        const res = await invite("new@hire.example");
        expect(res.status).toBe(403);
    });

    it("409s a duplicate live invitation", async () => {
        await invite("new@hire.example");
        const res = await invite("new@hire.example");
        expect(res.status).toBe(409);
    });

    it("400s a malformed address", async () => {
        const res = await invite("not-an-email");
        expect(res.status).toBe(400);
    });

    // The web app explains each refused address in its own words, so the
    // refusal carries a stable `code` beside the English `detail`.
    it("names the refusal of a malformed address and of a person already in the organization", async () => {
        const malformed = await invite("not-an-email");
        expect(malformed.body).toMatchObject({ code: "invitation_email_invalid" });

        const member = await invite("member@firm.example");
        expect(member.status).toBe(409);
        expect(member.body).toEqual({
            code: "invitation_already_member",
            detail: "That person is already a member of this organization",
        });
        expect(tables.org_invitations ?? []).toHaveLength(0);
    });

    // 'owner' is a tier this product removed. Answering a request for it with
    // a quiet 'member' invitation and a 201 would tell the caller their
    // choice was honoured when it was replaced, so the retired names get the
    // same 400 that updateMember and project sharing already give.
    it("400s a retired role name rather than quietly downgrading it", async () => {
        for (const role of ["owner", "manager", "editor"]) {
            const res = await request(app)
                .post("/orgs/org-1/invitations")
                .set(...AUTH)
                .send({ email: "new@hire.example", role });
            expect(res.status).toBe(400);
        }
        expect(tables.org_invitations ?? []).toHaveLength(0);
    });

    it("still defaults an omitted role to member", async () => {
        const res = await request(app)
            .post("/orgs/org-1/invitations")
            .set(...AUTH)
            .send({ email: "new@hire.example" });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ role: "member" });
    });

    it("shows an admin the invitation roster, and hides it from members", async () => {
        await invite("new@hire.example");
        const admin = await request(app)
            .get("/orgs/org-1/invitations")
            .set(...AUTH);
        expect(admin.status).toBe(200);
        expect(admin.body).toEqual([
            expect.objectContaining({
                email: "new@hire.example",
                status: "pending",
                invited_by_email: "owner@firm.example",
            }),
        ]);

        as("member-1", "member@firm.example");
        const member = await request(app)
            .get("/orgs/org-1/invitations")
            .set(...AUTH);
        expect(member.status).toBe(403);
    });

    it("surfaces the invitation to its recipient and joins them on accept", async () => {
        const created = await invite("new@hire.example", "admin");
        const invitationId = created.body.id as string;

        as("new-hire", "New@Hire.example");
        const mine = await request(app).get("/user/invitations").set(...AUTH);
        expect(mine.status).toBe(200);
        expect(mine.body).toEqual([
            expect.objectContaining({
                id: invitationId,
                org_id: "org-1",
                org_name: "Acme LLP",
                role: "admin",
            }),
        ]);

        const accepted = await request(app)
            .post(`/user/invitations/${invitationId}/accept`)
            .set(...AUTH);
        expect(accepted.status).toBe(200);
        expect(accepted.body).toEqual({ org_id: "org-1", role: "admin" });
        expect(
            tables.org_members.find((m) => m.user_id === "new-hire"),
        ).toMatchObject({ role: "admin" });
    });

    it("204s a decline and creates no membership", async () => {
        const created = await invite("new@hire.example");
        as("new-hire", "new@hire.example");
        const res = await request(app)
            .post(`/user/invitations/${created.body.id}/decline`)
            .set(...AUTH);
        expect(res.status).toBe(204);
        expect(tables.org_members.filter((m) => m.org_id === "org-1")).toHaveLength(2);
        expect(tables.org_invitations[0].status).toBe("declined");
    });

    it("404s somebody else's invitation rather than confirming it exists", async () => {
        const created = await invite("new@hire.example");
        as("intruder", "intruder@elsewhere.example");
        const res = await request(app)
            .post(`/user/invitations/${created.body.id}/accept`)
            .set(...AUTH);
        expect(res.status).toBe(404);
        expect(tables.org_members.filter((m) => m.org_id === "org-1")).toHaveLength(2);
    });

    it("410s an expired invitation, which is not the same as a missing one", async () => {
        const created = await invite("new@hire.example");
        tables.org_invitations[0].expires_at = new Date(
            Date.now() - 1000,
        ).toISOString();

        as("new-hire", "new@hire.example");
        const res = await request(app)
            .post(`/user/invitations/${created.body.id}/accept`)
            .set(...AUTH);
        expect(res.status).toBe(410);
        expect(res.body.detail).toBe("That invitation has expired.");
        // ...and it is not offered in the recipient's list either.
        const mine = await request(app).get("/user/invitations").set(...AUTH);
        expect(mine.body).toEqual([]);
    });

    it("an admin cancels an invitation, and acceptance then 404s", async () => {
        const created = await invite("new@hire.example");
        const cancelled = await request(app)
            .delete(`/orgs/org-1/invitations/${created.body.id}`)
            .set(...AUTH);
        expect(cancelled.status).toBe(204);

        // 404, not 409: "already answered" would tell the recipient
        // something untrue — an admin withdrew the invitation; they never
        // answered it. The client's 404 copy is written for exactly this:
        // "That invitation is no longer available. It may have been
        // cancelled."
        as("new-hire", "new@hire.example");
        const res = await request(app)
            .post(`/user/invitations/${created.body.id}/accept`)
            .set(...AUTH);
        expect(res.status).toBe(404);
    });

    it("cancelling removes the account the invitation created, unless it was used", async () => {
        const created = await invite("new@hire.example");
        expect(idp.identities.has("new@hire.example")).toBe(true);
        const cancelled = await request(app)
            .delete(`/orgs/org-1/invitations/${created.body.id}`)
            .set(...AUTH);
        expect(cancelled.status).toBe(204);
        expect(idp.identities.has("new@hire.example")).toBe(false);

        const second = await invite("kept@hire.example");
        idp.openLink("kept@hire.example");
        const kept = await request(app)
            .delete(`/orgs/org-1/invitations/${second.body.id}`)
            .set(...AUTH);
        expect(kept.status).toBe(204);
        expect(idp.identities.has("kept@hire.example")).toBe(true);
    });

    describe("the account of a firm invitation whose link was opened", () => {
        const GUEST = "new@hire.example";
        const PASSWORD = "a-long-enough-password";
        const guest = () => idp.identities.get(GUEST)!;
        const banned = () => !!guest().bannedUntil && Date.parse(guest().bannedUntil!) > Date.now();
        const ours = () => guest().appMetadata?.litt_blocked === "invitation_withdrawn";
        const withdraw = (id: unknown) =>
            request(app).delete(`/orgs/org-1/invitations/${id}`).set(...AUTH);
        const opened = async () => {
            const created = await invite(GUEST);
            idp.openLink(GUEST);
            idp.choosePassword(GUEST, PASSWORD);
            tables.user_profiles.push({ user_id: guest().id, email: GUEST });
            return created.body.id as string;
        };
        const blocked = () => tables.audit_events?.filter((e) => e.action === "account.blocked") ?? [];
        const failOnly = (ban: boolean) =>
            updateIdentity.mockImplementation(async (id: string, attrs: { ban_duration?: string }) =>
                attrs.ban_duration !== undefined && (attrs.ban_duration === "none") === ban
                    ? { data: null, error: { message: "boom" } }
                    : idp.updateUserById(id, attrs));

        it("is blocked and marked, keeps its data, and the invitation is cancelled", async () => {
            const id = await opened();
            expect((await withdraw(id)).status).toBe(204);
            expect(idp.identities.has(GUEST)).toBe(true);
            expect(banned()).toBe(true);
            expect(ours()).toBe(true);
            expect(idp.canSignIn(GUEST, PASSWORD)).toBe(false);
            expect(tables.user_profiles.some((p) => p.user_id === guest().id)).toBe(true);
            expect(tables.org_invitations[0].status).toBe("cancelled");
            expect(blocked()).toHaveLength(1);
            expect(blocked()[0].user_id).toBe("owner-1");
            expect(JSON.stringify(blocked()[0])).not.toContain(GUEST);
        });

        it.each([
            ["has accepted the terms", () => tables.user_profiles.find((p) => p.email === GUEST)!.terms_accepted_at = "2000-01-01T00:00:00.000Z"],
            ["has finished onboarding", () => tables.user_profiles.find((p) => p.email === GUEST)!.onboarding_version = 1],
            ["belongs to a firm", () => tables.org_members.push({ id: "m-x", org_id: "org-1", user_id: guest().id, role: "member" })],
            ["is a platform administrator", () => vi.stubEnv("PLATFORM_ADMIN_EMAILS", GUEST)],
            ["holds another live invitation", () =>
                tables.platform_invitations = [{ id: "pi-1", email: GUEST, status: "pending", expires_at: "2999-01-01T00:00:00.000Z" }]],
        ])("is left as it is when it %s", async (_name, arrange) => {
            const id = await opened();
            arrange();
            expect((await withdraw(id)).status).toBe(204);
            expect(banned()).toBe(false);
            expect(ours()).toBe(false);
            expect(idp.canSignIn(GUEST, PASSWORD)).toBe(true);
            expect(blocked()).toHaveLength(0);
        });

        it("is left as it is when the person registered it and no invitation made it", async () => {
            const id = await opened();
            guest().invitedAt = null;
            expect((await withdraw(id)).status).toBe(204);
            expect(banned()).toBe(false);
            expect(idp.canSignIn(GUEST, PASSWORD)).toBe(true);
        });

        it("fails, leaving the invitation pending, when the block cannot be written", async () => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            const id = await opened();
            failOnly(false);
            const res = await withdraw(id);
            expect(res.status).toBeGreaterThanOrEqual(500);
            expect(JSON.stringify(res.body)).not.toContain("boom");
            expect(tables.org_invitations[0].status).toBe("pending");
            expect(banned()).toBe(false);
        });

        it("is blocked and marked when two firms withdraw their invitations at about the same time", async () => {
            const first = await opened();
            tables.organizations.push({ id: "org-2", name: "Other LLP", created_by: "owner-1" });
            tables.org_members.push({ id: "m-o2", org_id: "org-2", user_id: "owner-1", role: "owner" });
            tables.org_invitations.push({ id: "inv-2", org_id: "org-2", email: GUEST, role: "member", status: "pending", expires_at: "2999-01-01T00:00:00.000Z" });
            // Each withdrawal makes its first decision before either removes its invitation.
            let arrived = 0;
            let release: () => void = () => {};
            const both = new Promise<void>((resolve) => (release = resolve));
            gateCancellations = () => {
                if (++arrived === 2) release();
                return both;
            };
            const [one, two] = await Promise.all([
                withdraw(first),
                request(app).delete("/orgs/org-2/invitations/inv-2").set(...AUTH),
            ]);
            expect([one.status, two.status]).toEqual([204, 204]);
            expect(tables.org_invitations.every((r) => r.status === "cancelled")).toBe(true);
            expect(banned()).toBe(true);
            expect(ours()).toBe(true);
            expect(blocked().length).toBeGreaterThanOrEqual(1);
        });

        it("is let back in by a new invitation, or a resend, when the mark is ours", async () => {
            const id = await opened();
            await withdraw(id);
            expect(banned()).toBe(true);
            const again = await invite(GUEST);
            expect(again.status).toBe(201);
            expect(banned()).toBe(false);
            expect(ours()).toBe(false);
            expect(idp.canSignIn(GUEST, PASSWORD)).toBe(true);

            await withdraw(again.body.id);
            expect(banned()).toBe(true);
            // A blocked account is also let back in when a still-pending invitation is sent again.
            tables.org_invitations.push({ id: "inv-x", org_id: "org-1", email: GUEST, role: "member", status: "pending", expires_at: "2999-01-01T00:00:00.000Z" });
            const resent = await request(app).post("/orgs/org-1/invitations/inv-x/resend").set(...AUTH);
            expect(resent.status).toBe(200);
            expect(banned()).toBe(false);
        });

        it("stays banned by an invitation when the ban is not ours", async () => {
            const id = await opened();
            guest().bannedUntil = "2999-01-01T00:00:00.000Z";
            expect((await withdraw(id)).status).toBe(204);
            expect(ours()).toBe(false);
            expect((await invite(GUEST)).status).toBe(201);
            expect(guest().bannedUntil).toBe("2999-01-01T00:00:00.000Z");
        });

        it("stays blocked, with its invitation kept, when the ban cannot be lifted; a resend then lifts it", async () => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            const id = await opened();
            await withdraw(id);
            failOnly(true);
            const created = await invite(GUEST);
            expect(created.status).toBeGreaterThanOrEqual(500);
            expect(banned()).toBe(true);
            const pending = tables.org_invitations.filter((r) => r.status === "pending");
            expect(pending).toHaveLength(1);
            const resent = await request(app).post(`/orgs/org-1/invitations/${pending[0].id}/resend`).set(...AUTH);
            expect(resent.status).toBeGreaterThanOrEqual(500);
            expect(banned()).toBe(true);
            updateIdentity.mockImplementation(idp.updateUserById);
            const again = await request(app).post(`/orgs/org-1/invitations/${pending[0].id}/resend`).set(...AUTH);
            expect(again.status).toBe(200);
            expect(banned()).toBe(false);
        });

        it("stays blocked when the invitation cannot be written", async () => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            const id = await opened();
            await withdraw(id);
            writeErrors.org_invitations = { message: "boom" };
            expect((await invite(GUEST)).status).toBeGreaterThanOrEqual(500);
            expect(banned()).toBe(true);
            expect(ours()).toBe(true);
        });
    });

    it("resend pushes the expiry back out", async () => {
        const created = await invite("new@hire.example");
        tables.org_invitations[0].expires_at = new Date(
            Date.now() - 1000,
        ).toISOString();
        const res = await request(app)
            .post(`/orgs/org-1/invitations/${created.body.id}/resend`)
            .set(...AUTH);
        expect(res.status).toBe(200);
        expect(new Date(res.body.expires_at).getTime()).toBeGreaterThan(
            Date.now(),
        );
    });

    it("resend mails the invitation link again and says whether it went out", async () => {
        const created = await invite("new@hire.example");
        expect(idp.mails).toHaveLength(1);
        const res = await request(app)
            .post(`/orgs/org-1/invitations/${created.body.id}/resend`)
            .set(...AUTH);
        expect(res.status).toBe(200);
        // A signed-in firm administrator is not held to the anonymous cool-down.
        expect(idp.mails).toHaveLength(2);
        expect(res.body.email_sent).toBe(true);

        idp.seed("new@hire.example", { confirmed: true });
        const again = await request(app)
            .post(`/orgs/org-1/invitations/${created.body.id}/resend`)
            .set(...AUTH);
        expect(again.status).toBe(200);
        expect(again.body.email_sent).toBe(false);
    });

    describe("an address whose unconfirmed identity already holds a password", () => {
        const OLD = "password-from-someone-else";
        const resend = async () => {
            const created = await invite("new@hire.example");
            idp.seed("new@hire.example", { password: OLD });
            idp.mails.length = 0;
            return request(app).post(`/orgs/org-1/invitations/${created.body.id}/resend`).set(...AUTH);
        };

        it("is replaced before the mail when the firm invites", async () => {
            idp.seed("new@hire.example", { password: OLD });
            const res = await invite("new@hire.example");
            expect(res.body.email_sent).toBe(true);
            expect(updateIdentity).toHaveBeenCalledTimes(1);
            expect(updateIdentity.mock.invocationCallOrder[0]).toBeLessThan(inviteMail.mock.invocationCallOrder[0]);
            expect(idp.openLink("new@hire.example")).toBe(true);
            expect(idp.canSignIn("new@hire.example", OLD)).toBe(false);
        });

        it("is replaced before the mail when the firm resends", async () => {
            const res = await resend();
            expect(res.body.email_sent).toBe(true);
            expect(idp.openLink("new@hire.example")).toBe(true);
            expect(idp.canSignIn("new@hire.example", OLD)).toBe(false);
        });

        it("is untouched when the identity is confirmed", async () => {
            idp.seed("new@hire.example", { password: OLD, confirmed: true });
            expect((await invite("new@hire.example")).body.email_sent).toBe(false);
            expect(updateIdentity).not.toHaveBeenCalled();
            expect(idp.canSignIn("new@hire.example", OLD)).toBe(true);
        });

        it("sends no mail when it cannot be replaced", async () => {
            vi.spyOn(console, "warn").mockImplementation(() => {});
            updateIdentity.mockResolvedValue({ data: null, error: { message: "boom" } });
            const res = await resend();
            expect(res.body.email_sent).toBe(false);
            expect(idp.mails).toHaveLength(0);
        });
    });

    it("claim-after-signup: an invitation predating the account still lands", async () => {
        await invite("future@hire.example", "member");
        // A brand-new account whose profile did not exist at invite time.
        as("brand-new", "future@hire.example");
        const mine = await request(app).get("/user/invitations").set(...AUTH);
        expect(mine.body).toHaveLength(1);
        const res = await request(app)
            .post(`/user/invitations/${mine.body[0].id}/accept`)
            .set(...AUTH);
        expect(res.status).toBe(200);
        expect(
            tables.org_members.find((m) => m.user_id === "brand-new"),
        ).toMatchObject({ org_id: "org-1", role: "member" });
    });
});

// ---------------------------------------------------------------------------
// Project organization access overrides
// ---------------------------------------------------------------------------

describe("project organization overrides over HTTP", () => {
    it("an owner assigns an organization member a chosen resource role", async () => {
        const res = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "member@firm.example", role: "viewer" });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            user_id: "member-1",
            email: "member@firm.example",
            role: "viewer",
        });
        expect(tables.project_org_access_overrides).toEqual([
            expect.objectContaining({
                project_id: "proj-1",
                user_id: "member-1",
                role: "viewer",
            }),
        ]);
        expect(tables.org_members).toHaveLength(2);
    });

    it("400s an invalid role and self-sharing", async () => {
        const badRole = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "x@y.example", role: "manager" });
        expect(badRole.status).toBe(400);

        const self = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "Owner@Firm.example", role: "editor" });
        expect(self.status).toBe(400);
    });

    const addColleague = (role: "owner" | "admin") => {
        tables.org_members.push({
            id: "m-3",
            org_id: "org-1",
            user_id: "admin-2",
            role,
            created_at: "t3",
        });
        tables.user_profiles.push({
            user_id: "admin-2",
            email: "partner@firm.example",
            display_name: "Pat",
        });
    };

    it("does not allow an organization owner to be overridden on a public project", async () => {
        // An organization owner owns every public project, so there is
        // nothing to give them there and nothing that can be taken away.
        addColleague("owner");

        const res = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "partner@firm.example", role: "deny" });

        expect(res.status).toBe(400);
        expect(res.body.detail).toBe(
            "Organization owners always own a public item",
        );
        expect(tables.project_org_access_overrides).toEqual([]);
    });

    it("shares a private project with an organization owner like any other member", async () => {
        // A private project is not an organization owner's by office, so
        // its creator gives them a role the way they would anyone.
        addColleague("owner");
        tables.projects[0].visibility = "private";

        const res = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "partner@firm.example", role: "viewer" });

        expect(res.status).toBe(201);
        expect(tables.project_org_access_overrides).toEqual([
            expect.objectContaining({
                project_id: "proj-1",
                user_id: "admin-2",
                role: "viewer",
            }),
        ]);
    });

    it("walls an organization admin off a project like any other member", async () => {
        // Administering the organization gives no standing on its content.
        addColleague("admin");

        const res = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "partner@firm.example", role: "deny" });

        expect(res.status).toBe(201);
        expect(tables.project_org_access_overrides).toEqual([
            expect.objectContaining({
                project_id: "proj-1",
                user_id: "admin-2",
                role: "deny",
            }),
        ]);
    });

    it("403s a member trying to change who has access", async () => {
        as("member-1", "member@firm.example");
        const res = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "counsel@outside.example", role: "viewer" });
        expect(res.status).toBe(403);
        expect(res.body.detail).toBe(
            "Only a project owner can change who has access.",
        );
    });

    it("lists explicit organization overrides for an owner", async () => {
        await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "member@firm.example", role: "viewer" });

        const res = await request(app)
            .get("/projects/proj-1/access")
            .set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            scope: "organization",
            org_id: "org-1",
            access_role: "owner",
        });
        expect(res.body.grants).toEqual([
            expect.objectContaining({
                email: "member@firm.example",
                role: "viewer",
            }),
        ]);
    });

    it("keeps the grant roster away from non-admins", async () => {
        // The grant list is the management surface: each row names a
        // recipient, a role and a grantor. Serving it at mere reachability
        // let a single read-only grant — the outside-counsel tier —
        // enumerate the whole team on a matter.
        as("member-1", "member@firm.example");
        const res = await request(app)
            .get("/projects/proj-1/access")
            .set(...AUTH);
        expect(res.status).toBe(403);
        expect(res.body.detail).toBe(
            "Only a project owner can change who has access.",
        );
        expect(res.body.grants).toBeUndefined();
    });

    it("shows organization members and their effective roles", async () => {
        await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "member@firm.example", role: "viewer" });

        as("member-1", "member@firm.example");
        const memberView = await request(app)
            .get("/projects/proj-1/people")
            .set(...AUTH);
        expect(memberView.status).toBe(200);
        expect(memberView.body.members).toEqual([
            expect.objectContaining({
                email: "member@firm.example",
                role: "viewer",
            }),
        ]);
    });

    it("removes an override, restoring the member's organization default", async () => {
        await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "member@firm.example", role: "viewer" });

        const gone = await request(app)
            .delete("/projects/proj-1/access/member%40firm.example")
            .set(...AUTH);
        expect(gone.status).toBe(204);
        expect(tables.project_org_access_overrides).toHaveLength(0);

        const missing = await request(app)
            .delete("/projects/proj-1/access/ghost%40outside.example")
            .set(...AUTH);
        expect(missing.status).toBe(404);
    });

    it("does not let a direct grant cross into an organization project", async () => {
        const grant = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "counsel@outside.example", role: "owner" });
        expect(grant.status).toBe(400);
        expect(tables.project_access_grants).toHaveLength(0);

        as("outsider", "counsel@outside.example");
        const res = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(res.status).toBe(404);
    });
});

// ---------------------------------------------------------------------------
// The contact fields the permission popups need
// ---------------------------------------------------------------------------

describe("GET /projects/:projectId admin contacts", () => {
    it("names the creator and the org's admins so a refusal can say who to ask", async () => {
        as("member-1", "member@firm.example");
        const res = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(res.status).toBe(200);
        // owner_email was declared on this shape for a long time and always
        // came back null, so the UI's "ask …" line could never render.
        expect(res.body.owner_email).toBe("owner@firm.example");
        expect(res.body.owner_display_name).toBe("Ada");
        expect(res.body.admin_contacts).toEqual([
            expect.objectContaining({
                email: "owner@firm.example",
                source: "creator",
            }),
        ]);
        expect(res.body.access_role).toBe("editor");
    });
});

// ---------------------------------------------------------------------------
// Private by default, and the setting that opens a project to everyone
// ---------------------------------------------------------------------------
//
// proj-1 is seeded public. owner-1 created it and owns the organization;
// member-1 is a plain member with no override.

describe("a private matter over HTTP (LiTT C2)", () => {
    // proj-1 is open to the whole organization; binding it to a private
    // matter whose team is only member-1 hides it from everyone else,
    // the organization owner who created it included.
    beforeEach(() => {
        tables.workspaces = [{ id: "ws-1", organization_id: "org-1" }];
        tables.matters = [
            { id: "matter-1", workspace_id: "ws-1", project_id: "proj-1", visibility: "private" },
        ];
        tables.matter_memberships = [
            { matter_id: "matter-1", user_id: "member-1", role: "editor", status: "active" },
        ];
    });

    it("answers 404 to the organization owner, as if it did not exist", async () => {
        for (const path of ["/projects/proj-1", "/projects/proj-1/people"]) {
            const res = await request(app).get(path).set(...AUTH);
            expect(res.status).toBe(404);
            expect(JSON.stringify(res.body)).not.toContain("Matter Alpha");
        }
    });

    it("keeps working for the matter team", async () => {
        as("member-1", "member@firm.example");
        const res = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body.id).toBe("proj-1");
    });

    it("never presents the matter's project as open to the organization", async () => {
        // proj-1's own column still says "organization"; the matter wins.
        tables.project_org_access_overrides.push({
            project_id: "proj-1", org_id: "org-1", user_id: "member-1", role: "editor",
        });
        as("member-1", "member@firm.example");
        const detail = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(detail.status).toBe(200);
        expect(detail.body.private_matter).toBe(true);
        expect(detail.body.visibility).toBe("private");

        const people = await request(app).get("/projects/proj-1/people").set(...AUTH);
        expect(people.status).toBe(200);
        const roles = Object.fromEntries(
            people.body.members.map((m: { email: string; role: string }) => [m.email, m.role]),
        );
        // Only what the team was given; nobody holds it by membership.
        expect(roles).toEqual({ "member@firm.example": "editor" });
    });

    it("tells an ordinary project's reader it is not a private matter", async () => {
        tables.matters = [];
        const detail = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(detail.status).toBe(200);
        expect(detail.body.private_matter).toBe(false);
        expect(detail.body.visibility).toBe("organization");
    });

    it("refuses to open the matter's project to the whole organization", async () => {
        tables.projects[0].visibility = "private";
        tables.project_org_access_overrides.push({
            project_id: "proj-1", org_id: "org-1", user_id: "member-1", role: "owner",
        });
        as("member-1", "member@firm.example");
        const before = JSON.stringify(tables.projects);
        const res = await request(app)
            .patch("/projects/proj-1")
            .set(...AUTH)
            .send({ visibility: "organization" });
        expect(res.status).toBe(400);
        expect(res.body.detail).toMatch(/private matter/);
        expect(JSON.stringify(tables.projects)).toBe(before);
    });

    it("leaves it out of the owner's document picker", async () => {
        const res = await request(app)
            .get("/projects?view=directory-search&search=Matter")
            .set(...AUTH);
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).not.toContain("proj-1");
    });
});

describe("project visibility over HTTP", () => {
    const setVisibility = (visibility: unknown) =>
        request(app)
            .patch("/projects/proj-1")
            .set(...AUTH)
            .send({ visibility });
    const peopleEmails = async () => {
        const res = await request(app)
            .get("/projects/proj-1/people")
            .set(...AUTH);
        expect(res.status).toBe(200);
        return [
            res.body.owner?.email,
            ...res.body.members.map((member: { email: string }) => member.email),
        ];
    };

    it("lets every member open a public project, and lists them on its roster", async () => {
        expect(await peopleEmails()).toEqual([
            "owner@firm.example",
            "member@firm.example",
        ]);
        as("member-1", "member@firm.example");
        const res = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body.access_role).toBe("editor");
    });

    it("closes the project to members it was not shared with when made private", async () => {
        const res = await setVisibility("private");
        expect(res.status).toBe(200);
        expect(res.body.visibility).toBe("private");
        expect(tables.projects[0].visibility).toBe("private");

        // The roster stops claiming the member can read it...
        expect(await peopleEmails()).toEqual(["owner@firm.example"]);
        // ...because they cannot: missing, not forbidden, so its existence
        // is not confirmed either.
        as("member-1", "member@firm.example");
        const detail = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(detail.status).toBe(404);
        const people = await request(app)
            .get("/projects/proj-1/people")
            .set(...AUTH);
        expect(people.status).toBe(404);
    });

    it("admits a member to a private project at the role it was shared with them", async () => {
        await setVisibility("private");
        const grant = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "member@firm.example", role: "viewer" });
        expect(grant.status).toBe(201);
        expect(await peopleEmails()).toEqual([
            "owner@firm.example",
            "member@firm.example",
        ]);

        as("member-1", "member@firm.example");
        const res = await request(app).get("/projects/proj-1").set(...AUTH);
        expect(res.status).toBe(200);
        expect(res.body.access_role).toBe("viewer");
    });

    it("cannot be shared with somebody outside the organization", async () => {
        tables.user_profiles.push({
            user_id: "outsider-1",
            email: "counsel@elsewhere.example",
            display_name: "Out",
        });
        const res = await request(app)
            .post("/projects/proj-1/access")
            .set(...AUTH)
            .send({ email: "counsel@elsewhere.example", role: "viewer" });
        expect(res.status).toBe(400);
        expect(res.body.detail).toBe(
            "Only current organization members can be assigned a role",
        );
        expect(tables.project_org_access_overrides).toEqual([]);
    });

    it("leaves who can open a project to its owners", async () => {
        as("member-1", "member@firm.example");
        const res = await setVisibility("private");
        expect(res.status).toBe(403);
        expect(tables.projects[0].visibility).toBe("organization");
    });

    it("400s a visibility that is not one of the two", async () => {
        const res = await setVisibility("everyone");
        expect(res.status).toBe(400);
        expect(tables.projects[0].visibility).toBe("organization");
    });

    it("refuses to open a personal project to an organization", async () => {
        tables.projects[0].org_id = null;
        tables.projects[0].visibility = "private";
        const res = await setVisibility("organization");
        expect(res.status).toBe(400);
        expect(tables.projects[0].visibility).toBe("private");
    });

    describe("a second organization owner, who did not create the project and was never shared it", () => {
        beforeEach(() => {
            tables.org_members.push({
                id: "m-3",
                org_id: "org-1",
                user_id: "owner-2",
                role: "owner",
                created_at: "t3",
            });
            tables.user_profiles.push({
                user_id: "owner-2",
                email: "partner@firm.example",
                display_name: "Pat",
            });
        });
        const openAsSecondOwner = async () => {
            as("owner-2", "partner@firm.example");
            const res = await request(app).get("/projects/proj-1").set(...AUTH);
            as("owner-1", "owner@firm.example");
            return res;
        };

        it("is an Owner of it while it is public", async () => {
            const res = await openAsSecondOwner();
            expect(res.status).toBe(200);
            expect(res.body.access_role).toBe("owner");
        });

        it("cannot open it once it is private", async () => {
            // Private is private: owning the organization is not a key to a
            // colleague's matter.
            await setVisibility("private");
            expect((await openAsSecondOwner()).status).toBe(404);
        });

        it("takes it over when its creator leaves and no Owner is left", async () => {
            await setVisibility("private");
            tables.org_members = tables.org_members.filter(
                (membership) => membership.user_id !== "owner-1",
            );

            const res = await openAsSecondOwner();
            expect(res.status).toBe(200);
            expect(res.body.access_role).toBe("owner");
        });

        it("does not take it over while another member is still an Owner of it", async () => {
            await setVisibility("private");
            tables.project_org_access_overrides.push({
                project_id: "proj-1",
                org_id: "org-1",
                user_id: "member-1",
                role: "owner",
            });
            tables.org_members = tables.org_members.filter(
                (membership) => membership.user_id !== "owner-1",
            );

            expect((await openAsSecondOwner()).status).toBe(404);
        });
    });
});

// ---------------------------------------------------------------------------
// Internal failures do not narrate the database to the caller
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Organization provider keys
// ---------------------------------------------------------------------------

describe("organization provider keys", () => {
    const SECRET = "sk-org-secret-value";
    // Keys exported in the developer's shell (or CI) sit under every owner;
    // these cases are about the organization's and the member's.
    const ENV_KEYS = ["OPENAI_API_KEY", "MISTRAL_API_KEY"];
    const savedEnv: Record<string, string | undefined> = {};

    afterEach(() => {
        for (const name of ENV_KEYS) {
            if (savedEnv[name] === undefined) delete process.env[name];
            else process.env[name] = savedEnv[name];
        }
    });

    beforeEach(() => {
        process.env.USER_API_KEYS_ENCRYPTION_SECRET = "test-secret";
        for (const name of ENV_KEYS) {
            savedEnv[name] = process.env[name];
            delete process.env[name];
        }
        Object.assign(tables.organizations[0], {
            allow_personal_ai_keys: true,
            allow_personal_web_search_keys: true,
            allow_personal_scan_keys: true,
        });
        tables.org_api_keys = [];
        tables.user_api_keys = [];
        tables.org_router_models = [];
        tables.user_router_models = [];
        tables.org_members.push({
            id: "m-3",
            org_id: "org-1",
            user_id: "admin-1",
            role: "admin",
            created_at: "t3",
        });
    });

    const saveKey = (provider = "openai", body: object = { api_key: SECRET }) =>
        request(app)
            .put(`/orgs/org-1/api-keys/${provider}`)
            .set(...AUTH)
            .send(body);

    it("lets an owner save a key and never sends it back", async () => {
        const res = await saveKey();

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            keys: { openai: true, sources: { openai: "org" } },
            effective: { openai: true, sources: { openai: "org" } },
            allow_personal_keys: { ai: true, web_search: true, scan: true },
            can_manage: true,
        });
        expect(JSON.stringify(res.body)).not.toContain(SECRET);
        expect(tables.org_api_keys).toHaveLength(1);
        expect(tables.org_api_keys[0]).toMatchObject({
            org_id: "org-1",
            provider: "openai",
            updated_by: "owner-1",
        });
        // Encrypted at rest, and absent from the audit trail.
        expect(JSON.stringify(tables.org_api_keys)).not.toContain(SECRET);
        expect(JSON.stringify(tables.audit_events)).not.toContain(SECRET);
        expect(tables.audit_events).toEqual([
            expect.objectContaining({ action: "org.api_key.saved" }),
        ]);
    });

    it("lets an admin manage keys too", async () => {
        as("admin-1", "admin@firm.example");
        expect((await saveKey()).status).toBe(200);
    });

    it("refuses a plain member, on every write", async () => {
        as("member-1", "member@firm.example");

        expect((await saveKey()).status).toBe(403);
        expect(
            (
                await request(app)
                    .patch("/orgs/org-1/api-keys/openai")
                    .set(...AUTH)
                    .send({ enabled: false })
            ).status,
        ).toBe(403);
        expect(
            (
                await request(app)
                    .put("/orgs/org-1/api-keys/policy")
                    .set(...AUTH)
                    .send({ capability: "ai", allowed: false })
            ).status,
        ).toBe(403);
        expect(tables.org_api_keys).toEqual([]);
        expect(tables.organizations[0].allow_personal_ai_keys).toBe(true);
        expect(tables.audit_events).toEqual([]);
    });

    it("shows a member what is set up, without the right to change it", async () => {
        await saveKey();
        as("member-1", "member@firm.example");

        const res = await request(app).get("/orgs/org-1/api-keys").set(...AUTH);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            keys: { openai: true },
            effective: { openai: true, sources: { openai: "org" } },
            can_manage: false,
        });
        expect(JSON.stringify(res.body)).not.toContain(SECRET);
    });

    it("hides the organization from somebody outside it", async () => {
        await saveKey();
        as("stranger-1", "stranger@elsewhere.example");

        expect(
            (await request(app).get("/orgs/org-1/api-keys").set(...AUTH)).status,
        ).toBe(404);
        expect((await saveKey("claude")).status).toBe(404);
        expect(tables.org_api_keys).toHaveLength(1);
    });

    it("removes the key when saved empty", async () => {
        await saveKey();

        const res = await saveKey("openai", { api_key: null });

        expect(res.status).toBe(200);
        expect(res.body.keys.openai).toBe(false);
        expect(tables.org_api_keys).toEqual([]);
        expect(tables.audit_events.map((event) => event.action)).toEqual([
            "org.api_key.saved",
            "org.api_key.removed",
        ]);
    });

    it("turns a provider off and on without losing the key", async () => {
        await saveKey();

        const off = await request(app)
            .patch("/orgs/org-1/api-keys/openai")
            .set(...AUTH)
            .send({ enabled: false });
        expect(off.status).toBe(200);
        expect(off.body).toMatchObject({
            keys: { openai: false, enabled: { openai: false } },
            effective: { openai: false },
        });
        expect(tables.org_api_keys).toHaveLength(1);

        const on = await request(app)
            .patch("/orgs/org-1/api-keys/openai")
            .set(...AUTH)
            .send({ enabled: true });
        expect(on.body).toMatchObject({ keys: { openai: true } });
        expect(tables.audit_events.map((event) => event.action)).toEqual([
            "org.api_key.saved",
            "org.api_key.disabled",
            "org.api_key.enabled",
        ]);
    });

    it("cannot switch a provider the organization has no key for", async () => {
        const res = await request(app)
            .patch("/orgs/org-1/api-keys/openai")
            .set(...AUTH)
            .send({ enabled: false });
        expect(res.status).toBe(409);
    });

    it("rejects an unknown provider and a malformed body", async () => {
        expect((await saveKey("not-a-provider")).status).toBe(400);
        expect(
            (
                await request(app)
                    .patch("/orgs/org-1/api-keys/openai")
                    .set(...AUTH)
                    .send({ enabled: "no" })
            ).status,
        ).toBe(400);
        expect(
            (
                await request(app)
                    .put("/orgs/org-1/api-keys/policy")
                    .set(...AUTH)
                    .send({ capability: "ai", allowed: "no" })
            ).status,
        ).toBe(400);
        for (const capability of [undefined, "everything", "brave"])
            expect(
                (
                    await request(app)
                        .put("/orgs/org-1/api-keys/policy")
                        .set(...AUTH)
                        .send({ capability, allowed: false })
                ).status,
            ).toBe(400);
        expect(tables.audit_events).toEqual([]);
    });

    it("reads \"policy\" as the setting, not as a provider", async () => {
        const res = await request(app)
            .put("/orgs/org-1/api-keys/policy")
            .set(...AUTH)
            .send({ capability: "ai", allowed: false });

        expect(res.status).toBe(200);
        expect(res.body.allow_personal_keys).toEqual({
            ai: false,
            web_search: true,
            scan: true,
        });
        expect(tables.organizations[0].allow_personal_ai_keys).toBe(false);
        expect(tables.audit_events).toEqual([
            expect.objectContaining({
                action: "org.personal_api_keys.policy_changed",
                detail: expect.objectContaining({
                    capability: "ai",
                    allowed: false,
                }),
            }),
        ]);
    });

    it("changes one capability at a time and audits each with its capability", async () => {
        const put = (capability: string, allowed: boolean) =>
            request(app)
                .put("/orgs/org-1/api-keys/policy")
                .set(...AUTH)
                .send({ capability, allowed });

        expect((await put("web_search", false)).body.allow_personal_keys).toEqual({
            ai: true,
            web_search: false,
            scan: true,
        });
        expect((await put("scan", false)).body.allow_personal_keys).toEqual({
            ai: true,
            web_search: false,
            scan: false,
        });
        expect((await put("web_search", true)).body.allow_personal_keys).toEqual({
            ai: true,
            web_search: true,
            scan: false,
        });
        expect(
            tables.audit_events.map((event) => [
                event.action,
                (event.detail as Record<string, unknown>).capability,
                (event.detail as Record<string, unknown>).allowed,
            ]),
        ).toEqual([
            ["org.personal_api_keys.policy_changed", "web_search", false],
            ["org.personal_api_keys.policy_changed", "scan", false],
            ["org.personal_api_keys.policy_changed", "web_search", true],
        ]);
    });

    it("blocking one capability leaves a member's other personal keys in play", async () => {
        for (const provider of ["mistral", "brave", "landingai"])
            tables.user_api_keys.push({
                user_id: "member-1",
                provider,
                enabled: true,
                settings: {},
            });
        const effective = async () => {
            as("member-1", "member@firm.example");
            const res = await request(app)
                .get("/orgs/org-1/api-keys")
                .set(...AUTH);
            as("owner-1", "owner@firm.example");
            return res.body.effective;
        };
        const block = (capability: string) =>
            request(app)
                .put("/orgs/org-1/api-keys/policy")
                .set(...AUTH)
                .send({ capability, allowed: false });

        await block("web_search");
        expect(await effective()).toMatchObject({
            mistral: true,
            brave: false,
            landingai: true,
        });
        await block("scan");
        expect(await effective()).toMatchObject({
            mistral: true,
            brave: false,
            landingai: false,
        });
        await block("ai");
        expect(await effective()).toMatchObject({
            mistral: false,
            brave: false,
            landingai: false,
        });
    });

    it.each(["brave", "tavily", "deepseek"])(
        "accepts the organization's own %s search key and reports it as the firm's",
        async (provider) => {
            const res = await saveKey(provider);

            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({
                keys: { [provider]: true, sources: { [provider]: "org" } },
                effective: { [provider]: true, sources: { [provider]: "org" } },
            });
            expect(tables.org_api_keys[0]).toMatchObject({
                org_id: "org-1",
                provider,
            });
            expect(JSON.stringify(res.body)).not.toContain(SECRET);
        },
    );

    it("takes a member's own key out of play once personal keys are blocked", async () => {
        // The member has saved a key of their own for a provider the
        // organization has none for.
        tables.user_api_keys.push({
            user_id: "member-1",
            provider: "mistral",
            enabled: true,
            settings: {},
        });
        const asMember = async () => {
            as("member-1", "member@firm.example");
            const res = await request(app)
                .get("/orgs/org-1/api-keys")
                .set(...AUTH);
            as("owner-1", "owner@firm.example");
            return res.body.effective;
        };

        expect(await asMember()).toMatchObject({
            mistral: true,
            sources: { mistral: "user" },
        });

        await request(app)
            .put("/orgs/org-1/api-keys/policy")
            .set(...AUTH)
            .send({ capability: "ai", allowed: false });

        expect(await asMember()).toMatchObject({
            mistral: false,
            sources: { mistral: null },
        });
    });

    // -- The models an organization's key may run ---------------------------

    const saveModels = (provider: string, model_ids: unknown) =>
        request(app)
            .put(`/orgs/org-1/api-keys/${provider}/models`)
            .set(...AUTH)
            .send({ model_ids });

    it("lets an admin choose the models the organization's key may run", async () => {
        await saveKey("openrouter");
        as("admin-1", "admin@firm.example");

        const res = await saveModels("openrouter", [
            "anthropic/claude-sonnet-5",
            "openai/gpt-6",
        ]);

        expect(res.status).toBe(200);
        expect(res.body.router_models.openrouter).toEqual([
            "anthropic/claude-sonnet-5",
            "openai/gpt-6",
        ]);
        expect(tables.org_router_models).toHaveLength(2);
        expect(tables.audit_events.at(-1)).toMatchObject({
            action: "org.router_models.updated",
        });
    });

    it("gives every member the organization's list for a provider whose key it holds", async () => {
        await saveKey("openrouter");
        await saveModels("openrouter", ["firm/approved"]);
        // The member saved their own lists long ago.
        tables.user_router_models.push(
            { user_id: "member-1", router: "openrouter", model_id: "mine/own" },
            { user_id: "member-1", router: "vercel", model_id: "mine/vercel" },
        );
        as("member-1", "member@firm.example");

        const res = await request(app).get("/orgs/org-1/api-keys").set(...AUTH);

        expect(res.body.effective_router_models.openrouter).toEqual([
            "firm/approved",
        ]);
        // The organization has no Vercel key, so the member's list stands.
        expect(res.body.effective_router_models.vercel).toEqual(["mine/vercel"]);
    });

    it("replaces the whole list, and clears it when sent empty", async () => {
        await saveModels("bedrock", ["us.anthropic.claude-opus-5-5"]);
        await saveModels("bedrock", ["us.anthropic.claude-sonnet-5-5"]);
        expect(
            tables.org_router_models.map((row) => row.model_id),
        ).toEqual(["us.anthropic.claude-sonnet-5-5"]);

        const res = await saveModels("bedrock", []);
        expect(res.status).toBe(200);
        expect(tables.org_router_models).toEqual([]);
    });

    it("refuses a plain member and an outsider", async () => {
        as("member-1", "member@firm.example");
        expect((await saveModels("openrouter", ["a/b"])).status).toBe(403);
        as("stranger-1", "stranger@elsewhere.example");
        expect((await saveModels("openrouter", ["a/b"])).status).toBe(404);
        expect(tables.org_router_models).toEqual([]);
    });

    it("rejects a bad list as a whole rather than saving part of it", async () => {
        expect((await saveModels("openrouter", "a/b")).status).toBe(400);
        expect(
            (await saveModels("openrouter", ["a/b", "has space/model"])).status,
        ).toBe(400);
        expect((await saveModels("openrouter", ["a/b", "a/b"])).status).toBe(400);
        expect(
            (
                await saveModels(
                    "openrouter",
                    Array.from({ length: 51 }, (_, index) => `vendor/m${index}`),
                )
            ).status,
        ).toBe(400);
        // A provider that keeps no model list.
        expect((await saveModels("claude", ["a/b"])).status).toBe(400);
        expect(tables.org_router_models).toEqual([]);
        expect(tables.audit_events).toEqual([]);
    });

    it("reports a failed save without leaking the database's message", async () => {
        writeErrors.org_router_models = { message: "relation exploded" };

        const res = await saveModels("openrouter", ["a/b"]);

        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain("exploded");
        expect(tables.audit_events).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// Organization logo
// ---------------------------------------------------------------------------

describe("organization logo", () => {
    // The smallest things that are really each format: the signature a file
    // of that type begins with, and a little after it.
    const dataUrl = (type: string, bytes: number[]) =>
        `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
    const PNG = dataUrl(
        "image/png",
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4],
    );
    const JPEG = dataUrl("image/jpeg", [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const WEBP = dataUrl(
        "image/webp",
        [...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP"), 1, 2],
    );

    beforeEach(() => {
        tables.org_logos = [];
        tables.org_members.push({
            id: "m-3",
            org_id: "org-1",
            user_id: "admin-1",
            role: "admin",
            created_at: "t3",
        });
    });

    const putLogo = (data_url: unknown) =>
        request(app).put("/orgs/org-1/logo").set(...AUTH).send({ data_url });
    const getLogo = () => request(app).get("/orgs/org-1/logo").set(...AUTH);

    it("has none until one is set", async () => {
        expect((await getLogo()).status).toBe(404);
    });

    it.each([
        ["PNG", PNG, "image/png"],
        ["JPEG", JPEG, "image/jpeg"],
        ["WebP", WEBP, "image/webp"],
    ])("lets an owner set a %s logo, and every member read it back", async (_name, image, type) => {
        const saved = await putLogo(image);

        expect(saved.status).toBe(200);
        expect(typeof saved.body.logo_updated_at).toBe("string");
        expect(tables.org_logos).toEqual([
            expect.objectContaining({
                org_id: "org-1",
                content_type: type,
                updated_by: "owner-1",
            }),
        ]);
        expect(tables.audit_events).toEqual([
            expect.objectContaining({ action: "org.logo.updated" }),
        ]);
        // The image is not written into the audit trail.
        expect(JSON.stringify(tables.audit_events)).not.toContain(
            image.split(",")[1],
        );

        as("member-1", "member@firm.example");
        const read = await getLogo();
        expect(read.status).toBe(200);
        expect(read.body.data_url).toBe(image);
    });

    it("lets an admin set it too, and replaces rather than adds", async () => {
        await putLogo(PNG);
        as("admin-1", "admin@firm.example");

        expect((await putLogo(JPEG)).status).toBe(200);

        expect(tables.org_logos).toHaveLength(1);
        expect(tables.org_logos[0]).toMatchObject({
            content_type: "image/jpeg",
            updated_by: "admin-1",
        });
    });

    it("refuses a plain member and hides the organization from an outsider", async () => {
        as("member-1", "member@firm.example");
        expect((await putLogo(PNG)).status).toBe(403);
        expect(
            (await request(app).delete("/orgs/org-1/logo").set(...AUTH)).status,
        ).toBe(403);

        as("stranger-1", "stranger@elsewhere.example");
        expect((await putLogo(PNG)).status).toBe(404);
        expect((await getLogo()).status).toBe(404);
        expect(tables.org_logos).toEqual([]);
    });

    it("accepts only a real PNG, JPEG or WebP", async () => {
        const svg = `data:image/svg+xml;base64,${Buffer.from(
            "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
        ).toString("base64")}`;
        // Says PNG; is not one.
        const disguised = dataUrl("image/png", [...Buffer.from("<svg onload=alert(1)>")]);

        for (const image of [
            svg,
            disguised,
            "data:image/png;base64,",
            "https://example.com/logo.png",
            "not a data url",
            undefined,
            42,
        ]) {
            const res = await putLogo(image);
            expect([image, res.status]).toEqual([image, 400]);
        }
        expect(tables.org_logos).toEqual([]);
        expect(tables.audit_events).toEqual([]);
    });

    it("refuses an image over the size an organization may store", async () => {
        const big = dataUrl("image/png", [
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            ...new Array(512 * 1024).fill(7),
        ]);

        const res = await putLogo(big);

        expect(res.status).toBe(400);
        expect(res.body.detail).toMatch(/too large/);
        expect(tables.org_logos).toEqual([]);
    });

    it("removes the logo, and says nothing in the audit trail when there was none", async () => {
        await putLogo(PNG);

        const removed = await request(app)
            .delete("/orgs/org-1/logo")
            .set(...AUTH);
        expect(removed.status).toBe(200);
        expect(removed.body).toEqual({ logo_updated_at: null });
        expect(tables.org_logos).toEqual([]);
        expect((await getLogo()).status).toBe(404);

        const again = await request(app)
            .delete("/orgs/org-1/logo")
            .set(...AUTH);
        expect(again.status).toBe(200);
        expect(tables.audit_events.map((event) => event.action)).toEqual([
            "org.logo.updated",
            "org.logo.removed",
        ]);
    });
});

describe("sendOrgFailure db_error", () => {
    it("answers a generic 500 instead of forwarding the Postgres message", async () => {
        const consoleError = vi
            .spyOn(console, "error")
            .mockImplementation(() => {});
        as("owner-1", "owner@firm.example");
        // A realistic Postgres error: it names the schema, the table, the
        // constraint, and quotes the offending row — which in the org tables
        // is somebody's email address.
        writeErrors.organizations = {
            code: "23505",
            message:
                'duplicate key value violates unique constraint "org_invitations_active_unique" ' +
                "DETAIL: Key (org_id, email)=(org-1, partner@firm.example) already exists.",
        };

        const res = await request(app)
            .patch("/orgs/org-1")
            .set(...AUTH)
            .send({ name: "Acme Renamed" });

        expect(res.status).toBe(500);
        expect(res.body).toMatchObject({
            code: "internal_error",
            detail: "Something went wrong. Please try again.",
        });
        const body = JSON.stringify(res.body);
        expect(body).not.toContain("org_invitations_active_unique");
        expect(body).not.toContain("partner@firm.example");
        expect(body).not.toContain("duplicate key");

        // The body above is generic either way, because
        // middleware/internalErrorResponse.ts rewrites EVERY >=500 JSON body
        // as a last line of defence. What this pins is that the router no
        // longer needs saving: the handler itself reports the failure through
        // sendInternalError, so the log is a plain internal error rather than
        // the sanitizer's "I just caught a route leaking" record.
        const tags = consoleError.mock.calls.map(([tag]) => tag);
        expect(tags).toContain("[http/internal-error]");
        expect(tags).not.toContain("[http/sanitized-internal-error]");
        consoleError.mockRestore();
    });

    it("still answers intentional 4xx verdicts with their own copy", async () => {
        as("owner-1", "owner@firm.example");
        // The last-owner invariant is a decision, not an incident: the caller
        // caused it and needs to be told what it was.
        const res = await request(app)
            .delete("/orgs/org-1/members/owner-1")
            .set(...AUTH);
        expect(res.status).toBe(409);
        expect(res.body.detail).toBe(
            "An organization must keep at least one owner.",
        );
    });
});
