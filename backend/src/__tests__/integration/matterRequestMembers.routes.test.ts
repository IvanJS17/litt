import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Row } from "../helpers/memoryDb";

// Adding a person to a retainer matter from a request (Donna layer 3,
// C3-4b), over HTTP against an in-memory database: who may add, that nobody
// adds themself, that the role is always editor, that nothing is written
// without the confirmation, and that removing the member ends their access on
// their next request. The authorization epoch is bumped by the database's own
// trigger on matter_memberships; the check that the write goes through that
// table, and that the new event is allowed, is at the end of this file.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]> },
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => h.state!.db),
}));
vi.mock("../../middleware/auth", async () => {
    const { authMock } = await import("../helpers/authMock.js");
    const mock = authMock();
    return {
        ...mock,
        requireAuth: (req: unknown, res: { locals: Record<string, unknown> }, next: () => void) =>
            mock.requireAuth(req, res, () => {
                res.locals.userId = h.caller.id;
                res.locals.userEmail = `${h.caller.id}@test.local`;
                next();
            }),
    };
});
vi.mock("../../lib/audit", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/audit")>()),
    recordAudit: vi.fn(async () => undefined),
}));
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    checkProjectAccess: vi.fn(async (projectId: string, userId: string) => {
        const matter = h.state!.tables.matters.find((row) => row.project_id === projectId);
        const member = h.state!.tables.matter_memberships.find(
            (row) => row.matter_id === matter?.id && row.user_id === userId && row.status === "active",
        );
        return member
            ? { ok: true, isCreator: false, orgRole: "member", projectRole: "editor", project: { id: projectId } }
            : { ok: false };
    }),
}));

import { app } from "../../app";
import { recordAudit } from "../../lib/audit";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const WORKSPACE = id(110);
const PROJECT = id(120);
const PUBLIC_PROJECT = id(123);
const MATTER = id(130);
const PUBLIC_MATTER = id(132);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const NEWCOMER = id(5);
const ORG_ADMIN = id(6); // firm admin AND editor of the matter
const ADMIN_OUTSIDE = id(7); // firm admin who is not on the matter
const PASANTE = id(8);
const REVOKED = id(9);
const FOREIGN = id(10); // belongs to another firm
const TYPE = id(300);
const REQUEST = id(400);
const PUBLIC_REQUEST = id(401);

const base = `/projects/${PROJECT}/matters/${MATTER}/requests/${REQUEST}`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
const add = (body: Record<string, unknown>) => request(app).post(`${base}/members`).send(body);
const rowOf = (userId: string) => tables().matter_memberships.find((row) => row.matter_id === MATTER && row.user_id === userId);
const eventsOf = () => tables().matter_request_events.filter((row) => row.action === "member_added");

