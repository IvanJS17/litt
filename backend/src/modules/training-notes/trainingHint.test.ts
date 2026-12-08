// «Pistas sin turno» (docs/training.md, "Hints without a turn"): a hint asked
// from the card writes no chat message and no turn. The server counts it as a
// rung of the same 3-hint ladder, from the same notes the hint turn writes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS } from "../../lib/training";
import { ladderOf, loadLadderNotes, UNVERIFIED_LEGAL_FOOTER } from "../../lib/trainingHint";
import { ok } from "../../lib/serviceResult";
import { askTrainingHint, defaultHintDeps, listCardHints, TRAINING_HINT_QUESTION_REQUIRED_CODE, type HintDeps } from "./trainingHint";

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const PUPIL = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const GOOD = "a".repeat(TRAINING_ATTEMPT_MIN_CHARS + 5);
const QUESTION = "¿Procede la rescisión por falta de pago de la renta de octubre?";

function world(over: { stage?: string; chatUser?: string; pass?: boolean; notes?: Record<string, unknown>[] } = {}) {
    const state = memoryDb({
        training_stages: [{ org_id: ORG, trainee_user_id: PUPIL, practice: null, stage: over.stage ?? "pasante", level: 1 }],
        training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, verification_allowed: true }],
        training_urgency_passes: over.pass
            ? [{ org_id: ORG, trainee_user_id: PUPIL, project_id: PROJECT, starts_at: "2020-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z", revoked_at: null }]
            : [],
        organizations: [{ id: ORG, kind: "team", deleted_at: null }],
        projects: [{ id: PROJECT, practice: null, org_id: ORG }],
        chats: [{ id: CHAT, user_id: over.chatUser ?? PUPIL, project_id: PROJECT, org_id: ORG, model: "m", model_provider: "claude", credential_ref: "user:k" }],
        training_turn_notes: over.notes ?? [],
        chat_messages: [],
    }, {}, { unique: { training_turn_notes: ["chat_id", "hint_after", "step"] } });
    return state;
}

const complete = vi.fn(async (_p: unknown) => "Piensa en la figura de la rescisión y en qué preguntas te harías.");
const deps: HintDeps = {
    route: async () => ({ ok: true, data: { model: "m", apiKeys: {} as never, resolved: {} as never } }),
    complete: (p) => complete(p),
    open: async () => ({ open: true, projectId: PROJECT }),
    egress: async () => {},
    // The chat of a first question: the tests make the row the real start makes (a pinned chat of the pupil).
    start: async (db, { surface }) => {
        const { data } = await db
            .from("chats")
            .insert({ user_id: PUPIL, project_id: PROJECT, org_id: ORG, model: "m", model_provider: "claude", credential_ref: "user:k" })
            .select("id")
            .single();
        return ok({ surface: surface === "word" ? "word" : "chat", chatId: (data as { id: string }).id, model: "m" });
    },
    discard: defaultHintDeps.discard,
};
const ask = (db: ReturnType<typeof world>["db"], body: Record<string, unknown>, actor = PUPIL) =>
    askTrainingHint(db, { actorId: actor, actorEmail: null, body }, deps);

