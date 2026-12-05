import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../__tests__/helpers/memoryDb";
import { getChatTurnNotes, putFoundationAnswer } from "./trainingNotes.service";
import { trainingNotesRouter } from "./trainingNotes.routes";

const { openable } = vi.hoisted(() => ({ openable: new Set<string>() }));
vi.mock("../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../lib/access")>()),
    checkProjectAccess: vi.fn(async (projectId: string, userId: string) => ({
        ok: openable.has(`${projectId}:${userId}`),
    })),
    loadOpenableProjects: vi.fn(async (_db: unknown, userId: string, _email: unknown, ids: readonly string[]) =>
        new Map(ids.filter((projectId) => openable.has(`${projectId}:${userId}`)).map((projectId) => [projectId, { orgId: null }])),
    ),
}));

const ORG = "00000000-0000-4000-8000-000000000010";
const AUTHOR = "00000000-0000-4000-8000-000000000001";
const MENTOR = "00000000-0000-4000-8000-000000000002";
const OTHER_MEMBER = "00000000-0000-4000-8000-000000000004";
const ADMIN = "00000000-0000-4000-8000-000000000005";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const WORD_CHAT = "00000000-0000-4000-8000-0000000000c2";
const WITH_QUESTION = "00000000-0000-4000-8000-0000000000e1";
const WITHOUT_QUESTION = "00000000-0000-4000-8000-0000000000e2";
const WORD_NOTE = "00000000-0000-4000-8000-0000000000e3";
const ANSWER = "Porque el artículo aplicable exige aviso previo.";

const setup = () =>
    memoryDb({
        training_turn_notes: [
            {
                id: WITH_QUESTION, org_id: ORG, trainee_user_id: AUTHOR, chat_id: CHAT,
                message_id: "00000000-0000-4000-8000-0000000000a1", attempt: "x".repeat(60),
                contrast: "Coincide", contrast_status: "ready", created_at: new Date().toISOString(),
                foundation: "weak", foundation_question: "¿En qué precepto te apoyas?",
            },
            {
                id: WITHOUT_QUESTION, org_id: ORG, trainee_user_id: AUTHOR, chat_id: CHAT,
                message_id: "00000000-0000-4000-8000-0000000000a2", attempt: "y".repeat(60),
                contrast: "Coincide", contrast_status: "ready", created_at: new Date().toISOString(),
                foundation: "solid", foundation_question: null,
            },
            {
                id: WORD_NOTE, org_id: ORG, trainee_user_id: AUTHOR, word_chat_id: WORD_CHAT,
                message_id: "00000000-0000-4000-8000-0000000000a3", attempt: "z".repeat(60),
                contrast: "Coincide", contrast_status: "ready", created_at: new Date().toISOString(),
                foundation: "wrong", foundation_question: "¿Qué sostiene tu conclusión?",
            },
        ],
        training_pupils: [{ org_id: ORG, trainee_user_id: AUTHOR, mentor_user_id: MENTOR }],
        training_work_reviews: [],
        chats: [{ id: CHAT, project_id: null, title: null }],
        word_chats: [{ id: WORD_CHAT, title: null }],
        audit_events: [],
    });

const put = (db: ReturnType<typeof setup>["db"], actorId: string, noteId: string, answer: unknown) =>
    putFoundationAnswer(db, { actorId, actorEmail: null, noteId, body: { answer } });

