import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Row } from "../helpers/memoryDb";

// The switch «Donna responde en este grupo» over HTTP, against an in-memory database and the REAL access checks: it is off
// until a lawyer of the matter turns it on; a person in training, a viewer, a stranger and a matter that is not a retainer
// cannot; every change is one more insert-only row naming who. The second factor is in clientLibraryStepUp.routes.test.ts
// and membershipStepUp.test.ts; the table's constraints in whatsappDonnaDoor.postgres.test.ts.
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

import { app } from "../../app";
import { memoryDb } from "../helpers/memoryDb";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(100);
const WORKSPACE = id(110);
const PROJECT = id(120);
const PLAIN_PROJECT = id(121);
const MATTER = id(130);
const PLAIN_MATTER = id(131);
const OWNER = id(1);
const EDITOR = id(2);
const VIEWER = id(3);
const STRANGER = id(5);
const ADMIN = id(6);
const PASANTE = id(8);

const as = (userId: string) => {
    h.caller.id = userId;
};
const url = (project = PROJECT) => `/projects/${project}/client-library/whatsapp-switch`;
const get = (project = PROJECT) => request(app).get(url(project));
const put = (body: unknown, project = PROJECT) => request(app).put(url(project)).send(body as object);
const events = () => h.state!.tables.client_whatsapp_door_events;

beforeEach(() => {
    const team = (matter: string, project: string, members: [string, string][]) =>
        members.map(([user_id, role]) => ({ matter_id: matter, project_id: project, user_id, role, status: "active" }));
    h.state = memoryDb(
        {
            organizations: [{ id: ORG, kind: "team", deleted_at: null }],
            org_members: [OWNER, EDITOR, VIEWER, STRANGER, PASANTE].map((user_id) => ({ org_id: ORG, user_id, role: "member" })).concat([{ org_id: ORG, user_id: ADMIN, role: "admin" }]),
            workspaces: [{ id: WORKSPACE, organization_id: ORG }],
            projects: [PROJECT, PLAIN_PROJECT].map((projectId) => ({ id: projectId, org_id: ORG, user_id: OWNER, visibility: "organization", archived_at: null })),
            matters: [
                { id: MATTER, project_id: PROJECT, workspace_id: WORKSPACE, name: "Patito · Iguala", is_retainer: true, visibility: "private", status: "open" },
                { id: PLAIN_MATTER, project_id: PLAIN_PROJECT, workspace_id: WORKSPACE, name: "Juicio", is_retainer: false, visibility: "private", status: "open" },
            ],
            matter_memberships: [
                ...team(MATTER, PROJECT, [[OWNER, "matter_owner"], [EDITOR, "editor"], [VIEWER, "viewer"], [ADMIN, "editor"], [PASANTE, "editor"]]),
                ...team(PLAIN_MATTER, PLAIN_PROJECT, [[OWNER, "matter_owner"]]),
            ],
            training_stages: [{ org_id: ORG, trainee_user_id: PASANTE, practice: null, stage: "pasante" }],
            client_whatsapp_door_events: [],
        },
        { private_matter_denied_project_ids: () => [] },
        { maxRows: 1000, identity: { client_whatsapp_door_events: "seq" }, defaults: { client_whatsapp_door_events: () => ({ created_at: new Date().toISOString() }) } },
    );
});

describe("«Donna responde en este grupo»", () => {
    it("is off until a lawyer turns it on: a matter that never changed it reads as off", async () => {
        as(EDITOR);
        const res = await get();
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ retainer: true, can_write: true, enabled: false, changed_at: null, changed_by: null });
        expect(events()).toHaveLength(0);
    });

    it("a lawyer of the matter and a firm administrator who is a lawyer of it turn it on and off; each change is a new row naming who", async () => {
        as(EDITOR);
        const on = await put({ enabled: true });
        expect(on.status).toBe(200);
        expect(on.body).toMatchObject({ enabled: true, changed: true, changed_by: EDITOR });
        as(ADMIN);
        expect((await put({ enabled: false })).body).toMatchObject({ enabled: false, changed: true, changed_by: ADMIN });
        expect(events().map((e) => [e.matter_id, e.enabled, e.actor_user_id])).toEqual([[MATTER, true, EDITOR], [MATTER, false, ADMIN]]);
        as(OWNER);
        expect((await get()).body).toMatchObject({ enabled: false, changed_by: ADMIN });
    });

    it("saying what is already so changes nothing and writes nothing", async () => {
        as(OWNER);
        await put({ enabled: true });
        const again = await put({ enabled: true });
        expect(again.body).toMatchObject({ enabled: true, changed: false });
        expect(events()).toHaveLength(1);
    });

    it("a person in training cannot, with the code the web acts on, and cannot even read it", async () => {
        as(PASANTE);
        for (const res of [await put({ enabled: true }), await get()]) {
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("client_library_trainee");
        }
        expect(events()).toHaveLength(0);
    });

    it("a viewer reads it but cannot change it; a stranger sees nothing; a matter that is not a retainer has none", async () => {
        as(VIEWER);
        expect((await get()).body).toMatchObject({ can_write: false, enabled: false });
        expect((await put({ enabled: true })).status).toBe(403);
        as(STRANGER);
        expect((await put({ enabled: true })).status).toBe(404);
        expect((await get()).status).toBe(404);
        as(OWNER);
        expect((await get(PLAIN_PROJECT)).body).toMatchObject({ retainer: false, enabled: false });
        const refused = await put({ enabled: true }, PLAIN_PROJECT);
        expect(refused.status).toBe(409);
        expect(refused.body.code).toBe("client_library_not_retainer");
        expect(events()).toHaveLength(0);
    });

    it("refuses what is not true or false", async () => {
        as(OWNER);
        for (const body of [{}, { enabled: "yes" }, { enabled: 1 }, null]) expect((await put(body)).status).toBe(400);
        expect(events()).toHaveLength(0);
    });

    it("archived matter: it can be read, not changed", async () => {
        h.state!.tables.matters.find((row) => row.id === MATTER)!.status = "archived";
        as(OWNER);
        expect((await get()).body).toMatchObject({ retainer: true, can_write: false });
        expect((await put({ enabled: true })).status).toBe(409);
    });
});
