import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// HTTP mapping and role matrix of the findings of a verification task («Tu postura»).
// The learning-data rule itself is PostgreSQL's (training_can_read_learning,
// covered in src/__tests__/sql/performance.litt-training-supervision.sql);
// here a stand-in answers it from the same tables, so the matrix below is
// the service's use of it: the person and the CURRENT mentor, nobody else.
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
    // The matter rule is asked for the whole list: the same answer as checkProjectAccess gives one by one.
    loadOpenableProjects: vi.fn(async (_db: unknown, userId: string, _email: unknown, ids: readonly string[]) =>
        new Map(ids.filter((projectId) => state.openable.has(projectId)).map((projectId) => [projectId, { orgId: null }])),
    ),
}));

import { app } from "../../app";
import { verificationRouter } from "../../modules/training-verification/trainingVerification.routes";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(10);
const PUPIL = id(1);
const MENTOR = id(2);
const OLD_MENTOR = id(3);
const OWNER = id(4);
const ADMIN = id(5);
const MEMBER = id(6);
const OUTSIDER = id(7);
const OPEN_CHAT = id(20);
const SECRET_CHAT = id(21);
const WORD_CHAT = id(22);
const OPEN_PROJECT = id(30);
const SECRET_PROJECT = id(31);
const ANSWER_OPEN = id(40);
const ANSWER_SECRET = id(41);
const ANSWER_WORD = id(42);
const KIND_OPEN = id(50);
const KIND_SECRET = id(51);
const KIND_WORD = id(52);

const CHAT_OF: Record<string, Record<string, string | null>> = {
    [KIND_OPEN]: { chat_id: OPEN_CHAT, word_chat_id: null, tabular_chat_id: null },
    [KIND_SECRET]: { chat_id: SECRET_CHAT, word_chat_id: null, tabular_chat_id: null },
    [KIND_WORD]: { chat_id: null, word_chat_id: WORD_CHAT, tabular_chat_id: null },
};

function seed() {
    const kind = (over: Record<string, unknown>) => ({
        org_id: ORG, trainee_user_id: PUPIL, kind: "verification", findings_status: "parsed",
        chat_id: null, word_chat_id: null, tabular_chat_id: null, ...over,
    });
    const finding = (turn: string, answer: string, ordinal: number, text: string) => ({
        id: id(100 + ordinal + Number(turn.slice(-2))), turn_kind_id: turn, org_id: ORG, trainee_user_id: PUPIL,
        ...CHAT_OF[turn],
        message_id: answer, ordinal, location: `Título ${ordinal}`, finding: text, source: "Estatutos",
        decision: null, note: null, decided_at: null, mentor_verdict: null, mentor_by: null, mentor_at: null, mentor_note: null,
    });
    state.tables = {
        org_members: [PUPIL, MENTOR, OLD_MENTOR, OWNER, ADMIN, MEMBER].map((user_id) => ({ org_id: ORG, user_id })),
        training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR }],
        chats: [
            { id: OPEN_CHAT, project_id: OPEN_PROJECT, title: "Revisión" },
            { id: SECRET_CHAT, project_id: SECRET_PROJECT, title: "Reservado" },
        ],
        word_chats: [{ id: WORD_CHAT, title: "Word" }],
        training_turn_kinds: [
            kind({ id: KIND_OPEN, chat_id: OPEN_CHAT, message_id: id(60) }),
            kind({ id: KIND_SECRET, chat_id: SECRET_CHAT, message_id: id(61) }),
            kind({ id: KIND_WORD, word_chat_id: WORD_CHAT, message_id: id(62) }),
        ],
        training_verification_findings: [
            finding(KIND_OPEN, ANSWER_OPEN, 1, "Dice RUTM850412HK3; el libro dice RUTM850421HK3."),
            finding(KIND_OPEN, ANSWER_OPEN, 2, "Dice «Clásula»."),
            finding(KIND_OPEN, ANSWER_OPEN, 3, "Serie B."),
            finding(KIND_SECRET, ANSWER_SECRET, 1, "Texto del asunto reservado."),
            finding(KIND_WORD, ANSWER_WORD, 1, "Hallazgo de Word."),
        ],
        audit_events: [],
    };
    state.openable = new Set([OPEN_PROJECT]);
}

const as = (user: string) => {
    state.actor = user;
    return request(app);
};
const put = (user: string, ordinal: number | string, body: unknown, turn = KIND_OPEN) =>
    as(user).put(`/training/verification/${turn}/findings/${ordinal}`).send(body as object);
