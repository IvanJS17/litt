import { describe, expect, it } from "vitest";
import { memoryDb, type Row } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../training";
import { TRAINING_CONFIDENCE_REQUIRED_CODE } from "./confidence";
import { beginTrainingTurn, recordTrainingNote, type TrainingSurface } from "./index";

// Per-practice levels (docs/training.md, «Levels»): at level 1 every criterion
// question owes the approach; at level 2 only the first criterion question of
// a chat does, and the later ones leave it voluntary.

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const USER = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const OTHER_CHAT = "00000000-0000-4000-8000-0000000000c2";
const GOOD = "a".repeat(TRAINING_ATTEMPT_MIN_CHARS + 20);

function world(opts: { level?: number; notes?: Row[]; pass?: boolean; stage?: string } = {}) {
    const now = Date.now();
    return memoryDb({
        training_stages: [{ org_id: ORG, trainee_user_id: USER, practice: null, stage: opts.stage ?? "pasante", level: opts.level ?? 1 }],
        training_pupils: [{ org_id: ORG, trainee_user_id: USER, verification_allowed: true }],
        organizations: [{ id: ORG, kind: "team", deleted_at: null }],
        projects: [{ id: PROJECT, practice: null }],
        matters: [],
        training_urgency_passes: opts.pass
            ? [{ org_id: ORG, trainee_user_id: USER, project_id: PROJECT, starts_at: new Date(now - 60_000).toISOString(), expires_at: new Date(now + 3_600_000).toISOString(), revoked_at: null }]
            : [],
        training_turn_notes: opts.notes ?? [],
        training_turn_kinds: [],
    });
}

const note = (over: Row = {}): Row => ({ org_id: ORG, trainee_user_id: USER, chat_id: CHAT, message_id: crypto.randomUUID(), attempt: GOOD, contrast_status: "ready", ...over });

function begin(
    db: ReturnType<typeof world>["db"],
    body: Record<string, unknown>,
    over: { surface?: TrainingSurface; chatId?: string | null; persisted?: boolean; priorUserTurns?: number } = {},
) {
    return beginTrainingTurn(db, {
        surface: over.surface ?? "chat",
        userId: USER,
        scope: { orgId: ORG, projectId: PROJECT },
        body,
        message: { text: "¿Procede la rescisión?", fileCount: 0, priorUserTurns: over.priorUserTurns },
        chatId: over.chatId === undefined ? CHAT : over.chatId,
        persisted: over.persisted,
    });
}

describe("level 1: every criterion question owes the approach", () => {
    it("asks for it even when the chat already holds one", async () => {
        const { db } = world({ level: 1, notes: [note()] });
        expect(await begin(db, {})).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const given = await begin(db, { attempt: GOOD, confidence: 2 });
        expect(given.ok && given.plan).toMatchObject({ level: 1, attemptOwed: true, attempt: GOOD });
    });
});

