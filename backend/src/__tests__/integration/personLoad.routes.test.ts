import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The open requests per person over HTTP, against an in-memory database: a
// member reads their own number; only an owner or admin reads everybody's, and
// that read is recorded before the numbers are handed over; nothing but
// numbers, a hidden flag and a status leaves. The counting itself (what is
// open, the hidden "fewer than 3", privileges) is covered against PostgreSQL in
// personOpenLoad.postgres.test.ts.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]>; failNext: (table: string, op: string, error: unknown) => void },
    rpcCalls: [] as Array<Record<string, unknown>>,
    rows: [] as Row[],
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
    insertAuditEvent: vi.fn(async () => undefined),
    recordAudit: vi.fn(async () => undefined),
}));

import { app } from "../../app";
import { insertAuditEvent } from "../../lib/audit";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const PERSONAL_ORG = id(102);
const OWNER = id(1);
const ADMIN = id(2);
const MEMBER = id(3);
const OUTSIDER = id(6);
const SECRET_TITLE = "Demanda confidencial contra Patito SA";
const SECRET_MATTER = "Iguala secreta Patito SA de CV";

const as = (userId: string) => {
    h.caller.id = userId;
};
const own = (org = ORG) => request(app).get(`/orgs/${org}/capacity/load`);
const team = (org = ORG) => request(app).get(`/orgs/${org}/capacity/team-load`);

beforeEach(() => {
    h.rpcCalls = [];
    h.rows = [
        { user_id: MEMBER, open_count: 4, count_hidden: false, open_cap: 5, status: "near" },
        { user_id: ADMIN, open_count: null, count_hidden: true, open_cap: null, status: null },
    ];
    vi.mocked(insertAuditEvent).mockReset();
    vi.mocked(insertAuditEvent).mockResolvedValue(undefined);
    h.state = memoryDb(
        {
            organizations: [
                { id: ORG, kind: "team" },
                { id: OTHER_ORG, kind: "team" },
                { id: PERSONAL_ORG, kind: "personal" },
            ],
            org_members: [
                { org_id: ORG, user_id: OWNER, role: "owner" },
                { org_id: ORG, user_id: ADMIN, role: "admin" },
                { org_id: ORG, user_id: MEMBER, role: "member" },
                { org_id: OTHER_ORG, user_id: OUTSIDER, role: "owner" },
                { org_id: PERSONAL_ORG, user_id: OUTSIDER, role: "owner" },
            ],
            user_profiles: [
                { user_id: ADMIN, display_name: "Ana Admin", email: "admin@firm.test" },
                { user_id: MEMBER, display_name: "Mario Miembro", email: "member@firm.test" },
            ],
            matters: [{ id: id(130), name: SECRET_MATTER, is_retainer: true, visibility: "private" }],
            matter_requests: [{ id: id(300), matter_id: id(130), title: SECRET_TITLE, assignee_user_id: MEMBER, status: "received" }],
        },
        {
            person_open_load: (args) => {
                h.rpcCalls.push(args);
                return args.p_scope === "self" ? h.rows.filter((row) => row.user_id === args.p_user_id) : h.rows;
            },
        },
    );
});

describe("GET /orgs/:orgId/capacity/load", () => {
    it("gives a member their own number, capacity and status, from the own scope", async () => {
        as(MEMBER);
        const response = await own();
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ open_count: 4, open_cap: 5, status: "near" });
        expect(h.rpcCalls).toEqual([{ p_org_id: ORG, p_user_id: MEMBER, p_scope: "self", p_user_ids: null }]);
        // Reading one's own number is not a read of the firm's: nothing is recorded.
        expect(insertAuditEvent).not.toHaveBeenCalled();
    });

    it("says zero for a person with nothing open", async () => {
        as(OWNER);
        expect((await own()).body).toEqual({ open_count: 0, open_cap: null, status: null });
    });

    it("answers 404 outside the firm and for a personal or unknown organization", async () => {
        as(OUTSIDER);
        expect((await own(ORG)).status).toBe(404);
        expect((await own(PERSONAL_ORG)).status).toBe(404);
        expect((await own(id(999))).status).toBe(404);
        expect((await request(app).get("/orgs/not-a-uuid/capacity/load")).status).toBe(404);
        expect(h.rpcCalls).toEqual([]);
    });

    it("answers 500 when the function fails or answers something else", async () => {
        as(MEMBER);
        h.state!.failNext("person_open_load", "rpc", { message: "boom" });
        expect((await own()).status).toBe(500);
        h.state = memoryDb(
            { organizations: [{ id: ORG, kind: "team" }], org_members: [{ org_id: ORG, user_id: MEMBER, role: "member" }] },
            { person_open_load: () => "nope" },
        );
        expect((await own()).status).toBe(500);
    });
});

describe("GET /orgs/:orgId/capacity/team-load", () => {
    it.each([
        ["owner", OWNER],
        ["admin", ADMIN],
    ])("gives the %s everybody's number, with 1 and 2 hidden, and names", async (_label, user) => {
        as(user);
        const response = await team();
        expect(response.status).toBe(200);
        expect(response.body.people).toEqual([
            { user_id: ADMIN, display_name: "Ana Admin", email: "admin@firm.test", open_count: null, count_hidden: true, open_cap: null, status: null },
            { user_id: MEMBER, display_name: "Mario Miembro", email: "member@firm.test", open_count: 4, count_hidden: false, open_cap: 5, status: "near" },
        ]);
        expect(h.rpcCalls).toEqual([{ p_org_id: ORG, p_user_id: user, p_scope: "all", p_user_ids: null }]);
    });

    it("holds no title, matter name, matter or request id, and no hours", async () => {
        as(OWNER);
        const text = JSON.stringify((await team()).body);
        for (const secret of [SECRET_TITLE, SECRET_MATTER, id(130), id(300)]) expect(text).not.toContain(secret);
        expect(text).not.toMatch(/title|matter|request_id|hour|minute|rating|score/i);
    });

    it("records the read before it answers, with no content", async () => {
        as(OWNER);
        await team();
        expect(insertAuditEvent).toHaveBeenCalledTimes(1);
        expect(vi.mocked(insertAuditEvent).mock.calls[0][1]).toMatchObject({
            userId: OWNER,
            orgId: ORG,
            action: "person_load.read",
            surface: "organization",
            detail: { org_id: ORG },
        });
        expect(JSON.stringify(vi.mocked(insertAuditEvent).mock.calls[0][1])).not.toContain(SECRET_TITLE);
    });

    it("hands nothing over when the record cannot be written", async () => {
        as(OWNER);
        vi.mocked(insertAuditEvent).mockRejectedValueOnce(new Error("audit down"));
        const response = await team();
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("people");
        expect(JSON.stringify(response.body)).not.toContain("open_count");
    });

    it("refuses a plain member (403) without reading or recording", async () => {
        as(MEMBER);
        const response = await team();
        expect(response.status).toBe(403);
        expect(response.body.code).toBe("org_admin_required");
        expect(h.rpcCalls).toEqual([]);
        expect(insertAuditEvent).not.toHaveBeenCalled();
    });

    it("answers 404 outside the firm, across firms and for a personal organization", async () => {
        as(OUTSIDER);
        expect((await team(ORG)).status).toBe(404);
        expect((await team(PERSONAL_ORG)).status).toBe(404);
        expect((await team(id(999))).status).toBe(404);
        expect(h.rpcCalls).toEqual([]);
        expect(insertAuditEvent).not.toHaveBeenCalled();
    });
});
