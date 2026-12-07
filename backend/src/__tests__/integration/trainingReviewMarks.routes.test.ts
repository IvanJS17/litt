import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// D3-C, «Revisión»: who may mark a matter or a type of request, what the server
// writes, and what the pupil's composer is told. A pupil never marks (403, no
// row, no audit); every change leaves one insert-only audit row; removing a mark
// keeps its row (a turn's scope_id still points at it).
const ORG = "00000000-0000-4000-8000-000000000010";
const OTHER_ORG = "00000000-0000-4000-8000-000000000011";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const FOREIGN_PROJECT = "00000000-0000-4000-8000-000000000021";
const TYPE = "00000000-0000-4000-8000-0000000000b1";
const FOREIGN_TYPE = "00000000-0000-4000-8000-0000000000b2";
const MENTOR = "00000000-0000-4000-8000-0000000000a1";
const ADMIN = "00000000-0000-4000-8000-0000000000a2";
const PUPIL = "00000000-0000-4000-8000-0000000000a3";
const MEMBER = "00000000-0000-4000-8000-0000000000a4";
const OUTSIDER = "00000000-0000-4000-8000-0000000000a5";
const ADMIN_PUPIL = "00000000-0000-4000-8000-0000000000a6";

const state = vi.hoisted(() => ({ actor: "", tables: {} as Record<string, Record<string, unknown>[]> }));
vi.mock("../../lib/supabase", async () => {
    const { memoryDb } = await import("../helpers/memoryDb.js");
    return { createServerSupabase: vi.fn(() => memoryDb(state.tables).db) };
});
vi.mock("../../middleware/auth", async () => {
    const { authMock } = await import("../helpers/authMock.js");
    const mock = authMock();
    return {
        ...mock,
        requireAuth: (req: unknown, res: { locals: Record<string, unknown> }, next: () => void) =>
            mock.requireAuth(req, res, () => {
                res.locals.userId = state.actor;
                next();
            }),
    };
});
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    getOrgRole: vi.fn(async (userId: string, orgId: string) => {
        const row = (state.tables.org_members ?? []).find((m) => m.org_id === orgId && m.user_id === userId);
        return (row?.role as string | undefined) ?? null;
    }),
    // Both projects are openable; they belong to the organization the table says.
    loadOpenableProjects: vi.fn(async (_db: unknown, _user: string, _email: unknown, ids: readonly string[]) =>
        new Map(
            ids.flatMap((id) => {
                const project = (state.tables.projects ?? []).find((p) => p.id === id);
                return project ? [[id, { orgId: project.org_id as string }] as const] : [];
            }),
        ),
    ),
    checkProjectAccess: vi.fn(async (projectId: string) => {
        const project = (state.tables.projects ?? []).find((p) => p.id === projectId);
        return project ? { ok: true, project: { id: projectId, org_id: project.org_id } } : { ok: false };
    }),
}));

import { app } from "../../app";

const base = `/orgs/${ORG}/training/review-marks`;
const put = (path: string, body: unknown, actor: string, org = ORG) => {
    state.actor = actor;
    return request(app).put(`/orgs/${org}/training/review-marks/${path}`).send(body as object);
};
const live = () => (state.tables.training_review_marks ?? []).filter((m) => m.removed_at == null);
const audits = () => (state.tables.audit_events ?? []).map((e) => e.action).filter((a) => String(a).startsWith("training.review_mark"));

beforeEach(() => {
    state.tables = {
        organizations: [
            { id: ORG, kind: "team", deleted_at: null },
            { id: OTHER_ORG, kind: "team", deleted_at: null },
        ],
        org_members: [
            { org_id: ORG, user_id: MENTOR, role: "member" },
            { org_id: ORG, user_id: ADMIN, role: "admin" },
            { org_id: ORG, user_id: PUPIL, role: "member" },
            { org_id: ORG, user_id: MEMBER, role: "member" },
            { org_id: ORG, user_id: ADMIN_PUPIL, role: "admin" },
        ],
        training_mentors: [{ org_id: ORG, user_id: MENTOR }],
        training_pupils: [
            { org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR, verification_allowed: true },
            { org_id: ORG, trainee_user_id: ADMIN_PUPIL, mentor_user_id: MENTOR, verification_allowed: true },
        ],
        training_stages: [{ org_id: ORG, trainee_user_id: PUPIL, practice: null, stage: "pasante" }],
        projects: [
            { id: PROJECT, org_id: ORG, practice: null },
            { id: FOREIGN_PROJECT, org_id: OTHER_ORG, practice: null },
        ],
        matter_request_types: [
            { id: TYPE, organization_id: ORG },
            { id: FOREIGN_TYPE, organization_id: OTHER_ORG },
        ],
        training_review_marks: [],
        training_urgency_passes: [],
        audit_events: [],
    };
});

