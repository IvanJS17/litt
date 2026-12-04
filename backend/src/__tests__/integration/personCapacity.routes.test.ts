import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// A person's capacity and practice areas over HTTP, against an in-memory
// database: a member reads their own values and who changed them; the firm's
// owners and admins write anyone's, a mentor writes their pupil's, and nobody
// else writes. The function that stores the change and its history is covered
// against PostgreSQL in personCapacity.postgres.test.ts.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]>; failNext: (table: string, op: string, error: unknown) => void },
    rpcCalls: [] as Array<Record<string, unknown>>,
    rpcAnswer: true as unknown,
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
import { recordAudit } from "../../lib/audit";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const PERSONAL_ORG = id(102);
const OWNER = id(1);
const ADMIN = id(2);
const MENTOR = id(3);
const PUPIL = id(4);
const MEMBER = id(5);
const OUTSIDER = id(6);
const OTHER_PUPIL = id(7);

const as = (userId: string) => {
    h.caller.id = userId;
};
const get = (org = ORG) => request(app).get(`/orgs/${org}/capacity`);
const put = (target: string, body: unknown, org = ORG) =>
    request(app).put(`/orgs/${org}/capacity/members/${target}`).send(body as object);

beforeEach(() => {
    h.rpcCalls = [];
    h.rpcAnswer = true;
    vi.mocked(recordAudit).mockClear();
    h.state = memoryDb(
        {
            organizations: [
                { id: ORG, kind: "team", firm_profile: { practice_areas: ["Mercantil", "Laboral", "Fiscal", "Civil", "Penal", "Familiar"] } },
                { id: OTHER_ORG, kind: "team", firm_profile: { practice_areas: ["Mercantil"] } },
                { id: PERSONAL_ORG, kind: "personal" },
            ],
            org_members: [
                { org_id: ORG, user_id: OWNER, role: "owner" },
                { org_id: ORG, user_id: ADMIN, role: "admin" },
                { org_id: ORG, user_id: MENTOR, role: "member" },
                { org_id: ORG, user_id: PUPIL, role: "member" },
                { org_id: ORG, user_id: OTHER_PUPIL, role: "member" },
                { org_id: ORG, user_id: MEMBER, role: "member" },
                { org_id: OTHER_ORG, user_id: OUTSIDER, role: "owner" },
                { org_id: PERSONAL_ORG, user_id: OUTSIDER, role: "owner" },
            ],
            training_pupils: [
                { org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR },
                { org_id: ORG, trainee_user_id: OTHER_PUPIL, mentor_user_id: ADMIN },
            ],
            user_profiles: [
                { user_id: OWNER, display_name: "Olga Owner", email: "owner@firm.test" },
                { user_id: ADMIN, display_name: "Ana Admin", email: "admin@firm.test" },
                { user_id: MENTOR, display_name: "Marta Mentora", email: "mentor@firm.test" },
                { user_id: PUPIL, display_name: "Paco Pasante", email: "pupil@firm.test" },
                { user_id: MEMBER, display_name: "Mario Miembro", email: "member@firm.test" },
            ],
            person_capacity: [
                { org_id: ORG, user_id: MEMBER, open_cap: 6, practice_areas: ["Laboral"], updated_at: "2026-12-01T10:00:00Z" },
                { org_id: ORG, user_id: PUPIL, open_cap: 3, practice_areas: [], updated_at: "2026-12-02T10:00:00Z" },
                { org_id: OTHER_ORG, user_id: OUTSIDER, open_cap: 9, practice_areas: ["Mercantil"], updated_at: "2026-12-02T10:00:00Z" },
            ],
            person_capacity_history: [
                { org_id: ORG, user_id: MEMBER, open_cap: 4, practice_areas: [], changed_by: ADMIN, changed_at: "2026-11-30T10:00:00Z" },
                { org_id: ORG, user_id: MEMBER, open_cap: 6, practice_areas: ["Laboral"], changed_by: OWNER, changed_at: "2026-12-01T10:00:00Z" },
            ],
        },
        {
            set_person_capacity: (args) => {
                h.rpcCalls.push(args);
                return h.rpcAnswer;
            },
        },
    );
});

