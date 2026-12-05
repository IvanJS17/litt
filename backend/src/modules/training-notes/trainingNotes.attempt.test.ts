import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { TRAINING_ATTEMPT_MIN_CHARS, TRAINING_ATTEMPT_REQUIRED_CODE } from "../../lib/training";
import { TRAINING_CONFIDENCE_REQUIRED_CODE } from "../../lib/trainingTurn";
import { putTurnAttempt } from "./trainingNotes.service";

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

const setup = () =>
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
            training_pupils: [{ org_id: ORG, trainee_user_id: PUPIL, mentor_user_id: MENTOR }],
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
