import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// R6, «La mentora»: the mentor's view of verification work. The works list
// includes chats with verification turns (not only those with notes), the
// current mentor gives a verdict per dismissed finding, a `disagree` keeps the
// work pending until it is marked reviewed, and the pupil reads the verdict
// under the finding. The learning-data rule itself is PostgreSQL's
// (training_can_read_learning); a stand-in answers it from the same tables.
const state = vi.hoisted(() => ({
    actor: "",
    tables: {} as Record<string, Record<string, unknown>[]>,
    openable: new Set<string>(),
}));
vi.mock("../../lib/supabase", async () => {
    const { memoryDb } = await import("../helpers/memoryDb.js");
    return {
        createServerSupabase: vi.fn(() => {
            const { db } = memoryDb(state.tables, {
                training_can_read_learning: (args, tables) => {
                    const { p_actor: actor, p_org: org, p_trainee: trainee } = args as Record<string, string>;
                    const member = (id: string) => (tables.org_members ?? []).some((m) => m.org_id === org && m.user_id === id);
                    if (!member(actor) || !member(trainee)) return false;
                    if (actor === trainee) return true;
                    return (tables.training_pupils ?? []).some(
                        (p) => p.org_id === org && p.trainee_user_id === trainee && p.mentor_user_id === actor,
                    );
                },
            });
            return db;
        }),
    };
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
    checkProjectAccess: vi.fn(async (projectId: string) => ({ ok: state.openable.has(projectId) })),
    loadOpenableProjects: vi.fn(async (_db: unknown, _userId: string, _email: unknown, ids: readonly string[]) =>
        new Map(ids.filter((projectId) => state.openable.has(projectId)).map((projectId) => [projectId, { orgId: null }])),
    ),
}));

import { app } from "../../app";
import {
    pupilFindingsRouter,
    pupilVerificationAllowedRouter,
    pupilWorksRouter,
} from "../../modules/training-supervision/trainingSupervision.routes";
import { summarizeVerification } from "../../modules/training-supervision/trainingSupervision.verification";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(10);
const PUPIL = id(1);
const MENTOR = id(2);
const OLD_MENTOR = id(3);
const OWNER = id(4);
const ADMIN = id(5);
const MEMBER = id(6);
const OUTSIDER = id(7);
const NOTES_CHAT = id(20);
const OPEN_CHAT = id(21);
const QUICK_CHAT = id(22);
const SECRET_CHAT = id(23);
const OPEN_PROJECT = id(30);
const SECRET_PROJECT = id(31);
const KIND_OPEN = id(50);
const KIND_QUICK = id(51);
const KIND_SECRET = id(52);
const F1 = id(101);
const F2 = id(102);
const F3 = id(103);
const FQ1 = id(111);
const FQ2 = id(112);

const base = "/orgs/" + ORG + "/training/pupils/" + PUPIL;
const as = (user: string) => {
    state.actor = user;
    return request(app);
};
const row = (table: string, rowId: string) => state.tables[table].find((r) => r.id === rowId)!;

