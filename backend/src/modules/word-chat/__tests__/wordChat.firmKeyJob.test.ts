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

// Rule 7 for a Word chat born in a firm's workspace: the conversation runs on a
// key the firm allows, the route is judged with the chat's organization, and a
// refusal is final (no second try on the person's own key).
describe("a Word chat in a firm's workspace and the firm's key", () => {
    const FIRM = "0b9e3c1e-6a43-4b5e-9a57-2f1f1d7f2c10";
    const member = [
        { table: "org_members", data: { role: "member" } },
        { table: "organizations", data: { kind: "team" } },
        // The open document's own row, which exists whatever the chat's workspace is.
        { table: "word_documents", op: "upsert", data: { id: "row" } },
    ];

    it("judges the route with the firm, and records the egress under it", async () => {
        const user = await import("../../user/user.service.js");
        govern.mockResolvedValue(REFUSAL);
        const fake = scriptedDb(member);
        const result = await prepareWordChatStream(fake.db, turn({ requestedOrgId: FIRM, persistChat: true }));
        expect(result).toMatchObject({ ok: false, code: "firm_key_monthly_limit" });
        expect(user.resolveUserChatSelection).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orgId: FIRM }));
        expect(govern).toHaveBeenCalledTimes(1);
        expect(govern.mock.calls[0]![1]).toMatchObject({ orgId: FIRM });
        fake.done();
    });

    it("refuses with the firm's own answer when the firm allows no key: no chat is created, no fallback", async () => {
        govern.mockResolvedValue({ ok: false, status: 422, code: "chat_route_credential_required", detail: "El despacho no permite tu llave." });
        const fake = scriptedDb(member);
        const result = await prepareWordChatStream(fake.db, turn({ requestedOrgId: FIRM, persistChat: true }));
        expect(result).toMatchObject({ ok: false, status: 422, code: "chat_route_credential_required" });
        // One verdict, on the firm: never repeated for Personal with the person's key.
        expect(govern).toHaveBeenCalledTimes(1);
        expect(govern.mock.calls[0]![1]).toMatchObject({ orgId: FIRM });
        fake.done();
    });

    it("a person who is not a member never reaches the key rule", async () => {
        const fake = scriptedDb([{ table: "org_members", data: null }]);
        const result = await prepareWordChatStream(fake.db, turn({ requestedOrgId: FIRM, persistChat: true }));
        expect(result).toMatchObject({ ok: false, status: 400, detail: "You are not a member of that organization." });
        expect(govern).not.toHaveBeenCalled();
        fake.done();
    });

    it("a Personal chat is judged outside any firm, as before", async () => {
        govern.mockResolvedValue(REFUSAL);
        const fake = scriptedDb([]);
        await prepareWordChatStream(fake.db, turn());
        expect(govern.mock.calls[0]![1]).toMatchObject({ orgId: null });
        fake.done();
    });
});
