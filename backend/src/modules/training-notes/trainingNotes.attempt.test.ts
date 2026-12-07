import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../../lib/training";
import { TRAINING_CONFIDENCE_REQUIRED_CODE } from "../../lib/trainingTurn";
import { lostHeldQuestions, putTurnAttempt, putTurnKind, withLostHeldAnswers } from "./trainingNotes.service";

// PUT /training-notes/turns/:messageId/attempt («Mientras LiTT trabaja»): the
// pupil gives, after the question was sent, the stance the turn owed. Stored
// exactly as one sent with the question; the held answer is let out by the
// turn once it finds this note (lib/trainingTurn/hold.ts).

const { openable } = vi.hoisted(() => ({ openable: new Set<string>() }));
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    checkProjectAccess: vi.fn(async (projectId: string, userId: string) => ({ ok: openable.has(`${projectId}:${userId}`) })),
    loadOpenableProjects: vi.fn(async (_db: unknown, userId: string, _email: unknown, ids: readonly string[]) =>
        new Map(ids.filter((projectId) => openable.has(`${projectId}:${userId}`)).map((projectId) => [projectId, { orgId: null }])),
    ),
}));

const ORG = "00000000-0000-4000-8000-000000000010";
const PUPIL = "00000000-0000-4000-8000-000000000001";
const MENTOR = "00000000-0000-4000-8000-000000000002";
const OTHER = "00000000-0000-4000-8000-000000000004";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const TABULAR = "00000000-0000-4000-8000-0000000000c3";
const OWED = "00000000-0000-4000-8000-0000000000a1";
const NOT_OWED = "00000000-0000-4000-8000-0000000000a2";
const GIVEN = "00000000-0000-4000-8000-0000000000a3";
const IN_TABULAR = "00000000-0000-4000-8000-0000000000a4";
const STANCE = "Creo que procede la rescisión, porque la renta no se pagó y la cláusula quinta lo permite.";

const kind = (over: Record<string, unknown>) => ({
    org_id: ORG,
    trainee_user_id: PUPIL,
    chat_id: CHAT,
    kind: "criterion",
    level: 1,
    attempt_owed: true,
    attempt_given: false,
    ...over,
});

const setup = (verificationAllowed = true) =>
    memoryDb(
        {
            training_turn_kinds: [
                kind({ message_id: OWED }),
                kind({ message_id: NOT_OWED, attempt_owed: false }),
                kind({ message_id: GIVEN, attempt_given: true }),
                kind({ message_id: IN_TABULAR, chat_id: null, tabular_chat_id: TABULAR }),
            ],
            training_turn_notes: [
                { id: "00000000-0000-4000-8000-0000000000b3", org_id: ORG, trainee_user_id: PUPIL, chat_id: CHAT, message_id: GIVEN, attempt: STANCE, confidence: 2, contrast_status: "pending", created_at: new Date().toISOString() },
            ],
            training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR, verification_allowed: verificationAllowed }],
            chats: [{ id: CHAT, project_id: null, title: null }],
            tabular_review_chats: [{ id: TABULAR, review_id: "00000000-0000-4000-8000-0000000000d1", title: null }],
            tabular_reviews: [{ id: "00000000-0000-4000-8000-0000000000d1", project_id: null }],
            audit_events: [],
        },
        {},
        { unique: { training_turn_notes: ["message_id"] } },
    );

const put = (db: ReturnType<typeof setup>["db"], actorId: string, messageId: string, body: unknown) =>
    putTurnAttempt(db, { actorId, actorEmail: null, messageId, body });

