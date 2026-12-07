// «Pistas sin turno» (docs/training.md, "Hints without a turn"): a hint asked
// from the card writes no chat message and no turn. The server counts it as a
// rung of the same 3-hint ladder, from the same notes the hint turn writes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS } from "../../lib/training";
import { ladderOf, loadLadderNotes, UNVERIFIED_LEGAL_FOOTER } from "../../lib/trainingHint";
import { askTrainingHint, TRAINING_HINT_QUESTION_REQUIRED_CODE, type HintDeps } from "./trainingHint.service";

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
    });
    return state;
}

const complete = vi.fn(async (_p: unknown) => "Piensa en la figura de la rescisión y en qué preguntas te harías.");
const deps: HintDeps = {
    route: async () => ({ ok: true, data: { model: "m", apiKeys: {} as never, resolved: {} as never } }),
    complete: (p) => complete(p),
    open: async () => ({ open: true, projectId: PROJECT }),
    egress: async () => {},
};
const ask = (db: ReturnType<typeof world>["db"], body: Record<string, unknown>, actor = PUPIL) =>
    askTrainingHint(db, { actorId: actor, actorEmail: null, body }, deps);

beforeEach(() => complete.mockClear());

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