describe("GET /orgs/:orgId/capacity", () => {
    it("shows a plain member their own values, who changed them and when, and nobody else's", async () => {
        as(MEMBER);
        const response = await get();
        expect(response.status).toBe(200);
        expect(response.body.mine).toEqual({ open_cap: 6, practice_areas: ["Laboral"], updated_at: "2026-12-01T10:00:00Z" });
        expect(response.body.people).toEqual([]);
        expect(response.body.practice_area_options).toEqual(["Mercantil", "Laboral", "Fiscal", "Civil", "Penal", "Familiar"]);
        expect(response.body.history.map((c: { changed_by_name: string }) => c.changed_by_name)).toEqual(["Olga Owner", "Ana Admin"]);
        expect(response.body.history[0]).toMatchObject({ open_cap: 6, practice_areas: ["Laboral"], changed_by_self: false });
    });

    it("lists every member for an owner or admin, with their values", async () => {
        for (const user of [OWNER, ADMIN]) {
            as(user);
            const response = await get();
            expect(response.status).toBe(200);
            expect(response.body.people.map((p: { user_id: string }) => p.user_id).sort()).toEqual(
                [OWNER, ADMIN, MENTOR, PUPIL, OTHER_PUPIL, MEMBER].sort(),
            );
            const member = response.body.people.find((p: { user_id: string }) => p.user_id === MEMBER);
            expect(member).toMatchObject({ display_name: "Mario Miembro", open_cap: 6, practice_areas: ["Laboral"] });
            const owner = response.body.people.find((p: { user_id: string }) => p.user_id === OWNER);
            expect(owner).toMatchObject({ open_cap: null, practice_areas: [] });
        }
    });

    it("lists only their own pupils for a mentor", async () => {
        as(MENTOR);
        const response = await get();
        expect(response.body.people.map((p: { user_id: string }) => p.user_id)).toEqual([PUPIL]);
        expect(response.body.people[0]).toMatchObject({ open_cap: 3 });
    });

    it("keeps the firms apart and answers 404 outside a team firm", async () => {
        as(OUTSIDER);
        expect((await get(OTHER_ORG)).body.people.map((p: { user_id: string }) => p.user_id)).toEqual([OUTSIDER]);
        expect((await get(OTHER_ORG)).body.mine.open_cap).toBe(9);
        expect((await get(ORG)).status).toBe(404);
        expect((await get(PERSONAL_ORG)).status).toBe(404);
        expect((await get(id(999))).status).toBe(404);
        expect((await request(app).get("/orgs/not-a-uuid/capacity")).status).toBe(404);
    });

    it("carries no hours, rates or ratings", async () => {
        as(OWNER);
        const text = JSON.stringify((await get()).body);
        expect(text).not.toMatch(/hour|minute|rate|rating|score|fee/i);
    });
});