beforeEach(() => {
    vi.mocked(recordAudit).mockClear();
    h.state = memoryDb({
        organizations: [
            { id: ORG, kind: "team" },
            { id: OTHER_ORG, kind: "team" },
        ],
        org_members: [
            { org_id: ORG, user_id: OWNER, role: "member" },
            { org_id: ORG, user_id: EDITOR, role: "member" },
            { org_id: ORG, user_id: VIEWER, role: "member" },
            { org_id: ORG, user_id: NEWCOMER, role: "member" },
            { org_id: ORG, user_id: ORG_ADMIN, role: "admin" },
            { org_id: ORG, user_id: ADMIN_OUTSIDE, role: "admin" },
            { org_id: ORG, user_id: PASANTE, role: "member" },
            { org_id: ORG, user_id: REVOKED, role: "member" },
            { org_id: OTHER_ORG, user_id: FOREIGN, role: "owner" },
        ],
        workspaces: [{ id: WORKSPACE, organization_id: ORG }],
        matters: [
            { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, is_retainer: true, visibility: "private" },
            { id: PUBLIC_MATTER, project_id: PUBLIC_PROJECT, workspace_id: WORKSPACE, is_retainer: true, visibility: "public" },
        ],
        matter_memberships: [
            { matter_id: MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
            { matter_id: MATTER, user_id: EDITOR, status: "active", role: "editor" },
            { matter_id: MATTER, user_id: VIEWER, status: "active", role: "viewer" },
            { matter_id: MATTER, user_id: ORG_ADMIN, status: "active", role: "editor" },
            { matter_id: MATTER, user_id: PASANTE, status: "active", role: "editor" },
            { matter_id: MATTER, user_id: REVOKED, status: "revoked", role: "viewer" },
            { matter_id: PUBLIC_MATTER, user_id: OWNER, status: "active", role: "matter_owner" },
        ],
        training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
        user_profiles: [{ user_id: NEWCOMER, display_name: "Nora Nueva", email: "nora@example.test" }],
        matter_request_types: [{ id: TYPE, organization_id: ORG, seed_key: "contracts_clients", name: null, sort_order: 10, archived_at: null }],
        matter_requests: [
            { id: REQUEST, matter_id: MATTER, org_id: ORG, type_id: TYPE, title: "Contrato secreto", status: "received", version: 1 },
            { id: PUBLIC_REQUEST, matter_id: PUBLIC_MATTER, org_id: ORG, type_id: TYPE, title: "x", status: "received", version: 1 },
        ],
        matter_request_events: [],
    });
});

describe("adding a person to the matter from a request", () => {
    it("lets the matter owner add a firm member as editor, records who and whom without text, and audits it", async () => {
        as(OWNER);
        const res = await add({ user_id: NEWCOMER, confirm: true });
        expect(res.status).toBe(201);
        expect(res.body).toEqual({ user_id: NEWCOMER, role: "editor" });
        expect(rowOf(NEWCOMER)).toMatchObject({ role: "editor", status: "active" });
        const events = eventsOf();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ request_id: REQUEST, matter_id: MATTER, actor_user_id: OWNER });
        expect(events[0].detail).toEqual({ member_user_id: NEWCOMER, role: "editor", from: "suggestion" });
        expect(JSON.stringify(events[0])).not.toContain("Contrato secreto");
        expect(vi.mocked(recordAudit).mock.calls.map((call) => call[1].action)).toEqual(["matter.member_added"]);
    });

    it("lets a firm admin who can open the matter add somebody, but not one who cannot open it", async () => {
        as(ORG_ADMIN);
        expect((await add({ user_id: NEWCOMER, confirm: true })).status).toBe(201);
        as(ADMIN_OUTSIDE);
        const refused = await add({ user_id: EDITOR, confirm: true });
        expect(refused.status).toBe(404);
        expect(tables().matter_request_events).toHaveLength(1);
    });

    it("refuses an editor who is neither owner nor firm admin, a reader, a person in training and strangers", async () => {
        for (const [user, status, code] of [
            [EDITOR, 403, "add_member_forbidden"],
            [VIEWER, 403, "matter_write_required"],
            [PASANTE, 403, "assign_trainee"],
            [NEWCOMER, 404, undefined],
            [FOREIGN, 404, undefined],
        ] as const) {
            as(user);
            const res = await add({ user_id: NEWCOMER, confirm: true });
            expect([user, res.status]).toEqual([user, status]);
            if (code) expect(res.body.code).toBe(code);
        }
        expect(rowOf(NEWCOMER)).toBeUndefined();
        expect(eventsOf()).toEqual([]);
    });

    it("answers 404 for a request of another matter and for a matter that is not private", async () => {
        as(OWNER);
        const foreign = await request(app).post(`/projects/${PROJECT}/matters/${MATTER}/requests/${PUBLIC_REQUEST}/members`).send({ user_id: NEWCOMER, confirm: true });
        expect(foreign.status).toBe(404);
        const publicMatter = await request(app)
            .post(`/projects/${PUBLIC_PROJECT}/matters/${PUBLIC_MATTER}/requests/${PUBLIC_REQUEST}/members`)
            .send({ user_id: NEWCOMER, confirm: true });
        expect(publicMatter.status).toBe(409);
        expect(publicMatter.body.code).toBe("matter_not_retainer");
        expect(tables().matter_memberships.filter((row) => row.user_id === NEWCOMER)).toEqual([]);
    });

    it("never adds oneself", async () => {
        as(OWNER);
        const res = await add({ user_id: OWNER, confirm: true });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("cannot_add_self");
        as(ORG_ADMIN);
        expect((await add({ user_id: ORG_ADMIN, confirm: true })).status).toBe(400);
        expect(eventsOf()).toEqual([]);
    });

    it("writes nothing without the confirmation, whatever else the body says", async () => {
        as(OWNER);
        for (const body of [{ user_id: NEWCOMER }, { user_id: NEWCOMER, confirm: false }, { user_id: NEWCOMER, confirm: "true" }, { user_id: NEWCOMER, confirm: 1 }]) {
            const res = await add(body);
            expect([res.status, res.body.code]).toEqual([400, "confirmation_required"]);
        }
        expect(rowOf(NEWCOMER)).toBeUndefined();
        expect(eventsOf()).toEqual([]);
        expect(vi.mocked(recordAudit)).not.toHaveBeenCalled();
    });

    it("cannot give any role but editor: a role in the body is refused", async () => {
        as(OWNER);
        for (const role of ["viewer", "editor", "matter_owner", "technical_operator"]) {
            const res = await add({ user_id: NEWCOMER, confirm: true, role });
            expect([role, res.status, res.body.code]).toEqual([role, 400, "invalid_request"]);
        }
        expect(rowOf(NEWCOMER)).toBeUndefined();
    });

    it("refuses an invalid id, somebody outside the firm and somebody already on the matter", async () => {
        as(OWNER);
        expect((await add({ user_id: "nope", confirm: true })).status).toBe(400);
        expect((await add({ user_id: FOREIGN, confirm: true })).status).toBe(404);
        const already = await add({ user_id: EDITOR, confirm: true });
        expect([already.status, already.body.code]).toEqual([409, "already_member"]);
        expect(rowOf(EDITOR)).toMatchObject({ role: "editor" });
        expect(tables().matter_memberships.filter((row) => row.user_id === VIEWER)).toHaveLength(1);
        expect((await add({ user_id: VIEWER, confirm: true })).status).toBe(409);
        expect(rowOf(VIEWER)).toMatchObject({ role: "viewer" });
        expect(eventsOf()).toEqual([]);
    });

    it("brings back a revoked member as editor, never as reader", async () => {
        as(OWNER);
        expect((await add({ user_id: REVOKED, confirm: true })).status).toBe(201);
        expect(tables().matter_memberships.filter((row) => row.user_id === REVOKED)).toEqual([
            { matter_id: MATTER, user_id: REVOKED, status: "active", role: "editor" },
        ]);
    });

    it("opens the matter to the new member, and removing the row closes it on their next request", async () => {
        as(OWNER);
        expect((await add({ user_id: NEWCOMER, confirm: true })).status).toBe(201);
        as(NEWCOMER);
        expect((await request(app).get(`/projects/${PROJECT}/matters/${MATTER}/requests`)).status).toBe(200);
        rowOf(NEWCOMER)!.status = "revoked";
        expect((await request(app).get(`/projects/${PROJECT}/matters/${MATTER}/requests`)).status).toBe(404);
        expect((await request(app).get(base)).status).toBe(404);
    });

    it("writes the member through matter_memberships only, so the database trigger bumps the authorization epoch", async () => {
        as(OWNER);
        tables().organizations[0].authorization_epoch = 7;
        expect((await add({ user_id: NEWCOMER, confirm: true })).status).toBe(201);
        expect(tables().organizations[0].authorization_epoch).toBe(7);
        expect(rowOf(NEWCOMER)).toBeDefined();
    });
});

