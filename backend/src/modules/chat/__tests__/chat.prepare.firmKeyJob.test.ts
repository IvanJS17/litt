import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";

// The key a turn runs on is settled by governChatRoute; the member's monthly
// limit on the firm's key is asked there, once per job, before the chat or the
// message is written. These tests hold the turn's side of that: which job it
// names and that a refusal leaves nothing behind.
const { govern } = vi.hoisted(() => ({ govern: vi.fn() }));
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

import { prepareChatStream } from "../chat.prepare";

const JOB = "00000000-0000-4000-8000-0000000000b1";
const REFUSAL = { ok: false, status: 409, code: "firm_key_monthly_limit", detail: "Alcanzaste el límite mensual." };

const turn = (extra: Record<string, unknown> = {}) => ({
    userId: "u1",
    userEmail: "u1@example.com",
    messages: [{ role: "user" as const, content: "hola" }],
    chatId: null,
    inputMessageId: "00000000-0000-4000-8000-0000000000d9",
    jobRef: JOB,
    projectIdProvided: false,
    projectId: null,
    askInputsResponse: null,
    requestedModel: undefined,
    requestedReasoning: undefined,
    ...extra,
});

beforeEach(() => govern.mockReset());

describe("prepareChatStream and the firm's key", () => {
    it("names the answer as the job and returns the refusal with nothing written", async () => {
        govern.mockResolvedValue(REFUSAL);
        const w = memoryDb({ chats: [], chat_messages: [] });
        await expect(prepareChatStream(w.db, turn())).resolves.toMatchObject({
            ok: false,
            status: 409,
            code: "firm_key_monthly_limit",
        });
        expect(govern).toHaveBeenCalledTimes(1);
        expect(govern.mock.calls[0]![1]).toMatchObject({ job: { kind: "chat", jobRef: JOB } });
        expect(w.tables.chats).toHaveLength(0);
        expect(w.tables.chat_messages).toHaveLength(0);
    });

    it("counts a message that picks a workflow as a workflow run", async () => {
        govern.mockResolvedValue(REFUSAL);
        const w = memoryDb({ chats: [], chat_messages: [] });
        await prepareChatStream(
            w.db,
            turn({ messages: [{ role: "user", content: "hola", workflow: { id: "w1", title: "Revisión" } }] }),
        );
        expect(govern.mock.calls[0]![1]).toMatchObject({ job: { kind: "workflow", jobRef: JOB } });
    });
});
