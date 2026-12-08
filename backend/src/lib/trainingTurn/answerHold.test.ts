import { describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../training";
import { beginTrainingTurn, recordTrainingNote, trainingEnginePlan, type TrainingSurface } from "./index";
import { createAnswerHold } from "./hold";

// «Mientras LiTT trabaja» (docs/training.md): a pasante who owes a stance may
// send the question alone. The server starts the answer, holds it, and lets
// it out only once the stance is stored.

const ORG = "00000000-0000-4000-8000-000000000010";
const PROJECT = "00000000-0000-4000-8000-000000000020";
const USER = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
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

function begin(db: ReturnType<typeof world>["db"], body: Record<string, unknown>, surface: TrainingSurface = "chat", persisted = true) {
    return beginTrainingTurn(db, {
        surface,
        userId: USER,
        scope: { orgId: ORG, projectId: PROJECT },
        body,
        message: { text: "¿Procede la rescisión?", fileCount: 0 },
        chatId: CHAT,
        persisted,
    });
}

describe("a turn that sends the question first", () => {
    it("holds the answer for a pasante who owes the stance, with no stance yet", async () => {
        const { db } = world();
        const turn = await begin(db, { attempt_later: true });
        expect(turn.ok && turn.plan).toMatchObject({ attemptOwed: true, attempt: null, confidence: null, holdAnswer: true });
    });

    it("never holds a turn that does not say so: the stance is still required, as before", async () => {
        const { db } = world();
        expect(await begin(db, {})).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await begin(db, { attempt_later: false })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await begin(db, { attempt_later: "yes" })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("takes the stance that comes with the question as before: nothing is held", async () => {
        const { db } = world();
        const turn = await begin(db, { attempt_later: true, attempt: GOOD, confidence: 2 });
        expect(turn.ok && turn.plan).toMatchObject({ attempt: GOOD, confidence: 2, holdAnswer: false });
    });

    it("keeps the length and mark rules for a stance that comes with it", async () => {
        const { db } = world();
        expect(await begin(db, { attempt_later: true, attempt: "corto", confidence: 2 })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("withholds what writes, asks or delegates, so nothing carries the answer out of the hold", async () => {
        const { db } = world();
        const turn = await begin(db, { attempt_later: true });
        if (!turn.ok) throw new Error(turn.code);
        expect(trainingEnginePlan(turn.plan)).toMatchObject({ allowDocumentMutation: false, includeAskInputs: false, noSubagents: true });
    });

    it("does not hold a turn that owes nothing: level 2 after the first question, a pass, a verification task, a junior", async () => {
        const later = world({ level: 2, notes: [{ org_id: ORG, trainee_user_id: USER, chat_id: CHAT, message_id: crypto.randomUUID(), attempt: GOOD, contrast_status: "ready" }] });
        expect((await begin(later.db, { attempt_later: true }))).toMatchObject({ ok: true, plan: { holdAnswer: false, attempt: null } });
        const pass = world({ pass: true });
        expect((await begin(pass.db, { attempt_later: true }))).toMatchObject({ ok: true, plan: { holdAnswer: false } });
        const check = world();
        expect((await begin(check.db, { attempt_later: true, message_kind: "verification" }))).toMatchObject({ ok: true, plan: { kind: "verification", holdAnswer: false } });
        const junior = world({ stage: "junior" });
        expect((await begin(junior.db, { attempt_later: true }))).toMatchObject({ ok: true, plan: { holdAnswer: false } });
    });

    it("holds nothing in a mode: a round turn builds on a stance that is already written", async () => {
        const { db } = world();
        expect(await begin(db, { attempt_later: true, training_mode: "counterpart" })).toMatchObject({ ok: false });
    });

    it("holds nothing where the server cannot keep the stance: Word", async () => {
        const { db } = world();
        expect(await begin(db, { attempt_later: true }, "word")).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await begin(db, { attempt_later: true }, "word", false)).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
    });

    it("leaves no note and a kind row that says the stance was owed and not given yet", async () => {
        const { db, tables } = world();
        const turn = await begin(db, { attempt_later: true });
        if (!turn.ok) throw new Error(turn.code);
        const recorded = await recordTrainingNote(db, { plan: turn.plan, userId: USER, chatId: CHAT, messageId: crypto.randomUUID() });
        expect(recorded).toEqual({ ok: true, note: null });
        expect(tables.training_turn_notes).toEqual([]);
        expect(tables.training_turn_kinds).toEqual([expect.objectContaining({ kind: "criterion", attempt_owed: true, attempt_given: false })]);
    });
});

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;

function hold(opts: { notes?: Row[]; kinds?: Row[]; signal?: AbortSignal } = {}) {
    const { db, tables } = memoryDb({ training_turn_notes: opts.notes ?? [], training_turn_kinds: opts.kinds ?? [] });
    const lines: string[] = [];
    const held = vi.fn();
    const messageId = "00000000-0000-4000-8000-0000000000aa";
    const h = createAnswerHold({
        db,
        userMessageId: messageId,
        write: (line) => {
            lines.push(line);
            return true;
        },
        signal: opts.signal ?? new AbortController().signal,
        held,
        pollMs: 5,
    });
    return { h, lines, tables, held, messageId };
}

describe("the answer hold", () => {
    it("lets the answer out, with no note, once the pupil says the turn was a review task", async () => {
        const { h, lines, messageId } = hold({ kinds: [{ message_id: "00000000-0000-4000-8000-0000000000aa", kind: "verification", attempt_owed: false }] });
        h.write(frame({ type: "content_delta", text: "LA RESPUESTA" }));
        expect(lines.join("")).not.toContain("LA RESPUESTA");
        expect(await h.awaitStance()).toBeNull();
        expect(h.released).toBe(true);
        expect(lines.join("")).toContain("LA RESPUESTA");
        expect(lines.join("")).toContain(`"state":"released","messageId":"${messageId}"`);
    });

    it("keeps holding while the turn still owes its stance as a judgment question", async () => {
        const controller = new AbortController();
        const { h } = hold({ kinds: [{ message_id: "00000000-0000-4000-8000-0000000000aa", kind: "criterion", attempt_owed: true }], signal: controller.signal });
        const waiting = h.awaitStance();
        setTimeout(() => controller.abort(), 30);
        expect(await waiting).toBeNull();
        expect(h.released).toBe(false);
    });

    it("lets the chat id and the title through and keeps every other frame", () => {
        const { h, lines } = hold();
        h.write(frame({ type: "chat_id", chatId: "c1" }));
        h.write(frame({ type: "content_delta", text: "LA RESPUESTA" }));
        h.write(frame({ type: "reasoning_delta", text: "pensando en la respuesta" }));
        h.write(frame({ type: "chat_title", chatId: "c1", title: "Rescisión" }));
        h.write("data: not json\n\n");
        h.write(": keep-alive\n\n");
        expect(lines.join("")).not.toContain("LA RESPUESTA");
        expect(lines.join("")).not.toContain("pensando");
        expect(lines.join("")).not.toContain("not json");
        expect(lines.map((line) => line.trim())).toEqual([
            `data: ${JSON.stringify({ type: "chat_id", chatId: "c1" })}`,
            `data: ${JSON.stringify({ type: "chat_title", chatId: "c1", title: "Rescisión" })}`,
            ": keep-alive",
        ]);
    });

    it("says it is preparing and, when the answer is made, that it is ready: neither carries a word of it", async () => {
        const { h, lines, tables, messageId } = hold();
        h.begin();
        h.write(frame({ type: "content_delta", text: "LA RESPUESTA" }));
        const waiting = h.awaitStance();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(lines.map((line) => JSON.parse(line.replace(/^data: /, "")))).toEqual([
            { type: "training_hold", state: "preparing", messageId },
            { type: "training_hold", state: "ready", messageId },
        ]);
        tables.training_turn_notes.push({ id: "n1", message_id: messageId, attempt: GOOD });
        await waiting;
    });

    it("lets the answer out only once the stance is stored, in the order it was made, and returns the note", async () => {
        const { h, lines, tables, messageId } = hold();
        h.write(frame({ type: "content_delta", text: "UNO " }));
        h.write(frame({ type: "content_delta", text: "DOS" }));
        const waiting = h.awaitStance();
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(lines.join("")).not.toContain("UNO");
        expect(h.released).toBe(false);
        tables.training_turn_notes.push({ id: "n1", message_id: messageId, attempt: GOOD });
        await expect(waiting).resolves.toEqual({ id: "n1", attempt: GOOD });
        expect(h.released).toBe(true);
        const text = lines.join("");
        expect(text.indexOf("UNO")).toBeGreaterThan(-1);
        expect(text.indexOf("UNO")).toBeLessThan(text.indexOf("DOS"));
        // What comes after the stance is not held.
        h.write(frame({ type: "content_delta", text: "TRES" }));
        expect(lines.join("")).toContain("TRES");
    });

    it("finds a stance that was stored before the answer was ready, at once", async () => {
        const { h, lines, messageId } = hold({ notes: [{ id: "n9", message_id: "00000000-0000-4000-8000-0000000000aa", attempt: GOOD }] });
        h.write(frame({ type: "content_delta", text: "RESPUESTA" }));
        await expect(h.awaitStance()).resolves.toEqual({ id: "n9", attempt: GOOD });
        expect(lines.join("")).toContain("RESPUESTA");
        expect(messageId).toBeTruthy();
    });

    it("keeps the answer for good when the turn is stopped before the stance: nothing is let out", async () => {
        const controller = new AbortController();
        const { h, lines } = hold({ signal: controller.signal });
        h.write(frame({ type: "content_delta", text: "LA RESPUESTA" }));
        const waiting = h.awaitStance();
        setTimeout(() => controller.abort(), 15);
        await expect(waiting).resolves.toBeNull();
        expect(h.released).toBe(false);
        expect(lines.join("")).not.toContain("LA RESPUESTA");
    });

    it("marks the run held while it waits and live again when the stance comes: nothing here keeps it alive", async () => {
        const { h, held, tables, messageId } = hold();
        const waiting = h.awaitStance();
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(held.mock.calls).toEqual([[true]]);
        tables.training_turn_notes.push({ id: "n1", message_id: messageId, attempt: GOOD });
        await waiting;
        expect(held.mock.calls).toEqual([[true], [false]]);
    });

    it("finds a stance that arrives after several polls", async () => {
        const { db, tables } = memoryDb({ training_turn_notes: [] });
        const lines: string[] = [];
        const messageId = "00000000-0000-4000-8000-0000000000aa";
        const h = createAnswerHold({ db, userMessageId: messageId, write: (l) => (lines.push(l), true), signal: new AbortController().signal, held: () => {}, pollMs: 5 });
        h.write(frame({ type: "content_delta", text: "RESPUESTA" }));
        const waiting = h.awaitStance();
        await new Promise((resolve) => setTimeout(resolve, 12));
        tables.training_turn_notes.push({ id: "n1", message_id: messageId, attempt: GOOD });
        await expect(waiting).resolves.toMatchObject({ id: "n1" });
    });
});