describe("level 2", () => {
    it("owes the approach on the first criterion question of a new chat", async () => {
        const { db } = world({ level: 2 });
        expect(await begin(db, {}, { chatId: null })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const given = await begin(db, { attempt: GOOD, confidence: 2 }, { chatId: null });
        expect(given.ok && given.plan).toMatchObject({ level: 2, attemptOwed: true, attempt: GOOD, kind: "criterion" });
    });

    it("owes it on a saved chat that holds no approach yet", async () => {
        // Another chat's note, and another person's note in this one, do not count.
        const { db } = world({ level: 2, notes: [note({ chat_id: OTHER_CHAT }), note({ trainee_user_id: "someone-else" })] });
        expect(await begin(db, {})).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("does not owe it once the chat holds one: no approach, no mark", async () => {
        const { db } = world({ level: 2, notes: [note()] });
        const turn = await begin(db, {});
        expect(turn.ok && turn.plan).toMatchObject({ level: 2, kind: "criterion", attemptOwed: false, attempt: null, confidence: null });
    });

    it("reads the chat's notes on each surface's own column", async () => {
        for (const [surface, column] of [["word", "word_chat_id"], ["tabular", "tabular_chat_id"]] as const) {
            const { db } = world({ level: 2, notes: [note({ chat_id: null, [column]: CHAT })] });
            const turn = await begin(db, {}, { surface });
            expect(turn.ok && turn.plan, surface).toMatchObject({ attemptOwed: false, attempt: null });
        }
    });

    it("accepts the approach as voluntary: validated, kept, and with its mark", async () => {
        const { db } = world({ level: 2, notes: [note()] });
        const voluntary = await begin(db, { attempt: `  ${GOOD}  `, confidence: 3 });
        expect(voluntary.ok && voluntary.plan).toMatchObject({ attemptOwed: false, attempt: GOOD, confidence: 3 });
        // A voluntary approach is held to the same rules as an owed one.
        expect(await begin(db, { attempt: "muy corto" })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await begin(db, { attempt: GOOD })).toMatchObject({ ok: false, code: TRAINING_CONFIDENCE_REQUIRED_CODE });
    });

    it("an empty attempt field is no attempt", async () => {
        const { db } = world({ level: 2, notes: [note()] });
        const turn = await begin(db, { attempt: "   " });
        expect(turn.ok && turn.plan).toMatchObject({ attempt: null });
    });

    it("leaves a voluntary approach a note and a kind row that says it was given, not owed", async () => {
        const { db, tables } = world({ level: 2, notes: [note()] });
        const begun = await begin(db, { attempt: GOOD, confidence: 3 });
        if (!begun.ok) throw new Error(begun.code);
        const recorded = await recordTrainingNote(db, { plan: begun.plan, userId: USER, chatId: CHAT, messageId: crypto.randomUUID() });
        expect(recorded.ok && recorded.note).toBeTruthy();
        expect(tables.training_turn_kinds).toEqual([
            expect.objectContaining({ kind: "criterion", level: 2, attempt_owed: false, attempt_given: true }),
        ]);
    });

    it("a verification task owes nothing, at either level", async () => {
        const { db } = world({ level: 2 });
        const turn = await begin(db, { message_kind: "verification" }, { chatId: null });
        expect(turn.ok && turn.plan).toMatchObject({ kind: "verification", level: 2, attemptOwed: false });
    });

    it("an urgency pass still lifts everything, and does not make an approach voluntary", async () => {
        const { db } = world({ level: 2, pass: true });
        const turn = await begin(db, { attempt: GOOD, confidence: 3 }, { chatId: null });
        expect(turn.ok && turn.plan).toMatchObject({ passActive: true, attemptOwed: false, attempt: null });
    });

    it("a junior has no level to speak of", async () => {
        const { db } = world({ level: 2, stage: "junior" });
        const turn = await begin(db, {});
        expect(turn.ok && turn.plan).toMatchObject({ stage: "junior", level: 1, attempt: null });
    });

    it("a chat the server keeps no notes of (Word on the device) owes it on the first turn of the body only", async () => {
        const { db } = world({ level: 2 });
        const first = await begin(db, {}, { surface: "word", chatId: null, persisted: false, priorUserTurns: 0 });
        expect(first).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const later = await begin(db, {}, { surface: "word", chatId: null, persisted: false, priorUserTurns: 2 });
        expect(later.ok && later.plan).toMatchObject({ level: 2, attemptOwed: false, attempt: null });
        // At level 1 the same later turn owes it.
        const level1 = world({ level: 1 });
        expect(await begin(level1.db, {}, { surface: "word", chatId: null, persisted: false, priorUserTurns: 2 })).toMatchObject({
            ok: false,
            code: TRAINING_ATTEMPT_REQUIRED_CODE,
        });
    });

    it("a mode turn with no new approach builds on the chat's own: the counterpart's round at level 2", async () => {
        const stance = "b".repeat(TRAINING_ATTEMPT_MIN_CHARS + 5);
        const { db } = world({ level: 2, notes: [note({ attempt: stance, mode: null, step: null })] });
        const round = await begin(db, { training_mode: "counterpart" });
        expect(round.ok && round.plan).toMatchObject({ mode: "counterpart", step: 1, attempt: stance, attemptOwed: false, attemptInherited: true });
        // The round is a note of its own, so the ladder counts it (the third round is the last).
        const hint = await begin(db, { training_mode: "hint" });
        expect(hint.ok && hint.plan).toMatchObject({ mode: "hint", step: 1, attempt: stance, confidence: null });
    });

    it("keeps the step and the ceiling when the stance is the chat's", async () => {
        const rounds = [1, 2, 3].map((step) => note({ mode: "counterpart", step, contrast_status: "skipped" }));
        const { db } = world({ level: 2, notes: [...rounds, note({ mode: null, step: null })] });
        expect(await begin(db, { training_mode: "counterpart" })).toMatchObject({ ok: false, code: "training_counterpart_rounds_done" });
        const two = world({ level: 2, notes: [note({ mode: "counterpart", step: 1, contrast_status: "skipped" }), note({ mode: null, step: null })] });
        const next = await begin(two.db, { training_mode: "counterpart" });
        expect(next.ok && next.plan).toMatchObject({ mode: "counterpart", step: 2 });
    });

    it("still refuses a mode with no approach when the chat holds none, or at level 1", async () => {
        const empty = world({ level: 2, notes: [] });
        expect(await begin(empty.db, { training_mode: "counterpart" })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        // Another chat's note is not this chat's stance.
        const other = world({ level: 2, notes: [note({ chat_id: OTHER_CHAT })] });
        expect(await begin(other.db, { training_mode: "counterpart" })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        const one = world({ level: 1, notes: [note()] });
        expect(await begin(one.db, { training_mode: "hint" })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        // A voluntary approach is still taken as before.
        const withNote = world({ level: 2, notes: [note()] });
        const hint = await begin(withNote.db, { attempt: GOOD, training_mode: "hint" });
        expect(hint.ok && hint.plan).toMatchObject({ mode: "hint", attempt: GOOD });
    });

});
