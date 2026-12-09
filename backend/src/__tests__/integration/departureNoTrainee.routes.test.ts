import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// Nobody in training ends up carrying an asunto, by any path. Over HTTP, on the
// two paths that already exist: the departure handover of a member (the dialog's
// «Transferir a», DELETE /orgs/:orgId/members/:userId?assign_to=) and the
// recovery of archived work (POST /orgs/:orgId/archives/recover with assign_to).
// A person in training is refused as the one who takes asuntos over, with a
// code, and nothing is removed or recovered; the same handover of shared
// workflows, or of an archived workflow, to that person goes through; and the
// screens are told whom to leave out of the list. The database function that
// moves the asunto (assign_org_departure_item) refuses them too: that is
// checked against PostgreSQL in projectCarrier.postgres.test.ts.
const h = vi.hoisted(() => ({
    userId: "",
    state: null as null | { db: unknown; tables: Record<string, Row[]> },
    rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
    // What PostgreSQL does when the function is reached with a person in training.
    sqlRefusal: false,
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
                res.locals.userId = h.userId;
                res.locals.userEmail = `${h.userId}@test.local`;
                next();
            }),
    };
});
vi.mock("../../lib/audit", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/audit")>()),
    recordAudit: vi.fn(async () => undefined),
}));

import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const OWNER = id(1);
const ADMIN = id(2);
const PEDRITO = id(3); // is leaving; carries an asunto and a workflow alone
const JUANITO = id(4);
const PUPIL = id(5);
const SHARED_PROJECT = id(200);
const SHARED_WORKFLOW = id(210);
const ARCHIVE_PROJECT = id(300);
const ARCHIVE_WORKFLOW = id(301);

const as = (userId: string) => {
    h.userId = userId;
};
const rpcsOf = (fn: string) => h.rpcCalls.filter((call) => call.fn === fn);

function world(items: { kind: string; item_id: string; title: string; disposition: string }[]) {
    const tables: Record<string, Row[]> = {
        organizations: [{ id: ORG, name: "Despacho", kind: "team", deleted_at: null }],
        org_members: [
            { org_id: ORG, user_id: OWNER, role: "owner" },
            { org_id: ORG, user_id: ADMIN, role: "admin" },
            { org_id: ORG, user_id: PEDRITO, role: "member" },
            { org_id: ORG, user_id: JUANITO, role: "member" },
            { org_id: ORG, user_id: PUPIL, role: "member" },
        ],
        training_stages: [{ org_id: ORG, trainee_user_id: PUPIL, practice: null, stage: "pasante" }],
        user_profiles: [],
        org_departure_archives: [
            { id: ARCHIVE_PROJECT, org_id: ORG, kind: "project", item_id: ARCHIVE_PROJECT },
            { id: ARCHIVE_WORKFLOW, org_id: ORG, kind: "workflow", item_id: ARCHIVE_WORKFLOW },
        ],
    };
    const record = (fn: string, result: unknown) => (args: Record<string, unknown>) => {
        h.rpcCalls.push({ fn, args });
        if (h.sqlRefusal && ["remove_org_member", "resolve_org_departure_archive"].includes(fn)) {
            const error = new Error("A person in training cannot carry an asunto") as Error & { code: string };
            error.code = "LT004";
            throw Object.assign(error, { message: error.message });
        }
        return result;
    };
    const mem = memoryDb(tables, {
        org_members_departure_items: record("org_members_departure_items", items),
        remove_org_member: record("remove_org_member", null),
        resolve_org_departure_archive: record("resolve_org_departure_archive", null),
        list_org_departure_work: record("list_org_departure_work", [
            { id: ARCHIVE_PROJECT, kind: "project", item_id: ARCHIVE_PROJECT, title: "Asunto", archived_at: "2026-12-01T00:00:00Z", expires_at: "2027-01-01T00:00:00Z", former_user_id: PEDRITO, former_display_name: "Pedrito", former_email: null },
        ]),
    });
    // The in-memory rpc answers a thrown error as a result, as PostgREST does.
    const rpc = (mem.db as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown> }).rpc.bind(mem.db);
    (mem.db as { rpc: unknown }).rpc = async (fn: string, args: Record<string, unknown>) => {
        try {
            return await rpc(fn, args);
        } catch (error) {
            return { data: null, error };
        }
    };
    return { tables, db: mem.db };
}

