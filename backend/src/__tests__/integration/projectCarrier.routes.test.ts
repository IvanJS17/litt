import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Changing who carries an asunto (projects.user_id) while the person stays in the
// firm, over HTTP through the REAL requireAuth and requireMfaIfEnrolled: who may
// see the choice, who may be chosen, what the call refuses, that an enrolled
// account must have verified its second factor, and that a refusal writes
// nothing. The database function that moves the rows (change_project_carrier) is
// stood in for by a handler that records its call; its own effects are checked
// against PostgreSQL in projectCarrier.postgres.test.ts.
const h = vi.hoisted(() => ({
    userId: "",
    assurance: { currentLevel: "aal1", nextLevel: "aal1" },
    state: null as null | { db: any; tables: Record<string, Row[]> },
    calls: [] as Record<string, unknown>[],
}));
vi.mock("../../lib/supabase", () => ({
    createServerSupabase: vi.fn(() => h.state!.db),
}));
vi.mock("../../lib/userLookup", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/userLookup")>()),
    syncProfileEmail: vi.fn(async () => null),
}));
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    // What the database says about who can open an asunto, from the same tables.
    checkProjectAccess: vi.fn(async (projectId: string, userId: string) => {
        const t = h.state!.tables;
        const project = t.projects.find((row) => row.id === projectId);
        const member = t.org_members.find((row) => row.org_id === project?.org_id && row.user_id === userId);
        if (!project || !member) return { ok: false };
        const matter = t.matters.find((row) => row.project_id === projectId);
        if (matter && !t.matter_memberships.some((row) => row.matter_id === matter.id && row.user_id === userId && row.status === "active"))
            return { ok: false };
        return { ok: true, isCreator: project.user_id === userId, orgRole: member.role, projectRole: "editor", project };
    }),
}));
import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";
import { LEGAL_VERSION } from "../../modules/user/user.service";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OTHER_ORG = id(101);
const PROJECT = id(200); // an asunto of the firm, carried by Pedrito
const IGUALA = id(201); // an iguala (private matter) carried by Pedrito
const MATTER = id(300);
const PEDRITO = id(1);
const JUANITO = id(2);
const ADMIN = id(3);
const OWNER = id(4);
const LAWYER = id(5);
const PUPIL = id(6);
const PUPIL_ADMIN = id(7);
const OTHER_PRACTICE_PUPIL = id(8);
const FOREIGN = id(9); // a member of another firm
const ADMIN_OUTSIDE_TEAM = id(10);
const LEAVING = id(11);
const ORIGIN = "http://localhost:3000";

const names: Record<string, string> = {
    [PEDRITO]: "Pedrito", [JUANITO]: "Juanito", [ADMIN]: "Ana Admin", [OWNER]: "Olga Dueña", [LAWYER]: "Laura Abogada",
    [PUPIL]: "Pablo Pasante", [PUPIL_ADMIN]: "Paula Pasante", [OTHER_PRACTICE_PUPIL]: "Otilia Otra", [FOREIGN]: "Fabio Foráneo",
    [ADMIN_OUTSIDE_TEAM]: "Alba Fuera", [LEAVING]: "Lalo Saliente",
};

