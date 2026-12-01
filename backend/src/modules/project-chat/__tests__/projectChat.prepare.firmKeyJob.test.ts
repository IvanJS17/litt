import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";

// A matter's conversation: the member's monthly limit on the firm's key is asked
// by governChatRoute, once per job, before the chat or the message is written.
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
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    checkProjectAccess: vi.fn(async () => ({ ok: true, projectRole: "owner", project: { id: "p1", org_id: "o1", user_id: "u1" } })),
}));

import { prepareProjectChatStream } from "../projectChat.prepare";

const JOB = "00000000-0000-4000-8000-0000000000b2";
const REFUSAL = { ok: false, status: 409, code: "firm_key_monthly_limit", detail: "Alcanzaste el límite mensual." };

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

beforeEach(() => govern.mockReset());

describe("prepareProjectChatStream and the firm's key", () => {
    it("names the answer as the job and returns the refusal with nothing written", async () => {
        govern.mockResolvedValue(REFUSAL);
        const w = memoryDb({ projects: [{ id: "p1", org_id: "o1", user_id: "u1" }], chats: [], chat_messages: [] });
        await expect(prepareProjectChatStream(w.db, turn())).resolves.toMatchObject({
            ok: false,
            status: 409,
            code: "firm_key_monthly_limit",
        });
        expect(govern.mock.calls[0]![1]).toMatchObject({ orgId: "o1", job: { kind: "chat", jobRef: JOB } });
        expect(w.tables.chats).toHaveLength(0);
        expect(w.tables.chat_messages).toHaveLength(0);
    });

    it("counts a message that picks a workflow as a workflow run", async () => {
        govern.mockResolvedValue(REFUSAL);
        const w = memoryDb({ projects: [{ id: "p1", org_id: "o1", user_id: "u1" }], chats: [], chat_messages: [] });
        await prepareProjectChatStream(
            w.db,
            turn({ messages: [{ role: "user", content: "hola", workflow: { id: "w1", title: "Revisión" } }] }),
        );
        expect(govern.mock.calls[0]![1]).toMatchObject({ job: { kind: "workflow", jobRef: JOB } });
    });
});