function seed() {
    const kind = (over: Record<string, unknown>) => ({
        org_id: ORG, trainee_user_id: PUPIL, kind: "verification", proposed_kind: "verification", proposed_via: "rules",
        findings_status: "parsed", chat_id: null, word_chat_id: null, tabular_chat_id: null, mentor_reviewed_at: null,
        mentor_reviewed_by: null, ...over,
    });
    const finding = (fid: string, turn: string, chat: string, ordinal: number, over: Record<string, unknown>) => ({
        id: fid, turn_kind_id: turn, org_id: ORG, trainee_user_id: PUPIL, chat_id: chat, word_chat_id: null, tabular_chat_id: null,
        message_id: id(200 + ordinal), ordinal, location: `Título ${ordinal}`, finding: `Hallazgo ${ordinal} de ${turn.slice(-2)}`,
        source: "Estatutos", decision: null, note: null, decided_at: null, mentor_verdict: null, mentor_by: null, mentor_at: null,
        mentor_note: null, ...over,
    });
    state.tables = {
        org_members: [PUPIL, MENTOR, OLD_MENTOR, OWNER, ADMIN, MEMBER].map((user_id) => ({ org_id: ORG, user_id })),
        training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR, verification_allowed: true }],
        chats: [
            { id: NOTES_CHAT, project_id: null, title: "Criterio" },
            { id: OPEN_CHAT, project_id: OPEN_PROJECT, title: "Títulos vs. estatutos" },
            { id: QUICK_CHAT, project_id: null, title: "Ortografía" },
            { id: SECRET_CHAT, project_id: SECRET_PROJECT, title: "Reservado" },
        ],
        training_turn_notes: [
            {
                id: id(300), org_id: ORG, trainee_user_id: PUPIL, chat_id: NOTES_CHAT, word_chat_id: null, tabular_chat_id: null,
                message_id: id(301), attempt: "Mi postura sobre el plazo", contrast: null, contrast_status: "failed",
                created_at: "2026-12-05T12:00:00.000Z",
            },
        ],
        training_turn_kinds: [
            kind({ id: KIND_OPEN, chat_id: OPEN_CHAT, message_id: id(60), proposed_kind: "criterion", created_at: "2026-12-05T10:00:00.000Z" }),
            kind({ id: KIND_QUICK, chat_id: QUICK_CHAT, message_id: id(61), created_at: "2026-12-05T11:00:00.000Z" }),
            kind({ id: KIND_SECRET, chat_id: SECRET_CHAT, message_id: id(62), created_at: "2026-12-05T09:00:00.000Z" }),
        ],
        training_work_reviews: [],
        training_verification_findings: [
            finding(F1, KIND_OPEN, OPEN_CHAT, 1, { decision: "correct", decided_at: "2026-12-05T10:00:10.000Z" }),
            finding(F2, KIND_OPEN, OPEN_CHAT, 2, { decision: "not_error", note: "Es el formato", decided_at: "2026-12-05T10:00:30.000Z" }),
            finding(F3, KIND_OPEN, OPEN_CHAT, 3, { decision: "not_error", decided_at: "2026-12-05T10:00:50.000Z" }),
            finding(FQ1, KIND_QUICK, QUICK_CHAT, 1, { decision: "correct", decided_at: "2026-12-05T11:00:10.000Z" }),
            finding(FQ2, KIND_QUICK, QUICK_CHAT, 2, { decision: "correct", decided_at: "2026-12-05T11:00:11.500Z" }),
            finding(id(121), KIND_SECRET, SECRET_CHAT, 1, { decision: "not_error", decided_at: "2026-12-05T09:00:10.000Z" }),
        ],
        audit_events: [],
    };
    state.openable = new Set([OPEN_PROJECT]);
}

const works = async (user = MENTOR) => (await as(user).get(`${base}/works`)).body as {
    works: { chat_id: string; notes: number; last_note_at: string; verification: Record<string, unknown> | null }[];
    works_without_access: number;
    verification_allowed: boolean;
};
const verdict = (user: string, finding: string, body: unknown) =>
    as(user).put(`${base}/findings/${finding}/verdict`).send(body as object);
const mark = (user: string, chat: string) => as(user).put(`${base}/works/chat/${chat}/review/reviewed`);

describe("the works list includes verification work", () => {
    beforeEach(seed);

    it("lists chats with verification turns and no notes, newest first, never by performance", async () => {
        const res = await works();
        expect(res.works.map((w) => w.chat_id)).toEqual([NOTES_CHAT, QUICK_CHAT, OPEN_CHAT]);
        const open = res.works[2];
        expect(open.notes).toBe(0);
        expect(open.last_note_at).toBe("2026-12-05T10:00:00.000Z");
        expect(open.verification).toMatchObject({
            tasks: 1, findings: 3, decided: 3, correct: 1, dismissed: 2, other: 0,
            dismissed_pending: 2, mistakes: 0, self_marked: true, quick_confirm: false, reviewed_at: null, needs_mentor: true,
        });
        expect(res.works[0].verification).toBeNull();
        // The matter the mentor cannot open is counted, not shown.
        expect(res.works_without_access).toBe(1);
        expect(JSON.stringify(res)).not.toContain("Reservado");
    });

    it("reads «Confirmó todo en segundos»: every finding «Correcto», under 3 s between decisions", async () => {
        const quick = (await works()).works.find((w) => w.chat_id === QUICK_CHAT)!;
        expect(quick.verification).toMatchObject({ findings: 2, correct: 2, quick_confirm: true, needs_mentor: true });
        row("training_verification_findings", FQ2).decided_at = "2026-12-05T11:00:14.000Z";
        const slow = (await works()).works.find((w) => w.chat_id === QUICK_CHAT)!;
        expect(slow.verification).toMatchObject({ quick_confirm: false, needs_mentor: false });
    });

    it("says how many findings are not reviewed, and carries the toggle", async () => {
        row("training_verification_findings", F1).decision = null;
        row("training_verification_findings", F1).decided_at = null;
        const open = (await works()).works.find((w) => w.chat_id === OPEN_CHAT)!;
        expect(open.verification).toMatchObject({ findings: 3, decided: 2 });
        expect((await works()).verification_allowed).toBe(true);
    });

    it("a mentor who cannot open the matter only counts the work", async () => {
        state.openable = new Set();
        const res = await works();
        expect(res.works.map((w) => w.chat_id)).toEqual([NOTES_CHAT, QUICK_CHAT]);
        expect(res.works_without_access).toBe(2);
    });

    it("summarizes nothing for a task whose findings were not read", () => {
        const summary = summarizeVerification(
            [{ id: "k", proposed_kind: "verification", mentor_reviewed_at: null }],
            [],
        );
        expect(summary).toMatchObject({ tasks: 1, findings: 0, needs_mentor: false });
    });
});