function world() {
    const member = (user_id: string, role: string) => ({ org_id: ORG, user_id, role });
    const tables: Record<string, Row[]> = {
        organizations: [{ id: ORG, kind: "team", deleted_at: null }, { id: OTHER_ORG, kind: "team", deleted_at: null }],
        org_members: [
            member(PEDRITO, "member"), member(JUANITO, "member"), member(ADMIN, "admin"), member(OWNER, "owner"), member(LAWYER, "member"),
            member(PUPIL, "member"), member(PUPIL_ADMIN, "admin"), member(OTHER_PRACTICE_PUPIL, "member"), member(ADMIN_OUTSIDE_TEAM, "admin"),
            member(LEAVING, "member"),
            { org_id: OTHER_ORG, user_id: FOREIGN, role: "owner" },
        ],
        user_profiles: Object.entries(names).map(([user_id, display_name]) => ({
            user_id, display_name, email: `${display_name.split(" ")[0].toLowerCase()}@despacho.example`, terms_accepted_version: LEGAL_VERSION,
            account_deletion_requested_at: user_id === LEAVING ? "2026-12-01T00:00:00Z" : null,
        })),
        projects: [
            { id: PROJECT, user_id: PEDRITO, org_id: ORG, name: "Asunto", practice: "Civil", visibility: "organization", archived_at: null },
            { id: IGUALA, user_id: PEDRITO, org_id: ORG, name: "Iguala", practice: "Civil", visibility: "private", archived_at: null },
        ],
        matters: [{ id: MATTER, project_id: IGUALA, workspace_id: id(400) }],
        matter_memberships: [
            { matter_id: MATTER, user_id: PEDRITO, role: "matter_owner", status: "active" },
            { matter_id: MATTER, user_id: ADMIN, role: "editor", status: "active" },
        ],
        training_stages: [
            { org_id: ORG, trainee_user_id: PUPIL, practice: null, stage: "pasante" },
            { org_id: ORG, trainee_user_id: PUPIL_ADMIN, practice: null, stage: "pasante" },
            { org_id: ORG, trainee_user_id: OTHER_PRACTICE_PUPIL, practice: "penal", stage: "pasante" },
        ],
        audit_events: [],
    };
    const mem = memoryDb(tables, {
        private_matter_denied_project_ids: () => [],
        change_project_carrier: (args) => {
            h.calls.push(args);
            const project = tables.projects.find((row) => row.id === args.p_project_id)!;
            const previous = project.user_id;
            project.user_id = args.p_target_user_id;
            return { project_id: project.id, matter_id: tables.matters.find((row) => row.project_id === project.id)?.id ?? null, previous_user_id: previous, owner_user_id: args.p_target_user_id };
        },
    });
    (mem.db as { auth?: unknown }).auth = {
        getUser: async () => ({
            data: { user: { id: h.userId, email: `${h.userId}@despacho.example`, email_confirmed_at: "2026-01-01" } },
            error: null,
        }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: h.assurance, error: null }) },
    };
    return { tables, db: mem.db };
}

