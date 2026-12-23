// A tabular run is one job on the member's monthly limit when it runs on the
// firm's key: reserved once, after the run is claimed and before any cell is
// claimed or any model call is made; never for a person's own key or the
// deployment's; a refusal gives the review back untouched.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/access", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/access")>()),
    filterAccessibleDocumentIds: async (ids: string[]) => ids,
}));
vi.mock("../tabular.extract", () => ({ queryTabularAllColumns: vi.fn() }));
vi.mock("../tabular.rows", () => ({ loadRowDocumentText: vi.fn() }));
vi.mock("../tabular.citationSupport", () => ({ createTabularCellCheck: () => vi.fn() }));
vi.mock("../tabular.generate", () => ({
    claimTabularGeneration: vi.fn(async () => ({ ok: true, data: null })),
    ensureReviewGenerateStopAccess: vi.fn(),
    preparedGenerateFailure: vi.fn(),
    loadTabularGenerateWork: vi.fn(async () => ({ ok: true, data: { rows: [{ id: "row-1", source_document_ids: ["d1"] }], cellMap: new Map() } })),
}));
const claimCells = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../tabular.generateStream", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../tabular.generateStream")>()),
    claimCellsForGeneration: claimCells,
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("../../user/user.service", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getUserModelSettings: vi.fn(),
}));
vi.mock("../../chat/chat.service", () => ({ ASSISTANT_ERROR_MESSAGE: "error" }));

import { resetStreamRunsForTests } from "../../../lib/streamRuns";
import { tableDb } from "../../../__tests__/helpers/tableDb";
import { loadTabularGenerateWork } from "../tabular.generate";
import { startTabularGeneration } from "../tabular.generation";

const ORG = "00000000-0000-4000-8000-000000000001";
const COLUMNS = [{ index: 0, name: "A", prompt: "a" }];

function world(answer: string) {
    const tables = {
        organizations: [{ id: ORG, authorization_epoch: 7 }],
        tabular_reviews: [{ id: "rev-1", org_id: ORG }],
        tabular_cells: [] as Record<string, unknown>[],
    };
    const { db } = tableDb(tables);
    const reserve = vi.fn(async () => ({ data: answer, error: null }));
    const names: string[] = [];
    const rpc = async (name: string) => {
        if (name.endsWith("_firm_key_job")) names.push(name);
        return name === "reserve_firm_key_job" ? reserve() : { data: true, error: null };
    };
    return { db: { from: db.from, rpc } as never, reserve, names };
}

const start = (db: never, apiKeys: Record<string, unknown>) =>
    startTabularGeneration(db, {
        reviewId: "rev-1",
        userId: "user-1",
        userEmail: undefined,
        expectedUpdatedAt: "2026-01-01T00:00:00Z",
        columns: COLUMNS,
        model: "claude-opus-5",
        apiKeys: apiKeys as never,
    });

const firmKey = { claude: "sk-firm", keySources: { claude: "org" } };

beforeEach(() => {
    resetStreamRunsForTests();
    claimCells.mockClear();
});

describe("starting a tabular run and the member's monthly limit on the firm's key", () => {
    it("is refused at the limit with the code, claims no cell, and gives the run back", async () => {
        const w = world("limit");
        const refused = await start(w.db, firmKey);
        expect(refused).toMatchObject({ ok: false, kind: "status", status: 409, body: { code: "firm_key_monthly_limit" } });
        expect(w.reserve).toHaveBeenCalledTimes(1);
        expect(claimCells).not.toHaveBeenCalled();
        // The live run was ended: the same review can start again at once.
        const again = await start(world("ok").db, firmKey);
        expect(again.ok).toBe(true);
    });

    it("reserves once for a run on the firm's key with room", async () => {
        const w = world("ok");
        const started = await start(w.db, firmKey);
        expect(started.ok).toBe(true);
        expect(w.reserve).toHaveBeenCalledTimes(1);
    });

    it("gives the place back for a run with nothing left to extract: no model is called", async () => {
        vi.mocked(loadTabularGenerateWork).mockResolvedValueOnce({
            ok: true,
            data: { rows: [{ id: "row-1", source_document_ids: ["d1"] }], cellMap: new Map([["row-1:0", { status: "done", content: "x" }]]) },
        } as never);
        const w = world("ok");
        expect((await start(w.db, firmKey)).ok).toBe(true);
        expect(w.names).toEqual(["reserve_firm_key_job", "release_firm_key_job"]);
    });

    it("neither reserves nor refuses a run on a person's own key or the deployment's", async () => {
        for (const source of ["user", "env"]) {
            const w = world("limit");
            const started = await start(w.db, { claude: "sk-x", keySources: { claude: source } });
            expect(started.ok).toBe(true);
            expect(w.reserve).not.toHaveBeenCalled();
            resetStreamRunsForTests();
        }
    });
});