describe("who can be added", () => {
    it("lists the firm's people who are not active on the matter, only to those who may add", async () => {
        as(OWNER);
        const res = await request(app).get(`${base}/members/candidates`);
        expect(res.status).toBe(200);
        const ids = (res.body.candidates as { user_id: string }[]).map((row) => row.user_id).sort();
        expect(ids).toEqual([ADMIN_OUTSIDE, NEWCOMER, REVOKED].sort());
        expect(res.body.candidates.find((row: { user_id: string }) => row.user_id === NEWCOMER)).toMatchObject({ display_name: "Nora Nueva" });
        for (const user of [EDITOR, VIEWER, PASANTE, NEWCOMER]) {
            as(user);
            expect([user, (await request(app).get(`${base}/members/candidates`)).status === 200]).toEqual([user, false]);
        }
    });

    it("tells the list whether the reader may add somebody", async () => {
        const flag = async (user: string) => {
            as(user);
            return (await request(app).get(`/projects/${PROJECT}/matters/${MATTER}/requests`)).body.can_add_member;
        };
        expect(await flag(OWNER)).toBe(true);
        expect(await flag(ORG_ADMIN)).toBe(true);
        expect(await flag(EDITOR)).toBe(false);
        expect(await flag(PASANTE)).toBe(false);
        expect(await flag(VIEWER)).toBe(false);
    });
});

describe("the migration", () => {
    const root = resolve(__dirname, "../../..");
    it("lets the insert-only event table take member_added, in the migration and in schema.sql", () => {
        const migration = readFileSync(resolve(root, "migrations/20261204_04_litt_request_member_added.sql"), "utf8");
        expect(migration).toContain("'member_added'");
        expect(readFileSync(resolve(root, "schema.sql"), "utf8")).toMatch(/matter_request_events[\s\S]{0,1200}'member_added'/);
    });
    it("leaves the epoch trigger on matter_memberships in place", () => {
        expect(readFileSync(resolve(root, "migrations/20261023_01_litt_tenancy.sql"), "utf8")).toMatch(
            /create trigger matter_memberships_epoch_bump\s+after insert or update or delete on public\.matter_memberships/,
        );
    });
});