describe("putTurnAttempt", () => {
    beforeEach(() => openable.clear());

    it("stores the stance as the note of the turn, with its mark, and says the stance was given", async () => {
        const { db, tables } = setup();
        const result = await put(db, PUPIL, OWED, { attempt: `  ${STANCE}  `, confidence: 3 });
        expect(result).toMatchObject({ ok: true, data: { message_id: OWED, chat_id: CHAT } });
        expect(tables.training_turn_notes.find((note) => note.message_id === OWED)).toMatchObject({
            org_id: ORG,
            trainee_user_id: PUPIL,
            chat_id: CHAT,
            attempt: STANCE,
            confidence: 3,
            contrast_status: "pending",
            mode: null,
        });
        expect(tables.training_turn_kinds.find((row) => row.message_id === OWED)).toMatchObject({ attempt_owed: true, attempt_given: true });
    });

    it("validates it exactly as one sent with the question: length and mark", async () => {
        const { db, tables } = setup();
        expect(await put(db, PUPIL, OWED, { attempt: "muy corto", confidence: 2 })).toMatchObject({ ok: false, kind: "validation", code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await put(db, PUPIL, OWED, { attempt: "a".repeat(4001), confidence: 2 })).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(await put(db, PUPIL, OWED, { attempt: "a".repeat(TRAINING_ATTEMPT_MIN_CHARS) })).toMatchObject({ ok: false, code: TRAINING_CONFIDENCE_REQUIRED_CODE });
        expect(await put(db, PUPIL, OWED, { attempt: STANCE, confidence: 5 })).toMatchObject({ ok: false, code: TRAINING_CONFIDENCE_REQUIRED_CODE });
        expect(await put(db, PUPIL, OWED, null)).toMatchObject({ ok: false, code: TRAINING_ATTEMPT_REQUIRED_CODE });
        expect(tables.training_turn_notes).toHaveLength(1);
        expect(tables.training_turn_kinds[0].attempt_given).toBe(false);
    });

    it("a switch to a review task that lands first wins: the stance is refused and leaves no note", async () => {
        const { db, tables } = setup();
        const lost = {
            ...db,
            from: (table: string) => {
                if (table === "training_turn_notes") {
                    const row = tables.training_turn_kinds.find((r) => r.message_id === OWED)!;
                    Object.assign(row, { kind: "verification", attempt_owed: false });
                }
                return db.from(table);
            },
        } as typeof db;
        expect(await put(lost, PUPIL, OWED, { attempt: STANCE, confidence: 3 })).toMatchObject({ ok: false, kind: "conflict", code: "training_attempt_not_owed" });
        expect(tables.training_turn_notes.some((note) => note.message_id === OWED)).toBe(false);
        expect(tables.training_turn_kinds.find((row) => row.message_id === OWED)).toMatchObject({ attempt_given: false });
    });

    it("stores the stance of a tabular review chat on its own column", async () => {
        const { db, tables } = setup();
        expect(await put(db, PUPIL, IN_TABULAR, { attempt: STANCE, confidence: 1 })).toMatchObject({ ok: true });
        expect(tables.training_turn_notes.find((note) => note.message_id === IN_TABULAR)).toMatchObject({ tabular_chat_id: TABULAR });
    });

    it("takes one stance per turn: a second one is a conflict and changes nothing", async () => {
        const { db, tables } = setup();
        expect(await put(db, PUPIL, GIVEN, { attempt: STANCE, confidence: 4 })).toMatchObject({ ok: false, kind: "conflict", code: "training_attempt_given" });
        expect(await put(db, PUPIL, OWED, { attempt: STANCE, confidence: 3 })).toMatchObject({ ok: true });
        expect(await put(db, PUPIL, OWED, { attempt: `${STANCE} Otra.`, confidence: 4 })).toMatchObject({ ok: false, code: "training_attempt_given" });
        expect(tables.training_turn_notes.filter((note) => note.message_id === OWED)).toHaveLength(1);
        expect(tables.training_turn_notes.find((note) => note.message_id === GIVEN)?.confidence).toBe(2);
    });

    it("answers a turn that owed nothing with a conflict", async () => {
        const { db, tables } = setup();
        expect(await put(db, PUPIL, NOT_OWED, { attempt: STANCE, confidence: 2 })).toMatchObject({ ok: false, kind: "conflict", code: "training_attempt_not_owed" });
        expect(tables.training_turn_notes.some((note) => note.message_id === NOT_OWED)).toBe(false);
    });

    it.each([
        ["the pupil's mentor", MENTOR],
        ["another member", OTHER],
    ])("answers %s the same 404 as for an unknown turn, and writes nothing", async (_label, actorId) => {
        const { db, tables } = setup();
        const denied = await put(db, actorId, OWED, { attempt: STANCE, confidence: 2 });
        const unknown = await put(db, actorId, "00000000-0000-4000-8000-0000000000ff", { attempt: STANCE, confidence: 2 });
        expect(denied).toMatchObject({ ok: false, kind: "not_found" });
        expect(denied).toEqual(unknown);
        expect(tables.training_turn_notes).toHaveLength(1);
        expect(tables.training_turn_kinds[0].attempt_given).toBe(false);
    });

    it("answers 404 to something that is not an id", async () => {
        const { db } = setup();
        expect(await put(db, PUPIL, "no-es-un-id", { attempt: STANCE, confidence: 2 })).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("leaves an audit row with identifiers only", async () => {
        const { db, tables } = setup();
        await put(db, PUPIL, OWED, { attempt: STANCE, confidence: 3 });
        expect(tables.audit_events).toEqual([
            expect.objectContaining({ user_id: PUPIL, org_id: ORG, action: "training.stance_given", chat_id: CHAT }),
        ]);
        expect(JSON.stringify(tables.audit_events)).not.toContain("rescisión");
    });
});

// If the run that held an answer ends before the stance (a restart, the 4 h
// limit, Stop), the held answer is gone. On reload the chat says so under the
// question instead of showing nothing: a question of the reader's own whose
// stance is still owed, and that no live turn is answering, lost its answer.
describe("lostHeldQuestions", () => {
    const lost = (db: ReturnType<typeof setup>["db"], over: Partial<Parameters<typeof lostHeldQuestions>[1]> = {}) =>
        lostHeldQuestions(db, {
            userId: PUPIL,
            chatId: CHAT,
            questionIds: [OWED, NOT_OWED, GIVEN],
            liveQuestionId: null,
            ...over,
        });

    it("names the reader's questions that still owe their stance when no turn is live", async () => {
        const { db } = setup();
        expect([...(await lost(db))]).toEqual([OWED]);
    });

    it("leaves out the question a live turn is still holding the answer of", async () => {
        const { db } = setup();
        expect([...(await lost(db, { liveQuestionId: OWED }))]).toEqual([]);
    });

    it("names nothing to anyone else, nor for another chat or a question not asked", async () => {
        const { db } = setup();
        expect([...(await lost(db, { userId: MENTOR }))]).toEqual([]);
        expect([...(await lost(db, { chatId: TABULAR }))]).toEqual([]);
        expect([...(await lost(db, { questionIds: [NOT_OWED] }))]).toEqual([]);
        expect([...(await lost(db, { questionIds: [] }))]).toEqual([]);
    });

    it("names nothing once the stance is given", async () => {
        const { db, tables } = setup();
        tables.training_turn_kinds[0].attempt_given = true;
        expect([...(await lost(db))]).toEqual([]);
    });
});

describe("withLostHeldAnswers", () => {
    const messages = [
        { id: OWED, role: "user", content: "¿Procede la rescisión?" },
        { id: "00000000-0000-4000-8000-0000000000e1", role: "assistant", content: [] },
        { id: GIVEN, role: "user", content: "¿Y la renta?" },
    ];

    it("marks the reader's question whose held answer was lost, and nothing else", async () => {
        const { db } = setup();
        const read = await withLostHeldAnswers(db, { userId: PUPIL, chatId: CHAT, messages, turnLive: false });
        expect(read.map((m) => "training_answer_lost" in m)).toEqual([true, false, false]);
        expect(read[0]).toMatchObject({ id: OWED, training_answer_lost: true });
    });

    it("does not mark the last question while a turn of the chat is live: it is holding that answer", async () => {
        const { db } = setup();
        const held = [messages[0]!];
        expect(await withLostHeldAnswers(db, { userId: PUPIL, chatId: CHAT, messages: held, turnLive: true })).toBe(held);
        // An earlier lost question is still named while a later turn is live.
        const later = [...messages, { id: "00000000-0000-4000-8000-0000000000e2", role: "user", content: "Otra" }];
        const read = await withLostHeldAnswers(db, { userId: PUPIL, chatId: CHAT, messages: later, turnLive: true });
        expect(read[0]).toMatchObject({ training_answer_lost: true });
    });

    it("returns the messages as read to anyone else", async () => {
        const { db } = setup();
        expect(await withLostHeldAnswers(db, { userId: MENTOR, chatId: CHAT, messages, turnLive: false })).toBe(messages);
    });
});

describe("putTurnKind («Era tarea de revisión»)", () => {
    beforeEach(() => openable.clear());
    const mark = (db: ReturnType<typeof setup>["db"], actorId: string, messageId: string, body: unknown = { message_kind: "verification" }) =>
        putTurnKind(db, { actorId, actorEmail: null, messageId, body });

    it("turns a held turn into a review task that owes no stance", async () => {
        const { db, tables } = setup();
        expect(await mark(db, PUPIL, OWED)).toMatchObject({ ok: true, data: { message_id: OWED, chat_id: CHAT, kind: "verification" } });
        expect(tables.training_turn_kinds.find((row) => row.message_id === OWED)).toMatchObject({
            kind: "verification",
            attempt_owed: false,
            attempt_given: false,
            // The answer was written as a judgment answer: no findings block is coming, so none is promised.
            findings_status: "none",
        });
        expect(tables.training_turn_notes.some((note) => note.message_id === OWED)).toBe(false);
        expect(tables.audit_events).toHaveLength(1);
    });

    it("respects the mentor: without the option of review tasks the switch is refused and nothing changes", async () => {
        const { db, tables } = setup(false);
        expect(await mark(db, PUPIL, OWED)).toMatchObject({ ok: false, kind: "forbidden", code: "training_verification_not_allowed" });
        expect(tables.training_turn_kinds.find((row) => row.message_id === OWED)).toMatchObject({ kind: "criterion", attempt_owed: true });
    });

    it("refuses a turn whose stance was given or never owed, and any other kind", async () => {
        const { db } = setup();
        expect(await mark(db, PUPIL, GIVEN)).toMatchObject({ ok: false, kind: "conflict", code: "training_attempt_given" });
        expect(await mark(db, PUPIL, NOT_OWED)).toMatchObject({ ok: false, kind: "conflict", code: "training_attempt_not_owed" });
        expect(await mark(db, PUPIL, OWED, { message_kind: "consultation" })).toMatchObject({ ok: false, kind: "validation" });
    });

    it.each([
        ["the pupil's mentor", MENTOR],
        ["another member", OTHER],
    ])("answers %s the same 404 as for an unknown turn", async (_label, actorId) => {
        const { db, tables } = setup();
        const denied = await mark(db, actorId, OWED);
        expect(denied).toMatchObject({ ok: false, kind: "not_found" });
        expect(denied).toEqual(await mark(db, actorId, "00000000-0000-4000-8000-0000000000ff"));
        expect(tables.training_turn_kinds[0].kind).toBe("criterion");
    });

    // Runs `during` when the service reads the mentor's option: after it read the turn, before it writes.
    const racing = (db: ReturnType<typeof setup>["db"], during: () => void) =>
        ({
            ...db,
            from: (table: string) => {
                if (table === "training_pupils") during();
                return db.from(table);
            },
        }) as typeof db;

    it("is idempotent: marking a turn already marked is the same answer and writes nothing again", async () => {
        const { db, tables } = setup();
        expect(await mark(db, PUPIL, OWED)).toMatchObject({ ok: true });
        expect(await mark(db, PUPIL, OWED)).toMatchObject({ ok: true, data: { kind: "verification" } });
        expect(tables.audit_events).toHaveLength(1);
    });

    it("a stance that lands between reading and writing wins: conflict, kind unchanged", async () => {
        const { db, tables } = setup();
        const lost = racing(db, () => {
            tables.training_turn_kinds.find((row) => row.message_id === OWED)!.attempt_given = true;
        });
        expect(await mark(lost, PUPIL, OWED)).toMatchObject({ ok: false, kind: "conflict", code: "training_attempt_given" });
        expect(tables.training_turn_kinds.find((row) => row.message_id === OWED)).toMatchObject({ kind: "criterion", attempt_owed: true });
        expect(tables.audit_events).toHaveLength(0);
    });
});