describe("the findings of a work", () => {
    beforeEach(seed);

    it("the current mentor reads them with the pupil's decisions", async () => {
        const res = await as(MENTOR).get(`${base}/works/chat/${OPEN_CHAT}/findings`);
        expect(res.status).toBe(200);
        expect(res.body.tasks).toHaveLength(1);
        expect(res.body.tasks[0].findings.map((f: { id: string }) => f.id)).toEqual([F1, F2, F3]);
        expect(res.body.tasks[0].findings[1]).toMatchObject({ decision: "not_error", note: "Es el formato", mentor_verdict: null });
        expect(JSON.stringify(res.body)).not.toContain("mentor_by");
    });

    it("answers one 404 to everyone else, to a work with no findings and to a matter the mentor cannot open", async () => {
        const bodies: string[] = [];
        for (const user of [PUPIL, OLD_MENTOR, OWNER, ADMIN, MEMBER, OUTSIDER]) {
            const res = await as(user).get(`${base}/works/chat/${OPEN_CHAT}/findings`);
            expect(res.status).toBe(404);
            bodies.push(JSON.stringify(res.body));
        }
        state.openable = new Set();
        const hidden = await as(MENTOR).get(`${base}/works/chat/${OPEN_CHAT}/findings`);
        const none = await as(MENTOR).get(`${base}/works/chat/${NOTES_CHAT}/findings`);
        expect(hidden.status).toBe(404);
        expect(none.status).toBe(404);
        bodies.push(JSON.stringify(hidden.body), JSON.stringify(none.body));
        expect(new Set(bodies).size).toBe(1);
        expect(JSON.stringify(hidden.body)).not.toContain("Hallazgo");
    });
});

