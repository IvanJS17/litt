import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// "Mis igualas" over HTTP, against an in-memory database: only the private
// retainers of the firm where the caller is the matter owner or an editor, the
// last full quarter's figures and the panel's observations, nothing about a
// level or a person, and no way in for someone in training or a firm
// administrator who is not on the matter.
const h = vi.hoisted(() => ({
    caller: { id: "" },
    state: null as null | { db: unknown; tables: Record<string, Row[]>; failNext: (table: string, op: string, error: unknown) => void },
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
// The project gate answers from the matter's roster (covered by its own suites).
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
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const WORKSPACE = id(110);
const OTHER_WORKSPACE = id(111);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const ORG_ADMIN = id(4);
const PASANTE = id(5);
const OUTSIDER = id(6);
const TYPE_A = id(401);

const matterId = (n: number) => id(130 + n);
const projectId = (n: number) => id(120 + n);
const A = 1; // owner: owner, editor: editor, viewer: viewer; observations
const B = 2; // owner: editor
const C = 3; // owner: viewer (not listed)
const D = 4; // not a retainer
const E = 5; // public retainer
const F = 6; // retainer of another firm
const G = 7; // the administrator is not on it

const path = `/orgs/${ORG}/my-retainers`;
const as = (userId: string) => {
    h.caller.id = userId;
};
const tables = () => h.state!.tables;
let counter = 0;
const req = (matter: number, received_on: string, fields: Record<string, unknown> = {}) => {
    counter += 1;
    tables().matter_requests.push({
        id: id(2000 + counter),
        matter_id: matterId(matter),
        type_id: TYPE_A,
        title: `Titulo privado ${counter}`,
        complexity: "routine",
        status: "received",
        assignee_user_id: null,
        assignee_level: null,
        received_on,
        closed_on: null,
        version: 1,
        created_at: `${received_on}T12:00:00Z`,
        updated_at: `${received_on}T12:00:00Z`,
        ...fields,
    });
};
const many = (count: number, matter: number, received_on: string, fields: Record<string, unknown> = {}) => {
    for (let n = 0; n < count; n++) req(matter, received_on, fields);
};

beforeEach(() => {
    counter = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-17T18:00:00Z")); // the last full quarter is the third of 2026
    const retainer = (n: number, name: string, extra: Record<string, unknown> = {}) => ({
        id: matterId(n),
        project_id: projectId(n),
        workspace_id: WORKSPACE,
        name,
        is_retainer: true,
        visibility: "private",
        ...extra,
    });
    const member = (n: number, user_id: string, role: string, status = "active") => ({ matter_id: matterId(n), user_id, role, status });
    h.state = memoryDb(
        {
            organizations: [
                { id: ORG, kind: "team" },
                { id: OTHER_ORG, kind: "team" },
            ],
            org_members: [
                { org_id: ORG, user_id: OWNER, role: "member" },
                { org_id: ORG, user_id: EDITOR, role: "member" },
                { org_id: ORG, user_id: VIEWER, role: "member" },
                { org_id: ORG, user_id: ORG_ADMIN, role: "admin" },
                { org_id: ORG, user_id: PASANTE, role: "member" },
                { org_id: OTHER_ORG, user_id: OUTSIDER, role: "owner" },
                { org_id: OTHER_ORG, user_id: OWNER, role: "member" },
            ],
            workspaces: [
                { id: WORKSPACE, organization_id: ORG },
                { id: OTHER_WORKSPACE, organization_id: OTHER_ORG },
            ],
            matters: [
                retainer(A, "Patito · Iguala"),
                retainer(B, "Mapache · Iguala"),
                retainer(C, "Zorro · Iguala"),
                retainer(D, "Juicio", { is_retainer: false }),
                retainer(E, "Pública", { visibility: "public" }),
                retainer(F, "Otro despacho", { workspace_id: OTHER_WORKSPACE }),
                retainer(G, "Secreta · Iguala"),
            ],
            matter_memberships: [
                member(A, OWNER, "matter_owner"),
                member(A, EDITOR, "editor"),
                member(A, VIEWER, "viewer"),
                member(A, PASANTE, "editor"),
                member(B, OWNER, "editor"),
                member(B, EDITOR, "editor", "revoked"),
                member(C, OWNER, "viewer"),
                member(D, OWNER, "matter_owner"),
                member(E, OWNER, "matter_owner"),
                member(F, OWNER, "matter_owner"),
                member(F, OUTSIDER, "matter_owner"),
                member(G, EDITOR, "matter_owner"),
            ],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            matter_request_types: [{ id: TYPE_A, organization_id: ORG, seed_key: "contracts_clients", name: null, sort_order: 10, archived_at: null }],
            matter_requests: [],
            matter_request_rounds: [],
            matter_profile_facts: [],
            matter_profile_fact_events: [],
            matter_radar_item_events: [],
            documents: [],
            document_versions: [],
        },
        {},
        { maxRows: 1000 },
    );
    many(5, A, "2026-04-10", { status: "closed", closed_on: "2026-04-13", assignee_level: "senior", assignee_user_id: EDITOR }); // 2026-Q2
    many(10, A, "2026-08-10", { status: "closed", closed_on: "2026-08-20", assignee_level: "junior", assignee_user_id: OWNER }); // 2026-Q3
    many(2, B, "2026-08-01");
    many(3, C, "2026-08-01");
    many(2, G, "2026-08-01");
});

afterEach(() => {
    vi.useRealTimers();
});

const KEYS = (value: unknown): string[] =>
    Array.isArray(value)
        ? value.flatMap(KEYS)
        : value && typeof value === "object"
          ? Object.entries(value).flatMap(([key, inner]) => [key, ...KEYS(inner)])
          : [];

describe("GET /orgs/:orgId/my-retainers", () => {
    it("lists only the private retainers of the firm where the caller is the matter owner or an editor", async () => {
        as(OWNER);
        const res = await request(app).get(path);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body.retainers.map((row: { name: string }) => row.name)).toEqual(["Patito · Iguala", "Mapache · Iguala"]);
        expect(res.body.truncated).toBe(false);
    });

    it("shows the last full quarter's figures, the panel's observations and the deadlines ahead", async () => {
        as(OWNER);
        const row = (await request(app).get(path)).body.retainers[0];
        expect(row).toMatchObject({
            matter_id: matterId(A),
            project_id: projectId(A),
            quarter: { year: 2026, number: 3, in_progress: false },
            figures: { received: 10, closed: 10, median_calendar_days: 10 },
            upcoming_90_days: 0,
        });
        expect(row.observations).toEqual([{ kind: "received", direction: "up", from: 5, to: 10 }, { kind: "median_days", direction: "up", from: 3, to: 10 }, { kind: "type", direction: "up", from: 5, to: 10, type_id: TYPE_A, seed_key: "contracts_clients", name: null }, { kind: "complexity", direction: "up", from: 5, to: 10, complexity: "routine" }]);
        const quiet = (await request(app).get(path)).body.retainers[1];
        expect(quiet.observations).toEqual([]);
    });

    it("gives a different caller only their own matters: an editor, a viewer and a removed editor", async () => {
        as(EDITOR);
        expect((await request(app).get(path)).body.retainers.map((row: { matter_id: string }) => row.matter_id)).toEqual([matterId(A), matterId(G)].sort());
        as(VIEWER);
        expect((await request(app).get(path)).body.retainers).toEqual([]);
    });

    it("gives a firm administrator who is on no matter an empty list, never a way into a private matter", async () => {
        as(ORG_ADMIN);
        const res = await request(app).get(path);
        expect(res.status).toBe(200);
        expect(res.body.retainers).toEqual([]);
    });

    it("does not list a retainer of another firm, and answers 404 to a person outside this firm", async () => {
        as(OUTSIDER);
        expect((await request(app).get(path)).status).toBe(404);
        as(OWNER);
        expect((await request(app).get(`/orgs/${OTHER_ORG}/my-retainers`)).body.retainers.map((row: { matter_id: string }) => row.matter_id)).toEqual([matterId(F)]);
        expect((await request(app).get(`/orgs/not-a-uuid/my-retainers`)).status).toBe(404);
    });

    it("refuses a person in training with report_trainee, as the report does", async () => {
        as(PASANTE);
        const res = await request(app).get(path);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("report_trainee");
    });

    it("holds no title, level, person or time of anybody", async () => {
        as(OWNER);
        const res = await request(app).get(path);
        const text = JSON.stringify(res.body);
        expect(text).not.toContain("Titulo privado");
        expect(text).not.toContain(EDITOR);
        const forbidden = /title|level|assignee|user|person|hours?|minutes?|rounds|by_|name_of/i;
        expect(KEYS(res.body.retainers).filter((key) => forbidden.test(key) && key !== "name")).toEqual([]);
    });

    it("writes nothing and needs no second step for the caller's own matters", async () => {
        as(OWNER);
        await request(app).get(path);
        expect(Object.keys(tables()).filter((name) => /audit|events/.test(name) && tables()[name].length > 0)).toEqual([]);
    });

    it("fails closed with a service error when a read fails", async () => {
        as(OWNER);
        h.state!.failNext("matter_requests", "select", { code: "XX000", message: "boom" });
        const res = await request(app).get(path);
        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain("boom");
    });
});