beforeEach(() => {
    h.state = world();
    h.calls = [];
    h.userId = ADMIN;
    h.assurance = { currentLevel: "aal1", nextLevel: "aal1" };
    vi.stubEnv("SUPABASE_URL", "http://identity.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "service-key");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ users: [] })));
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

const as = (userId: string) => {
    h.userId = userId;
};
const call = (method: "get" | "put", project: string, body?: object) =>
    request(app)[method](`/projects/${project}/owner`).set("Authorization", "Bearer test").set("Origin", ORIGIN).send(body);
const carrierOf = (project = PROJECT) => h.state!.tables.projects.find((row) => row.id === project)!.user_id;
const idsOf = (people: { user_id: string }[]) => people.map((person) => person.user_id).sort();

describe("who is offered the choice of carrier", () => {
    it.each([["an admin", ADMIN], ["the firm owner", OWNER]])("%s sees the carrier and the active members who are not in training", async (_who, userId) => {
        as(userId);
        const res = await call("get", PROJECT);
        expect(res.status).toBe(200);
        expect(res.body.carrier).toMatchObject({ user_id: PEDRITO, display_name: "Pedrito" });
        expect(res.body.has_team).toBe(false);
        // Pedrito carries it already; nobody in training (in any practice area) and no member of another firm is offered.
        expect(idsOf(res.body.candidates)).toEqual([ADMIN, ADMIN_OUTSIDE_TEAM, JUANITO, LAWYER, OWNER].sort());
    });

    it("does not offer a person whose account is being deleted", async () => {
        const res = await call("get", PROJECT);
        expect(idsOf(res.body.candidates)).not.toContain(LEAVING);
    });

    it("says an iguala has a team", async () => {
        const res = await call("get", IGUALA);
        expect(res.status).toBe(200);
        expect(res.body.has_team).toBe(true);
    });

    it.each([
        ["a lawyer", LAWYER],
        ["the current carrier, who is a lawyer", PEDRITO],
        ["a pupil", PUPIL],
        ["an admin who is a pupil", PUPIL_ADMIN],
    ])("%s is refused", async (_who, userId) => {
        as(userId);
        const res = await call("get", PROJECT);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("carrier_forbidden");
        expect(JSON.stringify(res.body)).not.toContain("Juanito");
    });

    it("answers a person from another firm, and an admin who is not on the iguala's team, as if the asunto did not exist", async () => {
        as(FOREIGN);
        expect((await call("get", PROJECT)).status).toBe(404);
        as(ADMIN_OUTSIDE_TEAM);
        expect((await call("get", IGUALA)).status).toBe(404);
    });
});

describe("changing who carries the asunto", () => {
    it("lets an admin hand the asunto from Pedrito to Juanito; Pedrito stays a member of the firm", async () => {
        const res = await call("put", PROJECT, { user_id: JUANITO });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ user_id: JUANITO, previous_user_id: PEDRITO, matter_id: null });
        expect(h.calls).toEqual([{ p_actor_id: ADMIN, p_project_id: PROJECT, p_target_user_id: JUANITO }]);
        expect(carrierOf()).toBe(JUANITO);
        expect(h.state!.tables.org_members.some((row) => row.user_id === PEDRITO && row.org_id === ORG)).toBe(true);
    });

    it("lets the firm owner do it too", async () => {
        as(OWNER);
        expect((await call("put", PROJECT, { user_id: JUANITO })).status).toBe(200);
    });

    it("reports the iguala's team when there is one", async () => {
        const res = await call("put", IGUALA, { user_id: JUANITO });
        expect(res.status).toBe(200);
        expect(res.body.matter_id).toBe(MATTER);
    });

    it.each([
        ["a lawyer", LAWYER],
        ["the current carrier", PEDRITO],
        ["a pupil", PUPIL],
        ["an admin who is a pupil", PUPIL_ADMIN],
    ])("%s cannot change it, and nothing is written", async (_who, userId) => {
        as(userId);
        const res = await call("put", PROJECT, { user_id: JUANITO });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("carrier_forbidden");
        expect(h.calls).toEqual([]);
        expect(carrierOf()).toBe(PEDRITO);
    });

    it.each([["a pupil", PUPIL], ["a pupil of another practice area", OTHER_PRACTICE_PUPIL]])("refuses %s as the new carrier, and offers none", async (_who, userId) => {
        const res = await call("put", PROJECT, { user_id: userId });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("carrier_target_trainee");
        expect(h.calls).toEqual([]);
    });

    it("refuses a member of another firm, a person who is not a member, a person being deleted and a malformed id", async () => {
        for (const user_id of [FOREIGN, id(99), LEAVING, "not-a-uuid"]) {
            const res = await call("put", PROJECT, { user_id });
            expect(res.status, user_id).toBe(400);
            expect(res.body.code, user_id).toBe("carrier_target_invalid");
        }
        expect(h.calls).toEqual([]);
    });

    it("refuses the person who already carries it, and any other field in the body", async () => {
        const same = await call("put", PROJECT, { user_id: PEDRITO });
        expect(same.status).toBe(409);
        expect(same.body.code).toBe("carrier_unchanged");
        const extra = await call("put", PROJECT, { user_id: JUANITO, role: "owner" });
        expect(extra.status).toBe(400);
        expect(h.calls).toEqual([]);
    });

    it("answers an unknown asunto as not found", async () => {
        expect((await call("put", id(777), { user_id: JUANITO })).status).toBe(404);
    });

    it("maps what the database refuses: not owner/admin, target not a member, asunto unknown", async () => {
        for (const [sqlstate, status] of [["42501", 403], ["22023", 400], ["P0002", 404]] as const) {
            h.state!.db.rpc = async () => ({ data: null, error: { code: sqlstate, message: "x" } });
            expect((await call("put", PROJECT, { user_id: JUANITO })).status).toBe(status);
        }
    });
});

describe("second factor", () => {
    it("an enrolled account at aal1 is refused and nothing is written", async () => {
        h.assurance = { currentLevel: "aal1", nextLevel: "aal2" };
        const before = JSON.stringify(h.state!.tables);
        const res = await call("put", PROJECT, { user_id: JUANITO });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("mfa_verification_required");
        expect(h.calls).toEqual([]);
        expect(JSON.stringify(h.state!.tables)).toBe(before);
    });

    it("an account with no second factor, and one at aal2, are not asked for one", async () => {
        expect((await call("put", PROJECT, { user_id: JUANITO })).status).toBe(200);
        h.state = world();
        h.assurance = { currentLevel: "aal2", nextLevel: "aal2" };
        expect((await call("put", PROJECT, { user_id: JUANITO })).status).toBe(200);
    });
});