const sharedProject = { kind: "project", item_id: SHARED_PROJECT, title: "Asunto compartido", disposition: "transfer" };
const sharedWorkflow = { kind: "workflow", item_id: SHARED_WORKFLOW, title: "Flujo compartido", disposition: "transfer" };
const remove = (assignTo: string) => request(app).delete(`/orgs/${ORG}/members/${PEDRITO}?assign_to=${assignTo}`).set("Authorization", "Bearer t");
const recover = (archiveIds: string[], assignTo: string) =>
    request(app).post(`/orgs/${ORG}/archives/recover`).set("Authorization", "Bearer t").send({ archive_ids: archiveIds, assign_to: assignTo });

beforeEach(() => {
    h.rpcCalls = [];
    h.sqlRefusal = false;
    as(OWNER);
});

describe("the departure handover (Transferir a)", () => {
    it("refuses a person in training as the one who takes the asuntos over, with a code, and removes nobody", async () => {
        h.state = world([sharedProject, sharedWorkflow]);
        const res = await remove(PUPIL);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("successor_trainee");
        expect(rpcsOf("remove_org_member")).toEqual([]);
        expect(h.state.tables.org_members.some((row) => row.user_id === PEDRITO)).toBe(true);
    });

    it("hands the same asuntos to a lawyer", async () => {
        h.state = world([sharedProject, sharedWorkflow]);
        const res = await remove(JUANITO);
        expect(res.status).toBe(204);
        expect(rpcsOf("remove_org_member")[0].args).toMatchObject({ p_user_id: PEDRITO, p_successor_id: JUANITO });
    });

    it("leaves the rest of the handover as it was: shared workflows alone may go to a person in training", async () => {
        h.state = world([sharedWorkflow]);
        const res = await remove(PUPIL);
        expect(res.status).toBe(204);
        expect(rpcsOf("remove_org_member")[0].args).toMatchObject({ p_successor_id: PUPIL });
    });

    it("also refuses when the database does (the one function that moves the asunto), with the same code", async () => {
        h.state = world([sharedWorkflow]);
        h.sqlRefusal = true;
        const res = await remove(JUANITO);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("successor_trainee");
    });

    it("tells an owner or admin whom to leave out of the list, only when there are asuntos to hand over", async () => {
        h.state = world([sharedProject, sharedWorkflow]);
        for (const who of [OWNER, ADMIN]) {
            as(who);
            const res = await request(app).get(`/orgs/${ORG}/members/${PEDRITO}/handover`).set("Authorization", "Bearer t");
            expect(res.status).toBe(200);
            expect(res.body.in_training_user_ids).toEqual([PUPIL]);
        }
        h.state = world([sharedWorkflow]);
        const none = await request(app).get(`/orgs/${ORG}/members/${PEDRITO}/handover`).set("Authorization", "Bearer t");
        expect(none.body.in_training_user_ids).toBeUndefined();
    });

    it("does not tell a member who leaves on their own who is in training", async () => {
        h.state = world([sharedProject]);
        as(PEDRITO);
        const res = await request(app).get(`/orgs/${ORG}/members/${PEDRITO}/handover`).set("Authorization", "Bearer t");
        expect(res.status).toBe(200);
        expect(res.body.in_training_user_ids).toBeUndefined();
    });
});

describe("the recovery of a departed member's work (assign_to)", () => {
    it("refuses a person in training for an archived asunto, with a code, and recovers nothing", async () => {
        h.state = world([]);
        const res = await recover([ARCHIVE_PROJECT], PUPIL);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("successor_trainee");
        expect(rpcsOf("resolve_org_departure_archive")).toEqual([]);
    });

    it("refuses the single-item route the same way", async () => {
        h.state = world([]);
        const res = await request(app).post(`/orgs/${ORG}/archives/${ARCHIVE_PROJECT}/recover`).set("Authorization", "Bearer t").send({ assign_to: PUPIL });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("successor_trainee");
    });

    it("recovers the asunto for a lawyer, and an archived workflow for a person in training (only asuntos exclude)", async () => {
        h.state = world([]);
        expect((await recover([ARCHIVE_PROJECT], JUANITO)).status).toBe(200);
        expect((await recover([ARCHIVE_WORKFLOW], PUPIL)).status).toBe(200);
        expect(rpcsOf("resolve_org_departure_archive").map((call) => call.args.p_successor_id)).toEqual([JUANITO, PUPIL]);
    });

    it("also refuses when the database does, with the same code", async () => {
        h.state = world([]);
        h.sqlRefusal = true;
        const res = await recover([ARCHIVE_WORKFLOW], JUANITO);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("successor_trainee");
    });

    it("tells the owner whom to leave out of the list, when asuntos are archived", async () => {
        h.state = world([]);
        const res = await request(app).get(`/orgs/${ORG}/departures`).set("Authorization", "Bearer t");
        expect(res.status).toBe(200);
        expect(res.body.in_training_user_ids).toEqual([PUPIL]);
    });
});