beforeEach(() => {
    complete.mockClear();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a hint without a turn", () => {
    it("answers the hint of the first rung and writes a note, never a chat message", async () => {
        const res = await ask(world().db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(res).toMatchObject({ ok: true, data: { step: 1, next_hint_level: 2 } });
        expect((res as { data: { text: string } }).data.text).toContain("rescisión");
    });

    it("counts toward the 3-hint limit of the same ladder, and the fourth is refused with the hint code", async () => {
        const state = world();
        const steps: unknown[] = [];
        for (let i = 0; i < 3; i += 1) steps.push((await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).ok ? i + 1 : 0);
        expect(steps).toEqual([1, 2, 3]);
        const fourth = await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(fourth).toMatchObject({ ok: false, code: "training_hint_limit_reached" });
        expect(complete).toHaveBeenCalledTimes(3);
        const loaded = await loadLadderNotes(state.db, { userId: PUPIL, chat: { surface: "chat", chatId: CHAT } });
        expect(loaded.ok && ladderOf(loaded.notes).hint).toBeNull();
    });

    it("leaves a note with mode hint and the rung, as a hint turn does, and no turn", async () => {
        const state = world();
        await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(state.tables.chat_messages).toEqual([]);
        expect(state.tables.training_turn_notes).toHaveLength(1);
        expect(state.tables.training_turn_notes[0]).toMatchObject({ mode: "hint", step: 1, trainee_user_id: PUPIL, chat_id: CHAT, contrast_status: "skipped", attempt: GOOD });
    });

    it("counts on top of the hint turns the chat already holds", async () => {
        const state = world({ notes: [{ id: "n1", org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, message_id: "m1", attempt: GOOD, mode: "hint", step: 1, contrast_status: "skipped", created_at: "2026-12-07T10:00:00Z" }] });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 2 } });
    });

    it("needs the position (own words, 60 characters) and the question", async () => {
        const state = world();
        expect(await ask(state.db, { chat_id: CHAT, question: QUESTION })).toMatchObject({ ok: false, code: "training_attempt_required" });
        expect(await ask(state.db, { chat_id: CHAT, attempt: "corto", question: QUESTION })).toMatchObject({ ok: false });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD })).toMatchObject({ ok: false, code: TRAINING_HINT_QUESTION_REQUIRED_CODE });
        expect(complete).not.toHaveBeenCalled();
    });

    it("is for a pasante's own chat only", async () => {
        expect(await ask(world().db, { chat_id: CHAT, attempt: GOOD, question: QUESTION }, OTHER)).toMatchObject({ ok: false, kind: "not_found" });
        expect(await ask(world({ chatUser: OTHER }).db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, kind: "not_found" });
        expect(await ask(world().db, { chat_id: "nope", attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("is not for a junior, nor under an urgency pass", async () => {
        expect(await ask(world({ stage: "junior" }).db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, code: "training_mode_not_allowed" });
        expect(await ask(world({ pass: true }).db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, code: "training_mode_not_allowed" });
        expect(complete).not.toHaveBeenCalled();
    });

    it("does not spend a rung when the model fails, and says so calmly", async () => {
        const state = world();
        complete.mockRejectedValueOnce(new Error("boom"));
        const failed = await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(failed).toMatchObject({ ok: false, code: "training_hint_unavailable" });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 1 } });
    });

    it("marks a law the hint names as unverified, as the hint turn does", async () => {
        complete.mockResolvedValueOnce("Mira el artículo 2108 del Código Civil Federal.");
        const res = await ask(world().db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect((res as { data: { text: string } }).data.text).toContain(UNVERIFIED_LEGAL_FOOTER);
    });

    it("asks the model with the rung's own text and the position and question fenced as content", async () => {
        await ask(world().db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        const call = complete.mock.calls[0][0] as { systemPrompt: string; user: string };
        expect(call.systemPrompt).toContain("Escalón 1, enfoque");
        expect(call.user).toContain(QUESTION);
        expect(call.user).toContain(GOOD);
    });
});

// The ladder is not atomic by reading: the rung is reserved (a unique row per
// chat, ladder and step) before the model is called, as a hint turn's pending
// note is, so concurrent asks cannot all take the same rung.
describe("the 3-hint limit under concurrency", () => {
    it("accepts exactly the remaining rungs out of four at once, calls the model only for those, and refuses the rest with the limit code", async () => {
        const state = world();
        complete.mockImplementation(async () => {
            await sleep(20);
            return "Una pista.";
        });
        const results = await Promise.all([1, 2, 3, 4].map(() => ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })));
        const accepted = results.filter((r) => r.ok);
        expect(accepted.map((r) => (r as { data: { step: number } }).data.step).sort()).toEqual([1, 2, 3]);
        expect(results.filter((r) => !r.ok)).toEqual([expect.objectContaining({ code: "training_hint_limit_reached" })]);
        expect(complete).toHaveBeenCalledTimes(3);
        expect(state.tables.training_turn_notes).toHaveLength(3);
        complete.mockReset();
        complete.mockResolvedValue("Piensa en la figura de la rescisión.");
    });

    it("with two rungs already used, two of four at once get the last rung or the limit", async () => {
        const state = world({
            notes: [1, 2].map((step) => ({ id: `n${step}`, org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, message_id: `m${step}`, attempt: GOOD, mode: "hint", step, contrast_status: "skipped", created_at: `2026-12-07T10:0${step}:00Z` })),
        });
        const results = await Promise.all([1, 2].map(() => ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })));
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        expect(results.filter((r) => !r.ok)).toEqual([expect.objectContaining({ code: "training_hint_limit_reached" })]);
    });

    it("releases the rung when the model fails: nothing is spent and the next ask takes it", async () => {
        const state = world();
        complete.mockRejectedValueOnce(new Error("boom"));
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, code: "training_hint_unavailable" });
        expect(state.tables.training_turn_notes).toEqual([]);
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 1 } });
    });

    it("releases the rung when the route cannot be used, before any model call", async () => {
        const state = world();
        const failing: HintDeps = { ...deps, route: async () => ({ ok: false, kind: "conflict", message: "x", code: "training_hint_unavailable" } as never) };
        expect(await askTrainingHint(state.db, { actorId: PUPIL, actorEmail: null, body: { chat_id: CHAT, attempt: GOOD, question: QUESTION } }, failing)).toMatchObject({ ok: false });
        expect(state.tables.training_turn_notes).toEqual([]);
        expect(complete).not.toHaveBeenCalled();
    });

    it("starts a new ladder after another kind of turn, with the same rungs free again", async () => {
        const state = world();
        for (let i = 0; i < 3; i += 1) await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        state.tables.training_turn_notes.push({ id: "full", org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, message_id: "mf", attempt: GOOD, mode: null, step: null, contrast_status: "ready", created_at: new Date(Date.now() + 1000).toISOString() });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 1 } });
    });

    it("gives up with the limit code when the rung stays taken however often it counts again", async () => {
        const note = (id: string, over: Record<string, unknown>) => ({ id, org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, attempt: GOOD, mode: null, step: 1, contrast_status: "ready", message_id: id, ...over });
        const state = world({ notes: [note("old", { hint_after: "newest", created_at: "2026-12-07T09:00:00Z" }), note("newest", { hint_after: null, created_at: "2026-12-07T10:00:00Z" })] });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, code: "training_hint_limit_reached" });
        expect(complete).not.toHaveBeenCalled();
    });

    // A released reservation below a rung that exists leaves a gap: the next ask
    // takes the lowest FREE rung, and the limit is the count of rungs, never the highest.
    const failOn = (rung: number) =>
        complete.mockImplementation(async (params: unknown) => {
            await sleep(10);
            if ((params as { systemPrompt: string }).systemPrompt.includes(`Escalón ${rung},`)) throw new Error("boom");
            return `Pista ${rung}.`;
        });
    const steps = (state: ReturnType<typeof world>) => state.tables.training_turn_notes.map((n) => n.step as number).sort();
    const okSteps = (rs: unknown[]) => rs.flatMap((r) => ((r as { ok: boolean }).ok ? [(r as { data: { step: number } }).data.step] : [])).sort();

    it("2 at once, the one on rung 1 fails: the next ask takes rung 1, and three are delivered in all", async () => {
        const state = world();
        failOn(1);
        const first = await Promise.all([1, 2].map(() => ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })));
        expect(okSteps(first)).toEqual([2]);
        expect(steps(state)).toEqual([2]);
        complete.mockReset();
        complete.mockResolvedValue("Una pista.");
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 1, next_hint_level: 3 } });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 3, next_hint_level: null } });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, code: "training_hint_limit_reached" });
        expect(steps(state)).toEqual([1, 2, 3]);
    });

    it("3 at once, the one on rung 2 fails: [1,3] stay, the next ask takes rung 2, then the limit", async () => {
        const state = world();
        failOn(2);
        const first = await Promise.all([1, 2, 3].map(() => ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })));
        expect(okSteps(first)).toEqual([1, 3]);
        expect(steps(state)).toEqual([1, 3]);
        complete.mockReset();
        complete.mockResolvedValue("Una pista.");
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: true, data: { step: 2, next_hint_level: null } });
        expect(await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })).toMatchObject({ ok: false, code: "training_hint_limit_reached" });
        expect(steps(state)).toEqual([1, 2, 3]);
    });

    it("a route failure on the first of two at once leaves the same gap and the next ask fills it", async () => {
        const state = world();
        let calls = 0;
        const flaky: HintDeps = { ...deps, route: async () => (calls++ === 0 ? ({ ok: false, kind: "conflict", message: "x", code: "training_hint_unavailable" } as never) : deps.route(state.db, { userId: PUPIL, orgId: ORG, row: {} })) };
        const run = () => askTrainingHint(state.db, { actorId: PUPIL, actorEmail: null, body: { chat_id: CHAT, attempt: GOOD, question: QUESTION } }, flaky);
        const first = await Promise.all([run(), run()]);
        expect(okSteps(first)).toHaveLength(1);
        expect(await run()).toMatchObject({ ok: true });
        expect(steps(state)).toHaveLength(2);
        expect(await run()).toMatchObject({ ok: true });
        expect(await run()).toMatchObject({ ok: false, code: "training_hint_limit_reached" });
        expect(steps(state)).toEqual([1, 2, 3]);
    });

    it("never delivers more than three, whatever fails: 6 at once with the rung-2 ask failing, then more asks", async () => {
        const state = world();
        failOn(2);
        await Promise.all([1, 2, 3, 4, 5, 6].map(() => ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION })));
        complete.mockReset();
        complete.mockResolvedValue("Una pista.");
        for (let i = 0; i < 4; i += 1) await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(steps(state)).toEqual([1, 2, 3]);
    });
});