describe("putFoundationAnswer", () => {
    beforeEach(() => openable.clear());

    it("lets the author save the answer to the question of their note", async () => {
        const { db, tables } = setup();
        const result = await put(db, AUTHOR, WITH_QUESTION, `  ${ANSWER}  `);
        expect(result).toMatchObject({ ok: true, data: { id: WITH_QUESTION, foundation_answer: ANSWER } });
        expect(tables.training_turn_notes[0].foundation_answer).toBe(ANSWER);
        expect(typeof tables.training_turn_notes[0].foundation_answered_at).toBe("string");
    });

    it("saves an answer on a Word chat's note too", async () => {
        const { db, tables } = setup();
        expect(await put(db, AUTHOR, WORD_NOTE, ANSWER)).toMatchObject({ ok: true });
        expect(tables.training_turn_notes[2].foundation_answer).toBe(ANSWER);
    });

    it("lets the author edit the answer until the mentor marks the work reviewed", async () => {
        const { db, tables } = setup();
        await put(db, AUTHOR, WITH_QUESTION, ANSWER);
        expect(await put(db, AUTHOR, WITH_QUESTION, "Otra respuesta más pensada.")).toMatchObject({ ok: true });
        expect(tables.training_turn_notes[0].foundation_answer).toBe("Otra respuesta más pensada.");
    });

    it.each([
        ["the pupil's mentor", MENTOR],
        ["an owner or admin", ADMIN],
        ["another member", OTHER_MEMBER],
    ])("answers %s the same 404 as for an unknown note, and writes nothing", async (_label, actorId) => {
        const { db, tables } = setup();
        const denied = await put(db, actorId, WITH_QUESTION, ANSWER);
        const unknown = await put(db, actorId, "00000000-0000-4000-8000-0000000000ff", ANSWER);
        expect(denied).toMatchObject({ ok: false, kind: "not_found" });
        expect(denied).toEqual(unknown);
        expect(tables.training_turn_notes[0].foundation_answer).toBeUndefined();
    });

    it("answers 404 to something that is not an id", async () => {
        const { db } = setup();
        expect(await put(db, AUTHOR, "no-es-un-id", ANSWER)).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("answers 409 training_note_no_question when the note has no question", async () => {
        const { db, tables } = setup();
        expect(await put(db, AUTHOR, WITHOUT_QUESTION, ANSWER)).toMatchObject({
            ok: false, kind: "conflict", code: "training_note_no_question",
        });
        expect(tables.training_turn_notes[1].foundation_answer).toBeUndefined();
    });

    it("answers 409 training_answer_locked once the mentor marked the work reviewed", async () => {
        const { db, tables } = setup();
        tables.training_work_reviews.push({
            org_id: ORG, trainee_user_id: AUTHOR, chat_id: CHAT, reviewed_at: new Date().toISOString(),
        });
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({
            ok: false, kind: "conflict", code: "training_answer_locked",
        });
        expect(tables.training_turn_notes[0].foundation_answer).toBeUndefined();
    });

    it("stays locked for a note a reviewed review covers, and for a reviewed review with no cut-off", async () => {
        const { db, tables } = setup();
        const noteAt = tables.training_turn_notes[0].created_at as string;
        tables.training_work_reviews.push({
            org_id: ORG, trainee_user_id: AUTHOR, chat_id: CHAT,
            reviewed_at: new Date().toISOString(), covered_through: noteAt,
        });
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({ ok: false, code: "training_answer_locked" });
        tables.training_work_reviews[0].covered_through = null;
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({ ok: false, code: "training_answer_locked" });
    });

    it("saves the answer of a note made after the reviewed review's cut-off: it is new work", async () => {
        const { db, tables } = setup();
        const noteAt = Date.parse(tables.training_turn_notes[0].created_at as string);
        tables.training_work_reviews.push({
            org_id: ORG, trainee_user_id: AUTHOR, chat_id: CHAT,
            reviewed_at: new Date(noteAt + 5000).toISOString(),
            covered_through: new Date(noteAt - 60_000).toISOString(),
        });
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({ ok: true });
        expect(tables.training_turn_notes[0].foundation_answer).toBe(ANSWER);
    });

    it("is not locked by a review that is generated but not yet marked reviewed", async () => {
        const { db, tables } = setup();
        tables.training_work_reviews.push({ org_id: ORG, trainee_user_id: AUTHOR, chat_id: CHAT, reviewed_at: null });
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({ ok: true });
    });

    it.each([
        ["too short", "corta"],
        ["too long", "x".repeat(2001)],
        ["blank", "          "],
        ["not text", 42],
        ["missing", undefined],
    ])("answers 400 to an answer that is %s", async (_label, answer) => {
        const { db, tables } = setup();
        expect(await put(db, AUTHOR, WITH_QUESTION, answer)).toMatchObject({ ok: false, kind: "validation" });
        expect(tables.training_turn_notes[0].foundation_answer).toBeUndefined();
    });

    it("accepts the limits, 10 and 2000 characters", async () => {
        const { db } = setup();
        expect(await put(db, AUTHOR, WITH_QUESTION, "x".repeat(10))).toMatchObject({ ok: true });
        expect(await put(db, AUTHOR, WITH_QUESTION, "x".repeat(2000))).toMatchObject({ ok: true });
    });

    it("answers 404 when the author can no longer open the matter of the chat", async () => {
        const { db, tables } = setup();
        const PROJECT = "00000000-0000-4000-8000-0000000000b1";
        tables.chats[0].project_id = PROJECT;
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({ ok: false, kind: "not_found" });
        openable.add(`${PROJECT}:${AUTHOR}`);
        expect(await put(db, AUTHOR, WITH_QUESTION, ANSWER)).toMatchObject({ ok: true });
    });

    it("never asks a model: it only reads and writes its tables", async () => {
        const { db } = setup();
        const spy = vi.spyOn(db, "rpc");
        await put(db, AUTHOR, WITH_QUESTION, ANSWER);
        expect(spy).not.toHaveBeenCalled();
    });

    it("records one event with identifiers only, never the text", async () => {
        const { db, tables } = setup();
        await put(db, AUTHOR, WITH_QUESTION, ANSWER);
        expect(tables.audit_events).toHaveLength(1);
        const event = tables.audit_events[0] as Record<string, unknown>;
        expect(event).toMatchObject({
            user_id: AUTHOR, org_id: ORG, action: "training.foundation_answered", chat_id: CHAT,
        });
        expect(event.detail).toEqual({ org_id: ORG, note_id: WITH_QUESTION });
        expect(JSON.stringify(event)).not.toContain("artículo");
        expect(JSON.stringify(event)).not.toContain("precepto");
    });
});

describe("reading the answer", () => {
    beforeEach(() => openable.clear());

    it("serves the answer and its time to the author and to the current mentor, and to nobody else", async () => {
        const { db } = setup();
        await put(db, AUTHOR, WITH_QUESTION, ANSWER);
        for (const actorId of [AUTHOR, MENTOR]) {
            const read = await getChatTurnNotes(db, { actorId, chatId: CHAT });
            expect(read.ok && read.data.notes.find((n) => n.id === WITH_QUESTION)).toMatchObject({
                foundation_answer: ANSWER,
                foundation_answered_at: expect.any(String),
            });
        }
        expect(await getChatTurnNotes(db, { actorId: ADMIN, chatId: CHAT })).toMatchObject({ ok: false, kind: "not_found" });
    });

    it("reads null on a note not answered", async () => {
        const { db } = setup();
        const read = await getChatTurnNotes(db, { actorId: AUTHOR, chatId: CHAT });
        expect(read.ok && read.data.notes.find((n) => n.id === WITH_QUESTION)).toMatchObject({
            foundation_answer: null, foundation_answered_at: null,
        });
    });
});

describe("the route", () => {
    it("is PUT /:noteId/foundation-answer and behind requireAuth", () => {
        type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: { name?: string } }[] } };
        const layers = (trainingNotesRouter as unknown as { stack: Layer[] }).stack.filter((layer) => layer.route);
        const route = layers.find((layer) => layer.route!.path === "/:noteId/foundation-answer");
        expect(route?.route?.methods.put).toBe(true);
        expect(route?.route?.stack[0].handle.name).toBe("requireAuth");
    });
});
