import { beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";

// The Word add-in's conversation runs the same governed route as the web:
// the member's monthly limit on the firm's key is asked once per job there,
// before anything is written or sent.
const { govern } = vi.hoisted(() => ({ govern: vi.fn() }));
vi.mock("../../user/user.service", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    resolveUserChatSelection: vi.fn(async () => ({
        ok: true,
        modelSettings: { api_keys: {}, last_selected_chat_model: null, last_selected_reasoning_level: null },
        selectedModel: "claude-opus-5",
        selectedReasoningLevel: null,
    })),
    governChatRoute: govern,
}));

// The training step needs its own tables; it is not what these tests are about.
vi.mock("../../../lib/trainingTurn", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    beginTrainingTurn: vi.fn(async () => ({ ok: true, plan: { toolPolicy: {} } })),
}));

import { prepareWordChatStream } from "../wordChat.service";

const JOB = "00000000-0000-4000-8000-0000000000b4";
const REFUSAL = { ok: false, status: 409, code: "firm_key_monthly_limit", detail: "Alcanzaste el límite mensual." };

const turn = (extra: Record<string, unknown> = {}) => ({
    userId: "u1",
    userEmail: "u1@example.com",
    chatId: null,
    messages: [{ role: "user" as const, content: "hola" }],
    clientDocumentId: "word-document",
    activeDocumentName: "Draft",
    documentContext: undefined,
    persistChat: false,
    clientToolsEnabled: false,
    requestedModel: null,
    requestedReasoning: undefined,
    jobRef: JOB,
    ...extra,
});

beforeEach(() => govern.mockReset());

describe("prepareWordChatStream and the firm's key", () => {
    it("names the answer as the job and returns the refusal before anything is written", async () => {
        govern.mockResolvedValue(REFUSAL);
        const fake = scriptedDb([]);
        const result = await prepareWordChatStream(fake.db, turn());
        expect(result).toMatchObject({
            ok: false,
            status: 409,
            code: "firm_key_monthly_limit",
        });
        expect(govern.mock.calls[0]![1]).toMatchObject({ job: { kind: "chat", jobRef: JOB } });
        fake.done();
    });
});