const rowOf = (ordinal: number, turn = KIND_OPEN) =>
    state.tables.training_verification_findings.find((row) => row.turn_kind_id === turn && row.ordinal === ordinal)!;

/** Every route of the router, who may use it and what the others get. */
const MATRIX: { route: string; call: (user: string) => request.Test; allowed: string[] }[] = [
    { route: "GET /findings", call: (u) => as(u).get(`/training/verification/findings?answer_message_id=${ANSWER_OPEN}`), allowed: [PUPIL, MENTOR] },
    { route: "PUT /:turnKindId/findings/:ordinal", call: (u) => put(u, 1, { decision: "correct" }), allowed: [PUPIL] },
];

describe("the role matrix", () => {
    beforeEach(seed);

    it("covers every route of the router", () => {
        const routes = (verificationRouter as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack
            .filter((layer) => layer.route)
            .flatMap((layer) => Object.keys(layer.route!.methods).map((method) => `${method.toUpperCase()} ${layer.route!.path}`));
        expect(routes.sort()).toEqual(MATRIX.map((entry) => entry.route).sort());
    });

    for (const entry of MATRIX) {
        it(`${entry.route}: only ${entry.allowed.length === 1 ? "the person" : "the person and the current mentor"} is served`, async () => {
            const refused: string[] = [];
            for (const user of [PUPIL, MENTOR, OLD_MENTOR, OWNER, ADMIN, MEMBER, OUTSIDER]) {
                seed();
                const res = await entry.call(user);
                if (entry.allowed.includes(user)) {
                    expect(res.status, `status for ${user}`).toBe(200);
                } else {
                    expect(res.status, `status for ${user}`).toBe(404);
                    refused.push(JSON.stringify(res.body));
                }
            }
            // The same body whoever is refused: "not yours" and "not there" look alike.
            expect(new Set(refused).size).toBe(1);
        });
    }

    it("a mentor who writes changes nothing", async () => {
        const res = await put(MENTOR, 1, { decision: "correct" });
        expect(res.status).toBe(404);
        expect(rowOf(1).decision).toBeNull();
        expect(state.tables.audit_events).toHaveLength(0);
    });
});

describe("reading the findings", () => {
    beforeEach(seed);

    it("lists the findings of an answer in order, with the decisions, and never who the mentor was", async () => {
        Object.assign(rowOf(2), { decision: "not_error", note: "Era el formato", decided_at: "2026-12-05T10:00:00Z" });
        const res = await as(PUPIL).get(`/training/verification/findings?answer_message_id=${ANSWER_OPEN}`);
        expect(res.status).toBe(200);
        expect(res.body.turn_kind_id).toBe(KIND_OPEN);
        expect(res.body.findings.map((item: { ordinal: number }) => item.ordinal)).toEqual([1, 2, 3]);
        expect(res.body.findings[0]).toMatchObject({ where: "Título 1", finding: expect.stringContaining("RUTM850412HK3"), source: "Estatutos", decision: null, note: null });
        expect(res.body.findings[1]).toMatchObject({ decision: "not_error", note: "Era el formato" });
        expect(JSON.stringify(res.body)).not.toContain("mentor_by");
    });

    it("the current mentor reads them too", async () => {
        expect((await as(MENTOR).get(`/training/verification/findings?answer_message_id=${ANSWER_OPEN}`)).status).toBe(200);
    });

    it("withholds them once the reader cannot open the matter they came from (same 404)", async () => {
        const secret = await as(PUPIL).get(`/training/verification/findings?answer_message_id=${ANSWER_SECRET}`);
        const none = await as(PUPIL).get(`/training/verification/findings?answer_message_id=${id(99)}`);
        expect(secret.status).toBe(404);
        expect(none.status).toBe(404);
        expect(secret.body).toEqual(none.body);
        expect(JSON.stringify(secret.body)).not.toContain("reservado");
    });

    it("a mentor who cannot open the matter does not read them either", async () => {
        state.openable = new Set();
        expect((await as(MENTOR).get(`/training/verification/findings?answer_message_id=${ANSWER_OPEN}`)).status).toBe(404);
    });

    it("answers the same 404 for a malformed or missing id", async () => {
        const bodies = [
            await as(PUPIL).get("/training/verification/findings"),
            await as(PUPIL).get("/training/verification/findings?answer_message_id=x"),
            await as(PUPIL).get(`/training/verification/findings?answer_message_id=${id(98)}`),
        ];
        expect(bodies.map((res) => res.status)).toEqual([404, 404, 404]);
        expect(new Set(bodies.map((res) => JSON.stringify(res.body))).size).toBe(1);
    });

    it("serves a Word chat's findings the same way", async () => {
        const res = await as(PUPIL).get(`/training/verification/findings?answer_message_id=${ANSWER_WORD}`);
        expect(res.status).toBe(200);
        expect(res.body.findings[0].finding).toBe("Hallazgo de Word.");
    });
});

describe("deciding a finding", () => {
    beforeEach(seed);

    it.each(["correct", "not_error", "other"])("saves «%s» with the date, and writes one audit row with ids only", async (decision) => {
        const res = await put(PUPIL, 1, { decision });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ ordinal: 1, decision, note: null });
        expect(rowOf(1)).toMatchObject({ decision, note: null });
        expect(typeof rowOf(1).decided_at).toBe("string");
        const audit = state.tables.audit_events;
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({
            action: "training.finding_decided", surface: "organization", org_id: ORG, chat_id: OPEN_CHAT,
            detail: { org_id: ORG, target_user_id: PUPIL, turn_kind_id: KIND_OPEN, ordinal: 1 },
        });
        expect(Object.keys(audit[0].detail as object).sort()).toEqual(["ordinal", "org_id", "target_user_id", "turn_kind_id"]);
        expect(JSON.stringify(audit)).not.toContain("RUTM");
    });

    it("keeps the note trimmed, with «other» or any decision; an empty note clears it", async () => {
        const res = await put(PUPIL, 3, { decision: "other", note: "  La Serie B sí está prevista para el capital variable  " });
        expect(res.body).toMatchObject({ decision: "other", note: "La Serie B sí está prevista para el capital variable" });
        expect(JSON.stringify(state.tables.audit_events)).not.toContain("Serie");
        const cleared = await put(PUPIL, 3, { decision: "other", note: "   " });
        expect(cleared.body.note).toBeNull();
        expect(rowOf(3).note).toBeNull();
    });

    it("lets the person change their mind, and writes an audit row only when the decision changes", async () => {
        await put(PUPIL, 1, { decision: "correct" });
        await put(PUPIL, 1, { decision: "correct", note: "Lo comprobé en el libro" });
        expect(state.tables.audit_events).toHaveLength(1);
        const changed = await put(PUPIL, 1, { decision: "not_error" });
        expect(changed.body).toMatchObject({ decision: "not_error", note: null });
        expect(state.tables.audit_events).toHaveLength(2);
    });

    it("refuses what the server cannot take with its own code, and changes nothing", async () => {
        const bad = [
            {},
            { decision: "maybe" },
            { decision: 3 },
            { decision: "correct", note: 5 },
            { decision: "correct", note: "x".repeat(501) },
            { decision: "correct", extra: true },
            [],
        ];
        for (const body of bad) {
            const res = await put(PUPIL, 1, body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.body.code).toBe("training_finding_invalid");
        }
        expect(rowOf(1).decision).toBeNull();
        expect(state.tables.audit_events).toHaveLength(0);
        expect((await put(PUPIL, 1, { decision: "correct", note: "x".repeat(500) })).status).toBe(200);
    });

    it("answers 404 for an ordinal that is not there, is not a whole number, or another person's turn", async () => {
        const answers = [await put(PUPIL, 9, { decision: "correct" }), await put(PUPIL, "1.5", { decision: "correct" }), await put(PUPIL, "x", { decision: "correct" }), await put(PUPIL, 1, { decision: "correct" }, "x")];
        expect(answers.map((res) => res.status)).toEqual([404, 404, 404, 404]);
        state.tables.training_turn_kinds[0].trainee_user_id = MEMBER;
        state.tables.training_verification_findings.forEach((row) => (row.trainee_user_id = MEMBER));
        expect((await put(PUPIL, 1, { decision: "correct" })).status).toBe(404);
    });

    it("is 404 once the person can no longer open the matter the finding came from", async () => {
        const res = await put(PUPIL, 1, { decision: "correct" }, KIND_SECRET);
        expect(res.status).toBe(404);
        expect(rowOf(1, KIND_SECRET).decision).toBeNull();
    });

    it("decides a Word chat's finding the same way", async () => {
        expect((await put(PUPIL, 1, { decision: "other", note: "n" }, KIND_WORD)).status).toBe(200);
    });

    it("no longer changes once the mentor gave a verdict on it (409)", async () => {
        Object.assign(rowOf(2), { decision: "not_error", decided_at: "2026-12-05T10:00:00Z", mentor_verdict: "disagree", mentor_at: "2026-12-05T11:00:00Z" });
        const res = await put(PUPIL, 2, { decision: "correct" });
        expect(res.status).toBe(409);
        expect(rowOf(2).decision).toBe("not_error");
    });
});
