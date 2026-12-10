/**
 * The tabular review chat turn without HTTP: what a turn started by a
 * connected application hands the assistant engine (its connection's tool
 * capabilities), and that the web route's turn hands none.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    prepareTabularChat: vi.fn(),
    runLLMStream: vi.fn(),
}));

vi.mock("../tabular.chats", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../tabular.chats")>()),
    prepareTabularChat: (...args: unknown[]) => mocks.prepareTabularChat(...args),
    saveTabularChatTurn: vi.fn(async () => ({ saved: true, error: null })),
}));
vi.mock("../../chat/chat.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../chat/chat.service")>()),
    runLLMStream: (...args: unknown[]) => mocks.runLLMStream(...args),
}));
vi.mock("../../../lib/memory/schedule", () => ({
    releaseMemoryConversationTurn: vi.fn(async () => undefined),
    scheduleMemoryConsolidation: vi.fn(async () => ({ job_id: "job-1" })),
}));

import type { Db } from "../../../lib/supabase";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { setHoldPollMsForTests } from "../../../lib/trainingTurn/hold";
import { saveTabularChatTurn } from "../tabular.chats";
import { scheduleMemoryConsolidation } from "../../../lib/memory/schedule";
import { resetStreamRunsForTests, MAX_LIVE_RUNS_PER_USER, startStreamRun } from "../../../lib/streamRuns";
import { parseTabularChatRequest, runTabularChatTurn, startTabularChatTurn } from "../tabular.chatTurn";

const db = {} as Db;

const parsed = (() => {
    const result = parseTabularChatRequest({ messages: [{ role: "user", content: "hello" }], model: "test-model" });
    if (!result.ok) throw new Error("fixture request must parse");
    return result.value;
})();

async function start(allowedCapabilities?: Parameters<typeof startTabularChatTurn>[1]["allowedCapabilities"]) {
    const turn = await startTabularChatTurn(db, {
        userId: "u1",
        userEmail: "u1@test.local",
        reviewId: "r1",
        parsed,
        ...(allowedCapabilities ? { allowedCapabilities } : {}),
    });
    if (!turn.ok) throw new Error("turn must start");
    return turn.started;
}

const sink = () => ({
    id: "turn-1",
    signal: new AbortController().signal,
    write: () => true,
    finish: vi.fn(),
    touch: () => {},
    stopReason: null,
});

beforeEach(() => {
    resetStreamRunsForTests();
    mocks.runLLMStream.mockReset();
    mocks.runLLMStream.mockResolvedValue({ fullText: "ok", events: [{ type: "content", text: "ok" }], citations: [] });
    mocks.prepareTabularChat.mockReset();
    mocks.prepareTabularChat.mockResolvedValue({
        ok: true,
        data: {
            reviewTitle: null,
            tabularStore: { cells: [] },
            chatId: null,
            chatTitle: null,
            isFirstExchange: false,
            model: "test-model",
            reasoningLevel: "high",
            titleModel: "test-model",
            apiKeys: {},
            orgId: null,
            apiMessages: [],
            inputMessageId: "m1",
            sourceDocumentIds: [],
            readableMemoryProjectId: null,
            writableMemoryProjectId: null,
            memorySharedAudience: false,
            memoryTurn: null,
            trainingNote: null,
            trainingPlan: null,
            trainingEgress: async () => {},
        },
    });
});

describe("startTabularChatTurn", () => {
    it("refuses with 429 when the person already has the most live runs", async () => {
        const prepared = await mocks.prepareTabularChat.getMockImplementation()!();
        mocks.prepareTabularChat.mockResolvedValue({ ...prepared, data: { ...prepared.data, chatId: "chat-1" } });
        for (let n = 0; n < MAX_LIVE_RUNS_PER_USER; n += 1) {
            startStreamRun({ id: `held-${n}`, key: `held:${n}`, userId: "u1", forcedStopFrames: [] });
        }
        const refused = await startTabularChatTurn(db, { userId: "u1", userEmail: "u1@test.local", reviewId: "r1", parsed });
        expect(refused).toMatchObject({ ok: false, kind: "status", status: 429, body: { code: "rate_limited" } });
    });
});

describe("runTabularChatTurn", () => {
    it("hands the key the conversation is pinned to to the engine", async () => {
        const base = (await mocks.prepareTabularChat()) as { ok: true; data: Record<string, unknown> };
        mocks.prepareTabularChat.mockResolvedValue({
            ok: true,
            data: { ...base.data, credentialRef: "org:o1:claude:v3" },
        });
        await runTabularChatTurn(db, await start(), sink());
        expect(mocks.runLLMStream.mock.calls[0][0]).toMatchObject({ credentialRef: "org:o1:claude:v3" });
    });

    it("schedules no memory consolidation for a turn a connected app started, and schedules it for a web turn", async () => {
        const prepared = await mocks.prepareTabularChat.getMockImplementation()!();
        mocks.prepareTabularChat.mockResolvedValue({ ...prepared, data: { ...prepared.data, chatId: "chat-1" } });
        vi.mocked(scheduleMemoryConsolidation).mockClear();
        await runTabularChatTurn(db, await start(["read", "write"]), sink());
        expect(vi.mocked(scheduleMemoryConsolidation)).not.toHaveBeenCalled();

        mocks.prepareTabularChat.mockResolvedValue({ ...prepared, data: { ...prepared.data, chatId: "chat-2" } });
        await runTabularChatTurn(db, await start(), sink());
        expect(vi.mocked(scheduleMemoryConsolidation)).toHaveBeenCalledTimes(1);
    });

    it("hands the connection check of a connected app's turn to the engine, and none for a turn the web starts", async () => {
        const connectionCheck = async () => true;
        const narrowed = await startTabularChatTurn(db, {
            userId: "u1", userEmail: "u1@test.local", reviewId: "r1", parsed,
            allowedCapabilities: ["read"], connectionCheck,
        });
        if (!narrowed.ok) throw new Error("turn must start");
        await runTabularChatTurn(db, narrowed.started, sink());
        expect(mocks.runLLMStream.mock.calls[0][0].connectionCheck).toBe(connectionCheck);

        await runTabularChatTurn(db, await start(), sink());
        expect(mocks.runLLMStream.mock.calls[1][0].connectionCheck).toBeUndefined();
    });

    it("hands a connected app's tool capabilities to the engine, and none for a turn the web starts", async () => {
        await runTabularChatTurn(db, await start(["read"]), sink());
        expect(mocks.runLLMStream.mock.calls[0][0]).toMatchObject({ allowedCapabilities: ["read"] });

        await runTabularChatTurn(db, await start(), sink());
        expect(mocks.runLLMStream.mock.calls[1][0].allowedCapabilities).toBeUndefined();
    });
});

// «Mientras LiTT trabaja»: not a word of a held answer, streamed or saved,
// before the stance is stored (see chat.turn.test.ts for the chat's own).
describe("a tabular review chat records its cell citations with cite_sources", () => {
    const annotation = { type: "tabular_citation", ref: 1, col_index: 0, row_index: 0, col_name: "Rent", doc_name: "Lease A.pdf", quote: "Rent is $5,000", verified: true };

    it("gives the engine the cell variant of the tool, asked as the person who reads the table, and saves what it recorded", async () => {
        mocks.runLLMStream.mockResolvedValue({ fullText: "Rent is $5,000 [1].", events: [{ type: "content", text: "Rent is $5,000 [1]." }], citations: [annotation] });
        const prepared = (await mocks.prepareTabularChat()) as { ok: true; data: Record<string, unknown> };
        mocks.prepareTabularChat.mockResolvedValue({ ...prepared, data: { ...prepared.data, chatId: "chat-1" } });
        vi.mocked(saveTabularChatTurn).mockClear();
        await runTabularChatTurn(db, await start(), sink());

        const params = mocks.runLLMStream.mock.calls[0][0];
        expect(params.citationKind.tool.function.name).toBe("cite_sources");
        expect(Object.keys(params.citationKind.tool.function.parameters.properties.citations.items.properties)).toContain("col_index");
        expect(params.userEmail).toBe("u1@test.local");
        expect(params).not.toHaveProperty("buildCitations");
        expect(saveTabularChatTurn).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ annotations: [annotation] }));
    });

    it("keeps the cell citations a stopped turn had recorded", async () => {
        const { AssistantStreamAbortError } = await import("../../chat/engine/streaming.js");
        mocks.runLLMStream.mockRejectedValue(
            new AssistantStreamAbortError("Rent [1]", [{ type: "content", text: "Rent [1]" }], undefined, [annotation]),
        );
        const prepared = (await mocks.prepareTabularChat()) as { ok: true; data: Record<string, unknown> };
        mocks.prepareTabularChat.mockResolvedValue({ ...prepared, data: { ...prepared.data, chatId: "chat-1" } });
        vi.mocked(saveTabularChatTurn).mockClear();
        await runTabularChatTurn(db, await start(), sink());

        expect(saveTabularChatTurn).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                content: [{ type: "content", text: "Rent [1]" }, { type: "stopped" }],
                annotations: [annotation],
            }),
        );
    });
});

describe("a held training turn in a tabular review chat", () => {
    const ANSWER = "LA RESPUESTA SECRETA";
    const STANCE = "Creo que procede la rescisión porque la renta no se pagó y la cláusula quinta lo permite.";
    const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

    async function held() {
        setHoldPollMsForTests(5);
        const prepared = await mocks.prepareTabularChat.getMockImplementation()!();
        mocks.prepareTabularChat.mockResolvedValue({
            ...prepared,
            data: { ...prepared.data, chatId: "chat-1", trainingPlan: { holdAnswer: true, toolPolicy: {}, afterTurn: [] } },
        });
        mocks.runLLMStream.mockImplementation(async (params: { write: (frame: string) => void }) => {
            params.write(`data: ${JSON.stringify({ type: "content_delta", text: ANSWER })}\n\n`);
            return { fullText: ANSWER, events: [{ type: "content", text: ANSWER }], citations: [] };
        });
        const frames: string[] = [];
        const controller = new AbortController();
        const heldSink = { ...sink(), signal: controller.signal, write: (frame: string) => (frames.push(frame), true) };
        vi.mocked(saveTabularChatTurn).mockClear();
        return { frames, controller, heldSink };
    }

    it("streams and saves nothing of the answer until the stance is stored, then lets it out", async () => {
        const { frames, heldSink } = await held();
        const { db: heldDb, tables } = memoryDb({ training_turn_notes: [] });
        const turn = runTabularChatTurn(heldDb, await start(), heldSink);
        await settle();
        expect(frames.join("")).not.toContain(ANSWER);
        expect(frames.join("")).toContain('"state":"preparing"');
        expect(frames.join("")).toContain('"messageId":"m1"');
        expect(saveTabularChatTurn).not.toHaveBeenCalled();

        tables.training_turn_notes.push({ id: "n1", message_id: "m1", attempt: STANCE });
        await turn;
        expect(frames.join("")).toContain(ANSWER);
        expect(saveTabularChatTurn).toHaveBeenCalledTimes(1);
        setHoldPollMsForTests(null);
    });

    it("saves none of the held text when the turn is stopped before the stance", async () => {
        const { frames, controller, heldSink } = await held();
        const { db: heldDb } = memoryDb({ training_turn_notes: [] });
        const turn = runTabularChatTurn(heldDb, await start(), heldSink);
        await settle();
        controller.abort();
        await turn;
        expect(frames.join("")).not.toContain(ANSWER);
        expect(JSON.stringify(vi.mocked(saveTabularChatTurn).mock.calls)).not.toContain(ANSWER);
        setHoldPollMsForTests(null);
    });
});