describe("who marks", () => {
    it.each([
        ["a mentor", MENTOR],
        ["an admin", ADMIN],
    ])("%s marks a matter and a type of request, each with one audit row", async (_who, actor) => {
        expect((await put(`projects/${PROJECT}`, { marked: true }, actor)).body).toEqual({ marked: true });
        expect((await put(`request-types/${TYPE}`, { marked: true }, actor)).status).toBe(200);
        expect(live().map((m) => m.scope).sort()).toEqual(["project", "request_type"]);
        expect(audits()).toEqual(["training.review_mark_set", "training.review_mark_set"]);
    });

    it.each([
        ["a pupil", PUPIL],
        ["a member who mentors nobody", MEMBER],
        ["an admin who is somebody's pupil", ADMIN_PUPIL],
    ])("refuses %s with 403 and writes nothing", async (_who, actor) => {
        for (const path of [`projects/${PROJECT}`, `request-types/${TYPE}`]) {
            const res = await put(path, { marked: true }, actor);
            expect(res.status).toBe(403);
            expect(res.body.code).toBe("training_review_mark_forbidden");
        }
        expect(state.tables.training_review_marks).toEqual([]);
        expect(audits()).toEqual([]);
        state.actor = actor;
        expect((await request(app).get(base)).status).toBe(403);
    });

    it("answers 404 to somebody outside the organization", async () => {
        expect((await put(`projects/${PROJECT}`, { marked: true }, OUTSIDER)).status).toBe(404);
        expect(state.tables.training_review_marks).toEqual([]);
    });

    it("does not reach a matter or a type of another organization", async () => {
        expect((await put(`projects/${FOREIGN_PROJECT}`, { marked: true }, MENTOR)).status).toBe(404);
        expect((await put(`request-types/${FOREIGN_TYPE}`, { marked: true }, MENTOR)).status).toBe(404);
        expect((await put("projects/not-a-uuid", { marked: true }, MENTOR)).status).toBe(404);
        expect(state.tables.training_review_marks).toEqual([]);
    });

    it("refuses a body that does not say true or false", async () => {
        for (const body of [{}, { marked: "yes" }, { marked: true, extra: 1 }, []]) {
            const res = await put(`projects/${PROJECT}`, body, MENTOR);
            expect(res.status).toBe(400);
            expect(res.body.code).toBe("training_review_mark_invalid");
        }
        expect(state.tables.training_review_marks).toEqual([]);
    });
});

describe("changing a mark", () => {
    it("is idempotent: the same answer twice writes one row and one audit row", async () => {
        await put(`projects/${PROJECT}`, { marked: true }, MENTOR);
        await put(`projects/${PROJECT}`, { marked: true }, ADMIN);
        expect(live()).toHaveLength(1);
        expect(audits()).toEqual(["training.review_mark_set"]);
        expect((await put(`projects/${PROJECT}`, { marked: false }, ADMIN)).body).toEqual({ marked: false });
        expect((await put(`projects/${PROJECT}`, { marked: false }, ADMIN)).status).toBe(200);
        expect(audits()).toEqual(["training.review_mark_set", "training.review_mark_removed"]);
    });

    it("keeps the row of a removed mark, with who removed it", async () => {
        await put(`projects/${PROJECT}`, { marked: true }, MENTOR);
        await put(`projects/${PROJECT}`, { marked: false }, ADMIN);
        expect(live()).toEqual([]);
        expect(state.tables.training_review_marks).toHaveLength(1);
        expect(state.tables.training_review_marks[0]).toMatchObject({ marked_by: MENTOR, removed_by: ADMIN });
        // Marking again starts a new row; the old one stays what a past turn pointed at.
        await put(`projects/${PROJECT}`, { marked: true }, MENTOR);
        expect(state.tables.training_review_marks).toHaveLength(2);
    });

    it("lists what is marked for those who may mark", async () => {
        await put(`projects/${PROJECT}`, { marked: true }, MENTOR);
        await put(`request-types/${TYPE}`, { marked: true }, MENTOR);
        state.actor = MENTOR;
        expect((await request(app).get(base)).body).toEqual({ project_ids: [PROJECT], request_type_ids: [TYPE] });
    });
});

describe("what the pupil's composer is told", () => {
    const stage = (actor: string) => {
        state.actor = actor;
        return request(app).get(`/training/stage?org_id=${ORG}&project_id=${PROJECT}`);
    };

    it("says review_marked only where a mark applies to that pupil", async () => {
        expect((await stage(PUPIL)).body.review_marked).toBe(false);
        await put(`projects/${PROJECT}`, { marked: true }, MENTOR);
        expect((await stage(PUPIL)).body).toMatchObject({ stage: "pasante", review_marked: true, verification_allowed: true });
        // The mentor removing the option wins over the mark.
        (state.tables.training_pupils.find((p) => p.trainee_user_id === PUPIL) as Record<string, unknown>).verification_allowed = false;
        expect((await stage(PUPIL)).body).toMatchObject({ review_marked: false, verification_allowed: false });
    });
});
