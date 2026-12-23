// A review's thread: an answer is one job. The member's monthly limit on the
// firm's key is asked by governChatRoute before the thread or the message is
// written; a refusal leaves nothing behind.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";

const { ensureReviewAccess, checkProjectAccess, filterAccessibleDocumentIds } = vi.hoisted(() => ({
    ensureReviewAccess: vi.fn(),
    checkProjectAccess: vi.fn(),
    filterAccessibleDocumentIds: vi.fn(),
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/access")>()),
    ensureReviewAccess,
    checkProjectAccess,
    filterAccessibleDocumentIds,
}));
const { getUserModelSettings } = vi.hoisted(() => ({ getUserModelSettings: vi.fn() }));
vi.mock("../../user/user.settings", () => ({
    getUserModelSettings,
    persistLastSelectedChatModel: vi.fn(async () => null),
    persistLastSelectedReasoningLevel: vi.fn(async () => null),
}));
const { resolveEffectiveChatModel } = vi.hoisted(() => ({ resolveEffectiveChatModel: vi.fn() }));
vi.mock("../../../lib/modelSelection", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/modelSelection")>()),
    resolveEffectiveChatModel,
}));
const { govern } = vi.hoisted(() => ({ govern: vi.fn() }));
vi.mock("../../user/user.service", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    governChatRoute: govern,
}));
const loadReviewRows = vi.hoisted(() => vi.fn());
vi.mock("../tabular.rows", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../tabular.rows")>()),
    loadReviewRows,
}));
process.env.ANTHROPIC_API_KEY ??= "test-key";

import { reserveFirmKeyJob } from "../../../lib/firmKeyJobs";
import { prepareTabularChat } from "../tabular.chats";

const REFUSAL = { ok: false, status: 409, code: "firm_key_monthly_limit", detail: "Alcanzaste el límite mensual." };
const REVIEW = { id: "rev-1", user_id: "u1", project_id: null, org_id: "o1", title: "Lease review", columns_config: [{ index: 0, name: "A" }], model: "claude-sonnet-5" };
const args = {
    reviewId: "rev-1",
    userId: "u1",
    userEmail: "u1@example.com",
    messages: [{ role: "user" as const, content: "hola" }],
    lastUserContent: "hola",
    chatId: undefined,
    requestedModel: undefined,
    requestedReasoning: undefined,
};
const world = () =>
    memoryDb({ tabular_reviews: [REVIEW], tabular_review_chats: [], tabular_review_chat_messages: [], tabular_cells: [] });

beforeEach(() => {
    vi.clearAllMocks();
    ensureReviewAccess.mockResolvedValue({ ok: true, isCreator: true, orgRole: null, projectRole: "owner" });
    checkProjectAccess.mockResolvedValue({ ok: false });
    filterAccessibleDocumentIds.mockImplementation(async (ids: string[]) => ids);
    resolveEffectiveChatModel.mockResolvedValue({ ok: true, model: "claude-sonnet-5" });
    loadReviewRows.mockResolvedValue([{ id: "row-1", label: "Contract.pdf" }]);
    getUserModelSettings.mockResolvedValue({ api_keys: {}, last_selected_chat_model: "claude-sonnet-5", last_selected_reasoning_level: null, title_model: null });
});

describe("prepareTabularChat and the firm's key", () => {
    it("names the answer as the job and returns the refusal with nothing written", async () => {
        govern.mockResolvedValue(REFUSAL);
        const w = world();
        const result = await prepareTabularChat(w.db, args);
        expect(result).toMatchObject({ ok: false, status: 409, body: { code: "firm_key_monthly_limit" } });
        expect(govern).toHaveBeenCalledTimes(1);
        expect(govern.mock.calls[0]![1]).toMatchObject({
            orgId: "o1",
            job: { kind: "chat", jobRef: expect.stringMatching(/^[0-9a-f-]{36}$/) },
        });
        expect(w.tables.tabular_review_chats).toHaveLength(0);
        expect(w.tables.tabular_review_chat_messages).toHaveLength(0);
    });

    it("uses the id of the message it stores as the job's own reference", async () => {
        govern.mockResolvedValue({
            ok: true,
            pinNow: false,
            route: { provider: "claude", model: "claude-sonnet-5", credentialRef: "org:o1:claude:v1" },
            apiKeys: {},
        });
        const w = world();
        const result = await prepareTabularChat(w.db, args);
        expect(result.ok).toBe(true);
        const job = (govern.mock.calls[0]![1] as { job: { jobRef: string } }).job;
        expect(w.tables.tabular_review_chat_messages.find((m) => m.role === "user")).toMatchObject({ id: job.jobRef });
    });

    // Owner decision 2026-12-22: a retry after a server error is not counted twice.
    it("gives the place back when a server error stops the turn before the model", async () => {
        // As governChatRoute does: the place is taken before anything is written.
        govern.mockImplementation(async (db, { userId, job }) => {
            await reserveFirmKeyJob(db, { orgId: "o1", userId, ...job });
            return {
                ok: true,
                pinNow: false,
                route: { provider: "claude", model: "claude-sonnet-5", credentialRef: "org:o1:claude:v1" },
                apiKeys: {},
            };
        });
        const w = world();
        const rpc = vi.fn(async () => ({ data: "ok", error: null }));
        const failingDb = {
            rpc,
            from: (table: string) =>
                table === "tabular_review_chat_messages"
                    ? { insert: async () => ({ error: { message: "down" } }) }
                    : w.db.from(table),
        } as never;
        expect((await prepareTabularChat(failingDb, args)).ok).toBe(false);
        const job = (govern.mock.calls[0]![1] as { job: { jobRef: string } }).job;
        expect(rpc).toHaveBeenCalledWith("release_firm_key_job", { p_user_id: "u1", p_job_ref: job.jobRef });
    });
});
