import { beforeEach, describe, expect, it, vi } from "vitest";

import { getApiKeyUsage } from "./mikeApi";

// The use of AI keys: the route, the range and the organization asked for.

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const answer = (over: Record<string, unknown> = {}) => ({
    org_id: null,
    scope: "own",
    from: "2026-12-01T00:00:00.000Z",
    to: "2027-01-01T00:00:00.000Z",
    totals: { key: "total", requests: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_micros: null, cost_partial: false },
    by_day: [], by_model: [], by_provider: [], by_key_source: [], by_feature: [], by_member: [],
    ...over,
});

beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(answer()), { status: 200 }));
});

describe("getApiKeyUsage", () => {
    it("asks for a person's own use with no query", async () => {
        const usage = await getApiKeyUsage({ orgId: null });
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe("/api/usage");
        expect(usage.scope).toBe("own");
    });

    it("asks for a firm's use over a range, the organization encoded", async () => {
        await getApiKeyUsage({ orgId: "o 1", from: "2026-12-01", to: "2026-12-08" });
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe("/api/usage?org_id=o+1&from=2026-12-01&to=2026-12-08");
    });

    it("refuses an answer that is not a usage read", async () => {
        fetchMock.mockImplementation(async () => new Response("[]", { status: 200 }));
        await expect(getApiKeyUsage({ orgId: null })).rejects.toThrow();
    });
});