// The first question of a chat that does not exist yet: the hint is still no
// turn and still one rung of the ladder. The server makes the (empty, pinned)
// chat the ladder is counted on and returns its id, so the first question is
// sent into it. A hint that fails leaves no chat and no rung.
describe("a hint on the first question, before the chat exists", () => {
    const FIRST = { surface: "chat", project_id: PROJECT, model: "m", attempt: GOOD, question: QUESTION };
    const chatsOf = (state: ReturnType<typeof world>) => state.tables.chats.filter((c) => c.id !== CHAT);

    it("makes the chat, gives rung 1 on it and returns its id, writing no message", async () => {
        const state = world();
        const res = await ask(state.db, FIRST);
        expect(res).toMatchObject({ ok: true, data: { step: 1, next_hint_level: 2, model: "m" } });
        const made = chatsOf(state);
        expect(made).toHaveLength(1);
        expect((res as { data: { chat_id: string } }).data.chat_id).toBe(made[0].id);
        expect(state.tables.training_turn_notes[0]).toMatchObject({ chat_id: made[0].id, mode: "hint", step: 1, trainee_user_id: PUPIL });
        expect(state.tables.chat_messages).toEqual([]);
    });

    it("keeps one ladder on that chat: the next hint names it and takes rung 2, and the fourth is refused", async () => {
        const state = world();
        const first = (await ask(state.db, FIRST)) as { data: { chat_id: string } };
        const again = { chat_id: first.data.chat_id, attempt: GOOD, question: QUESTION };
        expect(await ask(state.db, again)).toMatchObject({ ok: true, data: { step: 2 } });
        expect(await ask(state.db, again)).toMatchObject({ ok: true, data: { step: 3 } });
        expect(await ask(state.db, again)).toMatchObject({ ok: false, code: "training_hint_limit_reached" });
        expect(chatsOf(state)).toHaveLength(1);
    });

    it("leaves no chat and no rung when the model fails", async () => {
        const state = world();
        complete.mockRejectedValueOnce(new Error("boom"));
        expect(await ask(state.db, FIRST)).toMatchObject({ ok: false, code: "training_hint_unavailable" });
        expect(chatsOf(state)).toEqual([]);
        expect(state.tables.training_turn_notes).toEqual([]);
    });

    it("leaves no chat when it is refused (a junior, a missing position, no question), and calls no model", async () => {
        const junior = world({ stage: "junior" });
        expect(await ask(junior.db, FIRST)).toMatchObject({ ok: false, code: "training_mode_not_allowed" });
        expect(chatsOf(junior)).toEqual([]);
        const state = world();
        expect(await ask(state.db, { ...FIRST, attempt: "corto" })).toMatchObject({ ok: false });
        expect(await ask(state.db, { ...FIRST, question: "" })).toMatchObject({ ok: false, code: TRAINING_HINT_QUESTION_REQUIRED_CODE });
        expect(chatsOf(state)).toEqual([]);
        expect(complete).not.toHaveBeenCalled();
    });

    it("says nothing and makes nothing when the chat cannot be started (no key, a matter the pupil cannot open)", async () => {
        const state = world();
        const blocked: HintDeps = { ...deps, start: async () => ({ ok: false, kind: "conflict", detail: "sin llave", code: "chat_route_credential_required" }) };
        const res = await askTrainingHint(state.db, { actorId: PUPIL, actorEmail: null, body: FIRST }, blocked);
        expect(res).toMatchObject({ ok: false, code: "chat_route_credential_required" });
        expect(complete).not.toHaveBeenCalled();
        expect(state.tables.training_turn_notes).toEqual([]);
    });

    it("does not let a chat id of somebody else's be taken for the first question", async () => {
        expect(await ask(world({ chatUser: OTHER }).db, { ...FIRST, chat_id: CHAT })).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("answers 404 for a first question on a surface the server does not start chats for", async () => {
        expect(await ask(world().db, { ...FIRST, surface: "elsewhere" })).toMatchObject({ ok: false, kind: "not_found" });
    });
});

describe("the hints a card already gave, read again after a reload", () => {
    const list = (db: ReturnType<typeof world>["db"], chatId = CHAT, actor = PUPIL) =>
        listCardHints(db, { actorId: actor, actorEmail: null, chatId }, deps);

    it("returns the given rungs in order with their text, and the rung that comes next", async () => {
        const state = world();
        const first = await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        const res = await list(state.db);
        expect(res).toMatchObject({ ok: true, data: { next_hint_level: 3 } });
        const hints = (res as { data: { hints: { step: number; text: string }[] } }).data.hints;
        expect(hints.map((h) => h.step)).toEqual([1, 2]);
        expect(hints[0].text).toBe((first as { data: { text: string } }).data.text);
    });

    it("says there is no next rung once the three were given", async () => {
        const state = world();
        for (let i = 0; i < 3; i += 1) await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(await list(state.db)).toMatchObject({ ok: true, data: { next_hint_level: null } });
    });

    it("lists none after another turn closed the ladder (a stance or an answer starts it over)", async () => {
        const state = world();
        await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        state.tables.training_turn_notes.push({ id: "t1", org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, message_id: "m9", attempt: GOOD, mode: null, step: null, contrast_status: "ready", created_at: "2999-01-01T00:00:00Z" });
        expect(await list(state.db)).toMatchObject({ ok: true, data: { hints: [] } });
    });

    it("leaves out a rung reserved but still being written (no text yet)", async () => {
        const state = world({ notes: [{ id: "n1", org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, message_id: "m1", attempt: GOOD, mode: "hint", step: 1, contrast_status: "skipped", hint_text: null, created_at: "2026-12-07T10:00:00Z" }] });
        expect(await list(state.db)).toMatchObject({ ok: true, data: { hints: [], next_hint_level: 2 } });
    });

    it("is the pupil's own: another person's chat is not found", async () => {
        const state = world();
        await ask(state.db, { chat_id: CHAT, attempt: GOOD, question: QUESTION });
        expect(await list(state.db, CHAT, OTHER)).toMatchObject({ ok: false, kind: "not_found" });
        expect(await list(world({ chatUser: OTHER }).db)).toMatchObject({ ok: false, kind: "not_found" });
        expect(await list(state.db, "nope")).toMatchObject({ ok: false, kind: "not_found" });
    });
});