describe("the verdict on a dismissed finding", () => {
    beforeEach(seed);

    it("the current mentor sets «Bien descartado» and the pupil reads it under the finding", async () => {
        const res = await verdict(MENTOR, F2, { verdict: "agree" });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ ordinal: 2, mentor_verdict: "agree", mentor_note: null });
        expect(row("training_verification_findings", F2)).toMatchObject({ mentor_verdict: "agree", mentor_by: MENTOR });
        expect(typeof row("training_verification_findings", F2).mentor_at).toBe("string");
        const seen = await as(PUPIL).get(`/training/verification/findings?answer_message_id=${id(202)}`);
        expect(seen.body.findings[0]).toMatchObject({ ordinal: 2, mentor_verdict: "agree" });
        expect(JSON.stringify(seen.body)).not.toContain("mentor_by");
    });

    it("«Sí era error» takes a note for the pupil, which the pupil reads", async () => {
        const res = await verdict(MENTOR, F3, { verdict: "disagree", note: "  Pide la fecha correcta al notario  " });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ mentor_verdict: "disagree", mentor_note: "Pide la fecha correcta al notario" });
        const seen = await as(PUPIL).get(`/training/verification/findings?answer_message_id=${id(203)}`);
        expect(seen.body.findings[0]).toMatchObject({ mentor_verdict: "disagree", mentor_note: "Pide la fecha correcta al notario" });
    });

    it("writes one audit row with ids only, and only when the verdict changes", async () => {
        await verdict(MENTOR, F3, { verdict: "disagree", note: "Texto de la nota" });
        await verdict(MENTOR, F3, { verdict: "disagree", note: "Otra nota" });
        const audit = state.tables.audit_events;
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({
            action: "training.verification_verdict_set", surface: "organization", org_id: ORG, chat_id: OPEN_CHAT,
        });
        expect(Object.keys(audit[0].detail as object).sort()).toEqual(["finding_id", "ordinal", "org_id", "target_user_id", "turn_kind_id"]);
        expect(JSON.stringify(audit)).not.toContain("nota");
        expect(JSON.stringify(audit)).not.toContain("Hallazgo");
        await verdict(MENTOR, F3, { verdict: "agree" });
        expect(state.tables.audit_events).toHaveLength(2);
    });

    it("only the current mentor: everyone else gets the same 404 and nothing changes", async () => {
        const bodies: string[] = [];
        for (const user of [PUPIL, OLD_MENTOR, OWNER, ADMIN, MEMBER, OUTSIDER]) {
            const res = await verdict(user, F2, { verdict: "disagree" });
            expect(res.status, `status for ${user}`).toBe(404);
            bodies.push(JSON.stringify(res.body));
        }
        const unknown = await verdict(MENTOR, id(999), { verdict: "agree" });
        const malformed = await verdict(MENTOR, "x", { verdict: "agree" });
        expect([unknown.status, malformed.status]).toEqual([404, 404]);
        bodies.push(JSON.stringify(unknown.body), JSON.stringify(malformed.body));
        expect(new Set(bodies).size).toBe(1);
        expect(row("training_verification_findings", F2).mentor_verdict).toBeNull();
        expect(state.tables.audit_events).toHaveLength(0);
    });

    it("re-checks the matter on write: a mentor who cannot open it gets the same 404", async () => {
        state.openable = new Set();
        const res = await verdict(MENTOR, F2, { verdict: "agree" });
        expect(res.status).toBe(404);
        expect(row("training_verification_findings", F2).mentor_verdict).toBeNull();
    });

    it("answers a finding the pupil did not dismiss with 409, and a bad body with 400", async () => {
        const confirmed = await verdict(MENTOR, F1, { verdict: "agree" });
        expect(confirmed.status).toBe(409);
        for (const body of [{}, { verdict: "maybe" }, { verdict: "agree", extra: 1 }, { verdict: "agree", note: 5 }, { verdict: "disagree", note: "x".repeat(1001) }]) {
            expect((await verdict(MENTOR, F2, body)).status).toBe(400);
        }
        expect(row("training_verification_findings", F1).mentor_verdict).toBeNull();
    });

    it("closes the pupil's decision on that finding (409) and leaves the others open", async () => {
        await verdict(MENTOR, F2, { verdict: "agree" });
        const locked = await as(PUPIL).put(`/training/verification/${KIND_OPEN}/findings/2`).send({ decision: "correct" });
        expect(locked.status).toBe(409);
        const open = await as(PUPIL).put(`/training/verification/${KIND_OPEN}/findings/1`).send({ decision: "other" });
        expect(open.status).toBe(200);
    });
});

