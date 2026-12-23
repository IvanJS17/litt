// A queued tabular run resolves the key again when its rows run. When that
// resolution lands on the firm's key, the run takes its place on the member's
// monthly limit with the run's own generation id (never counted twice), and a
// run that is refused extracts nothing.

import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
    extractRowColumns: vi.fn(),
    finalizeCell: vi.fn(),
    finishGenerationIfIdle: vi.fn(),
    loadReviewRow: vi.fn(),
    renewGeneration: vi.fn(),
    validateSelectedModel: vi.fn(),
}));
vi.mock("../tabular.extractRow", () => ({ extractRowColumns: service.extractRowColumns, finalizeCell: service.finalizeCell }));
vi.mock("../tabular.rows", () => ({ loadReviewRow: service.loadReviewRow }));
vi.mock("../tabular.shared", () => ({
    finishGenerationIfIdle: service.finishGenerationIfIdle,
    renewGeneration: service.renewGeneration,
    validateSelectedModel: service.validateSelectedModel,
    TABULAR_GENERATION_HEARTBEAT_MS: 1_000,
}));
vi.mock("../../chat/chat.service", () => ({ assistantStreamErrorPayload: () => ({ message: "Generation failed" }) }));
vi.mock("../../../lib/queue/runProgress", () => ({ publishCellUpdate: vi.fn() }));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => ({}) }));
vi.mock("../../../lib/authorizationEpoch", () => ({ assertAuthorizationStamp: vi.fn(async () => undefined) }));

import { runExtractionJob } from "../tabular.extraction";
import { FIRM_KEY_LIMIT_DETAIL, NOT_A_MEMBER_DETAIL } from "../../../lib/firmKeyJobs";
import { makeFakeDb } from "./fakeDb";

const ORG = "00000000-0000-4000-8000-000000000001";
const REVIEW_ID = "11111111-1111-4111-8111-111111111111";
const ROW_ID = "22222222-2222-4222-8222-222222222222";
const GENERATION_ID = "33333333-3333-4333-8333-333333333333";
const COLUMN = { index: 0, name: "A", prompt: "a" };
const ROW = { id: ROW_ID, review_id: REVIEW_ID, label: "c.pdf", row_type: "document", folder_id: null, library_folder_id: null, document_id: "d", sort_index: 0, source_document_ids: ["d"] };

const rpc = vi.fn();
const answer = (data: string) => rpc.mockResolvedValue({ data, error: null });

const db = () => {
    const fake = makeFakeDb({
        tables: {
            tabular_reviews: { data: { columns_config: [COLUMN], model: "claude-sonnet-5-5", org_id: ORG }, error: null },
            tabular_cells: { data: [{ review_id: REVIEW_ID, row_id: ROW_ID, column_index: 0, status: "generating", generation_id: GENERATION_ID }], error: null },
        },
    }).db;
    return { from: fake.from, rpc } as never;
};

const publish = vi.fn().mockResolvedValue(undefined);
const run = (data: Record<string, unknown> = {}) =>
    runExtractionJob(
        { reviewId: REVIEW_ID, userId: "user-1", rowId: ROW_ID, generationId: GENERATION_ID, ...data } as never,
        { db: db(), publish },
    );

const firmBag = { claude: "sk-firm", keySources: { claude: "org" } };

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    service.loadReviewRow.mockResolvedValue(ROW);
    service.renewGeneration.mockResolvedValue(true);
    service.finishGenerationIfIdle.mockResolvedValue(undefined);
    service.extractRowColumns.mockResolvedValue({ processed: 1, missing: [], error: null, unreadable: false });
    service.validateSelectedModel.mockResolvedValue({ ok: true, model: "claude-sonnet-5-5", apiKeys: firmBag });
    answer("ok");
});

describe("a queued tabular row and the member's monthly limit on the firm's key", () => {
    it("takes the run's place with the run's generation id when the key it resolves is the firm's", async () => {
        await run();
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc.mock.calls[0]![0]).toBe("reserve_firm_key_job");
        expect(rpc.mock.calls[0]![1]).toMatchObject({ p_org_id: ORG, p_user_id: "user-1", p_kind: "tabular_run", p_job_ref: GENERATION_ID });
        expect(service.extractRowColumns).toHaveBeenCalledTimes(1);
    });

    it("extracts nothing when the limit is reached", async () => {
        answer("limit");
        await expect(run()).rejects.toMatchObject({ name: "FirmKeyRefusedError", message: FIRM_KEY_LIMIT_DETAIL });
        expect(service.extractRowColumns).not.toHaveBeenCalled();
    });

    it("tells the run's grid why, with the sentence of the synchronous refusal", async () => {
        answer("limit");
        await run().catch(() => undefined);
        expect(publish).toHaveBeenCalledWith(REVIEW_ID, { type: "error", message: FIRM_KEY_LIMIT_DETAIL, safe_to_display: true });
    });

    it("refuses a person who left the firm the same way", async () => {
        rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "not a member of this firm" } });
        await expect(run()).rejects.toMatchObject({ name: "FirmKeyRefusedError", message: NOT_A_MEMBER_DETAIL });
        expect(publish).toHaveBeenCalledWith(REVIEW_ID, expect.objectContaining({ type: "error", message: NOT_A_MEMBER_DETAIL, safe_to_display: true }));
    });

    it("reserves nothing for a person's own key", async () => {
        service.validateSelectedModel.mockResolvedValue({ ok: true, model: "claude-sonnet-5-5", apiKeys: { claude: "mine", keySources: { claude: "user" } } });
        await run();
        expect(rpc).not.toHaveBeenCalled();
        expect(service.extractRowColumns).toHaveBeenCalledTimes(1);
    });

    // Owner decision 2026-12-22: regenerating one cell counts.
    it("takes a queued cell regeneration's place under the same generation id", async () => {
        await run({ columnIndex: 0 });
        expect(rpc.mock.calls[0]).toMatchObject(["reserve_firm_key_job", { p_kind: "tabular_run", p_job_ref: GENERATION_ID }]);
    });
});
