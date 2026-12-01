import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";

// A matter's conversation: the member's monthly limit on the firm's key is asked
// once the turn is known to run (no response already being generated, a paused
// turn's answer valid) and before anything is stored.
const { govern, active } = vi.hoisted(() => ({ govern: vi.fn(), active: vi.fn() }));
vi.mock("../../../lib/assistantTurnRuns", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getActiveAssistantTurn: active,
}));
vi.mock("../../user/user.service", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    resolveUserChatSelection: vi.fn(async () => ({
        ok: true,
        modelSettings: { api_keys: {}, web_search: { enabled: false }, subagent_routes: undefined, title_model: null, personalisation: undefined, last_selected_chat_model: null, last_selected_reasoning_level: null },
        selectedModel: "claude-opus-5",
        selectedReasoningLevel: null,
    })),
    governChatRoute: govern,
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    checkProjectAccess: vi.fn(async () => ({ ok: true, projectRole: "owner", project: { id: "p1", org_id: "o1", user_id: "u1" } })),
    ensureChatAccess: vi.fn(async () => ({ ok: true, projectRole: "owner" })),
}));

import { prepareProjectChatStream } from "../projectChat.prepare";

const JOB = "00000000-0000-4000-8000-0000000000b2";
const CHAT = "00000000-0000-4000-8000-0000000000c2";
const ASK = { assistant_message_id: JOB, ask_event_id: "ask-1", responses: [] };
const FIRM_ROUTE = { ok: true, pinNow: false, route: { provider: "claude", model: "claude-opus-5", credentialRef: "org:o1:claude:v1" }, apiKeys: {} };

const turn = (extra: Record<string, unknown> = {}) => ({
    userId: "u1",
    userEmail: "u1@example.com",
    projectId: "p1",
    messages: [{ role: "user" as const, content: "hola" }],
    chatId: null,
    inputMessageId: "00000000-0000-4000-8000-0000000000d9",
    jobRef: JOB,
    displayed_doc: undefined,
    attached_documents: undefined,
    askInputsResponse: null,
    requestedModel: undefined,
    requestedReasoning: undefined,
    ...extra,
});

const calls: Array<{ job: unknown; kind: unknown; storedMessages: number }> = [];
function world(answer: string) {
    const w: ReturnType<typeof memoryDb> = memoryDb(
        {
            projects: [{ id: "p1", org_id: "o1", user_id: "u1" }],
            chats: [],
            chat_messages: [],
        },
        {
            reserve_firm_key_job: (args) => {
                calls.push({ job: args.p_job_ref, kind: args.p_kind, storedMessages: w.tables.chat_messages!.length });
                return answer;
            },
        },
    );
    return w;
}

beforeEach(() => {
    govern.mockReset();
    govern.mockResolvedValue(FIRM_ROUTE);
    active.mockReset();
    active.mockReturnValue(null);
    calls.length = 0;
});

describe("prepareProjectChatStream and the firm's key", () => {
    it("returns the refusal with nothing written, naming the answer as the job", async () => {
        const w = world("limit");
        await expect(prepareProjectChatStream(w.db, turn())).resolves.toMatchObject({
            ok: false,
            status: 409,
            code: "firm_key_monthly_limit",
        });
        expect(calls).toEqual([{ job: JOB, kind: "chat", storedMessages: 0 }]);
        expect(w.tables.chat_messages).toHaveLength(0);
    });

    it("counts a message that picks a workflow as a workflow run", async () => {
        const w = world("limit");
        await prepareProjectChatStream(
            w.db,
            turn({ messages: [{ role: "user", content: "hola", workflow: { id: "w1", title: "Revisión" } }] }),
        );
        expect(calls[0]).toMatchObject({ job: JOB, kind: "workflow" });
    });

    it("counts nothing when a response is already being generated", async () => {
        active.mockReturnValue({ id: "r1" });
        const w = world("ok");
        w.tables.chats!.push({ id: CHAT, user_id: "u1", org_id: "o1", project_id: "p1" });
        await expect(prepareProjectChatStream(w.db, turn({ chatId: CHAT }))).resolves.toMatchObject({
            ok: false,
            status: 409,
            code: "turn_in_progress",
        });
        expect(calls).toEqual([]);
    });

    it("counts nothing when the answer to a paused turn is not valid, a malformed id included", async () => {
        for (const id of [JOB, "not-a-uuid"]) {
            await expect(
                prepareProjectChatStream(world("ok").db, turn({ messages: [], askInputsResponse: { ...ASK, assistant_message_id: id } })),
            ).resolves.toMatchObject({ ok: false, status: 409, code: "ask_inputs_stale" });
        }
        expect(calls).toEqual([]);
    });

    describe("a refused turn stores nothing", () => {
        const refusals: Array<[string, (w: ReturnType<typeof memoryDb>) => void, number]> = [
            ["the monthly limit", () => undefined, 409],
            ["a person no longer in the firm", (w) => w.failNext("reserve_firm_key_job", "rpc", { code: "42501", message: "not a member of this firm" }), 403],
        ];
        for (const [name, arm, status] of refusals) {
            it(`leaves no conversation behind for a new conversation: ${name}`, async () => {
                const w = world("limit");
                arm(w);
                const before = structuredClone(w.tables.chats);
                await expect(prepareProjectChatStream(w.db, turn({ chatId: null }))).resolves.toMatchObject({ ok: false, status });
                expect(w.tables.chats).toEqual(before);
                expect(w.tables.chat_messages).toHaveLength(0);
            });

            it(`leaves the pinned route of an existing conversation as it was: ${name}`, async () => {
                govern.mockResolvedValue({ ...FIRM_ROUTE, pinNow: true });
                const w = world("limit");
                w.tables.chats!.push({ id: CHAT, user_id: "u1", org_id: "o1", project_id: "p1" });
                arm(w);
                const before = structuredClone(w.tables.chats);
                await expect(prepareProjectChatStream(w.db, turn({ chatId: CHAT }))).resolves.toMatchObject({ ok: false, status });
                expect(w.tables.chats).toEqual(before);
                expect(w.tables.chat_messages).toHaveLength(0);
            });
        }
    });
});