describe("PUT /orgs/:orgId/capacity/members/:userId", () => {
    it.each([
        ["owner", OWNER],
        ["admin", ADMIN],
    ])("lets the %s set anyone's capacity and areas, with the catalog's spelling, and audits it", async (_label, user) => {
        as(user);
        const response = await put(MEMBER, { open_cap: 8, practice_areas: ["mercantil", " FISCAL  "] });
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ user_id: MEMBER, open_cap: 8, practice_areas: ["Mercantil", "Fiscal"] });
        expect(h.rpcCalls).toEqual([
            { p_org_id: ORG, p_user_id: MEMBER, p_open_cap: 8, p_practice_areas: ["Mercantil", "Fiscal"], p_changed_by: user },
        ]);
        expect(recordAudit).toHaveBeenCalledTimes(1);
        expect(vi.mocked(recordAudit).mock.calls[0][1]).toMatchObject({
            userId: user,
            orgId: ORG,
            action: "person_capacity.set",
            detail: { org_id: ORG, target_user_id: MEMBER },
        });
    });

    it("lets an owner or admin clear a capacity (null) and set their own", async () => {
        as(ADMIN);
        expect((await put(MEMBER, { open_cap: null, practice_areas: [] })).status).toBe(200);
        expect((await put(ADMIN, { open_cap: 10, practice_areas: [] })).status).toBe(200);
        expect(h.rpcCalls.map((c) => c.p_open_cap)).toEqual([null, 10]);
    });

    it("lets a mentor set their own pupil's values and no other person's", async () => {
        as(MENTOR);
        expect((await put(PUPIL, { open_cap: 4, practice_areas: ["Civil"] })).status).toBe(200);
        expect(h.rpcCalls).toHaveLength(1);
        // Another mentor's pupil, a plain member and the mentor themself: no write.
        expect((await put(OTHER_PUPIL, { open_cap: 4, practice_areas: [] })).status).toBe(404);
        expect((await put(MEMBER, { open_cap: 4, practice_areas: [] })).status).toBe(404);
        const own = await put(MENTOR, { open_cap: 4, practice_areas: [] });
        expect(own.status).toBe(403);
        expect(own.body.code).toBe("capacity_not_editable");
        expect(h.rpcCalls).toHaveLength(1);
    });

    it("does not let a member change their own values, nor a pupil theirs (403), nor anyone else's (404)", async () => {
        for (const user of [MEMBER, PUPIL]) {
            as(user);
            const own = await put(user, { open_cap: 40, practice_areas: [] });
            expect(own.status).toBe(403);
            expect(own.body.code).toBe("capacity_not_editable");
            expect((await put(OWNER, { open_cap: 1, practice_areas: [] })).status).toBe(404);
        }
        expect(h.rpcCalls).toEqual([]);
        expect(recordAudit).not.toHaveBeenCalled();
    });

    it("answers 404 across firms, for a person who is not a member, and for a bad id", async () => {
        as(OUTSIDER);
        expect((await put(MEMBER, { open_cap: 3, practice_areas: [] }, ORG)).status).toBe(404);
        expect((await put(OUTSIDER, { open_cap: 3, practice_areas: [] }, PERSONAL_ORG)).status).toBe(404);
        // The other firm's owner cannot reach into this firm's member through their own firm.
        expect((await put(MEMBER, { open_cap: 3, practice_areas: [] }, OTHER_ORG)).status).toBe(404);
        as(OWNER);
        expect((await put(OUTSIDER, { open_cap: 3, practice_areas: [] })).status).toBe(404);
        expect((await put("not-a-uuid", { open_cap: 3, practice_areas: [] })).status).toBe(404);
        expect(h.rpcCalls).toEqual([]);
    });

    it.each([
        ["zero", { open_cap: 0, practice_areas: [] }, "capacity_out_of_range"],
        ["above the maximum", { open_cap: 51, practice_areas: [] }, "capacity_out_of_range"],
        ["a fraction", { open_cap: 2.5, practice_areas: [] }, "capacity_out_of_range"],
        ["text", { open_cap: "5", practice_areas: [] }, "capacity_out_of_range"],
        ["a missing capacity", { practice_areas: [] }, "capacity_out_of_range"],
        ["an area the firm does not have", { open_cap: 5, practice_areas: ["Aeronáutico"] }, "capacity_area_unknown"],
        ["six areas", { open_cap: 5, practice_areas: ["Mercantil", "Laboral", "Fiscal", "Civil", "Penal", "Familiar"] }, "capacity_too_many_areas"],
        ["areas that are not a list", { open_cap: 5, practice_areas: "Mercantil" }, "invalid_request"],
        ["an area that is not text", { open_cap: 5, practice_areas: [3] }, "invalid_request"],
        ["no body", [], "invalid_request"],
    ])("refuses %s with 400 and writes nothing", async (_label, body, code) => {
        as(OWNER);
        const response = await put(MEMBER, body);
        expect(response.status).toBe(400);
        expect(response.body.code).toBe(code);
        expect(h.rpcCalls).toEqual([]);
        expect(recordAudit).not.toHaveBeenCalled();
    });

    it("counts a repeated area once and accepts the bounds 1 and 50 and five areas", async () => {
        as(OWNER);
        expect((await put(MEMBER, { open_cap: 1, practice_areas: ["Civil", "civil"] })).body.practice_areas).toEqual(["Civil"]);
        expect((await put(MEMBER, { open_cap: 50, practice_areas: ["Mercantil", "Laboral", "Fiscal", "Civil", "Penal"] })).status).toBe(200);
    });

    it("audits nothing when the values did not change", async () => {
        as(OWNER);
        h.rpcAnswer = false;
        expect((await put(MEMBER, { open_cap: 6, practice_areas: ["Laboral"] })).status).toBe(200);
        expect(recordAudit).not.toHaveBeenCalled();
    });

    it("answers 500, with nothing of the error, when the function fails", async () => {
        as(OWNER);
        h.state!.failNext("set_person_capacity", "rpc", { message: "boom secret" });
        const response = await put(MEMBER, { open_cap: 5, practice_areas: [] });
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("boom");
    });
});