describe("«Por revisar»: a disagree keeps the work until it is marked reviewed", () => {
    beforeEach(seed);
    const openWork = async () => (await works()).works.find((w) => w.chat_id === OPEN_CHAT)!.verification!;

    it("cannot be marked while dismissals have no verdict", async () => {
        const res = await mark(MENTOR, OPEN_CHAT);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("training_findings_pending");
        expect((await openWork()).reviewed_at).toBeNull();
    });

    it("with every dismissal «Bien descartado» the work leaves the list without a mark", async () => {
        await verdict(MENTOR, F2, { verdict: "agree" });
        await verdict(MENTOR, F3, { verdict: "agree" });
        const summary = await openWork();
        expect(summary).toMatchObject({ dismissed_pending: 0, mistakes: 0 });
        // Still «LiTT proponía criterio»: the mark closes that.
        expect(summary.needs_mentor).toBe(true);
        expect((await mark(MENTOR, OPEN_CHAT)).status).toBe(204);
        expect(await openWork()).toMatchObject({ needs_mentor: false });
    });

    it("a «Sí era error» stays pending after the other verdicts, until the mentor marks it reviewed", async () => {
        row("training_turn_kinds", KIND_OPEN).proposed_kind = "verification";
        await verdict(MENTOR, F2, { verdict: "agree" });
        await verdict(MENTOR, F3, { verdict: "disagree" });
        expect(await openWork()).toMatchObject({ dismissed_pending: 0, mistakes: 1, needs_mentor: true, reviewed_at: null });
        const marked = await mark(MENTOR, OPEN_CHAT);
        expect(marked.status).toBe(204);
        expect(row("training_turn_kinds", KIND_OPEN)).toMatchObject({ mentor_reviewed_by: MENTOR });
        expect(typeof row("training_turn_kinds", KIND_OPEN).mentor_reviewed_at).toBe("string");
        expect(await openWork()).toMatchObject({ mistakes: 1, needs_mentor: false });
        expect(state.tables.audit_events.map((e) => e.action)).toContain("training.work_review_marked");
    });

    it("a «Sí era error» after the mark brings the work back", async () => {
        await verdict(MENTOR, F2, { verdict: "agree" });
        await verdict(MENTOR, F3, { verdict: "agree" });
        await mark(MENTOR, OPEN_CHAT);
        await verdict(MENTOR, F3, { verdict: "disagree" });
        expect(await openWork()).toMatchObject({ mistakes: 1, needs_mentor: true, reviewed_at: null });
    });

    it("marks only for the current mentor; the others get the 404 of every work route", async () => {
        const bodies: string[] = [];
        for (const user of [PUPIL, OLD_MENTOR, OWNER, ADMIN, MEMBER, OUTSIDER]) {
            const res = await mark(user, OPEN_CHAT);
            expect(res.status).toBe(404);
            bodies.push(JSON.stringify(res.body));
        }
        expect(new Set(bodies).size).toBe(1);
    });

    it("has nothing to mark in a work without notes, review or verification", async () => {
        state.tables.training_turn_kinds = [];
        expect((await mark(MENTOR, OPEN_CHAT)).status).toBe(404);
    });
});

describe("the toggle «Puede marcar tareas de revisión y consultas»", () => {
    beforeEach(seed);
    const put = (user: string, body: unknown) => as(user).put(`${base}/verification-allowed`).send(body as object);

    it("the current mentor turns it off and on, with one audit row of ids only", async () => {
        const off = await put(MENTOR, { allowed: false });
        expect(off.status).toBe(200);
        expect(off.body).toEqual({ verification_allowed: false });
        expect(state.tables.training_pupils[0].verification_allowed).toBe(false);
        expect((await works()).verification_allowed).toBe(false);
        await put(MENTOR, { allowed: false });
        expect(state.tables.audit_events).toHaveLength(1);
        expect(state.tables.audit_events[0]).toMatchObject({ action: "training.verification_allowed_set", org_id: ORG });
        expect(Object.keys(state.tables.audit_events[0].detail as object).sort()).toEqual(["allowed", "org_id", "target_user_id"]);
        expect((await put(MENTOR, { allowed: true })).body).toEqual({ verification_allowed: true });
    });

    it("nobody else may, and a bad body is a 400", async () => {
        const bodies: string[] = [];
        for (const user of [PUPIL, OLD_MENTOR, OWNER, ADMIN, MEMBER, OUTSIDER]) {
            const res = await put(user, { allowed: false });
            expect(res.status).toBe(404);
            bodies.push(JSON.stringify(res.body));
        }
        expect(new Set(bodies).size).toBe(1);
        expect(state.tables.training_pupils[0].verification_allowed).toBe(true);
        for (const body of [{}, { allowed: "no" }, { allowed: true, x: 1 }]) expect((await put(MENTOR, body)).status).toBe(400);
    });
});

describe("the routers", () => {
    it("export the verdict and the toggle with one route each, and the works router adds the findings", () => {
        const paths = (router: unknown) =>
            (router as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack
                .filter((layer) => layer.route)
                .flatMap((layer) => Object.keys(layer.route!.methods).map((m) => `${m.toUpperCase()} ${layer.route!.path}`));
        expect(paths(pupilFindingsRouter)).toEqual(["PUT /:findingId/verdict"]);
        expect(paths(pupilVerificationAllowedRouter)).toEqual(["PUT /"]);
        expect(paths(pupilWorksRouter)).toContain("GET /:surface/:chatId/findings");
    });
});
