import { describe, expect, it } from "vitest";
import { everyDay, percentOf, toApiKeyUsage, usagePeriodRange } from "./apiKeyUsage";

const wireRow = (key: string, over: Record<string, unknown> = {}) => ({
    key,
    requests: 1,
    input_tokens: 10,
    output_tokens: 2,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_micros: null,
    cost_partial: false,
    ...over,
});

describe("toApiKeyUsage", () => {
    it("reads the server's answer into the page's shape", () => {
        const usage = toApiKeyUsage({
            org_id: null,
            scope: "own",
            from: "2026-12-01T00:00:00.000Z",
            to: "2027-01-01T00:00:00.000Z",
            totals: wireRow("total"),
            by_day: [wireRow("2026-12-02")],
            by_model: [],
            by_provider: [],
            by_key_source: [],
            by_feature: [],
            by_member: [],
        });
        expect(usage).toMatchObject({ orgId: null, scope: "own", totals: { requests: 1, inputTokens: 10, costMicros: null } });
    });

    it("refuses an answer that is not a usage read, as a mocked unknown address gives", () => {
        expect(toApiKeyUsage([])).toBeNull();
        expect(toApiKeyUsage({})).toBeNull();
        expect(toApiKeyUsage(null)).toBeNull();
    });
});

describe("the range of a period and the days of a range", () => {
    it("asks for no range for the month, and the last days otherwise", () => {
        const now = new Date("2026-12-09T15:00:00Z");
        expect(usagePeriodRange("month", now)).toEqual({});
        expect(usagePeriodRange("7", now)).toEqual({
            from: "2026-12-03T00:00:00.000Z",
            to: "2026-12-10T00:00:00.000Z",
        });
    });

    it("keeps the days with nothing on them", () => {
        const usage = toApiKeyUsage({
            org_id: null,
            scope: "own",
            from: "2026-12-01T00:00:00.000Z",
            to: "2026-12-04T00:00:00.000Z",
            totals: wireRow("total"),
            by_day: [wireRow("2026-12-02")],
            by_model: [],
            by_provider: [],
            by_key_source: [],
            by_feature: [],
            by_member: [],
        })!;
        expect(everyDay(usage).map((day) => [day.key, day.requests])).toEqual([
            ["2026-12-01", 0],
            ["2026-12-02", 1],
            ["2026-12-03", 0],
        ]);
    });
});

describe("an answer with gaps", () => {
    it("reads missing counts as zero and missing lists as empty, and a firm's member without a name as nameless", () => {
        const usage = toApiKeyUsage({
            scope: "firm_keys",
            org_id: "org-1",
            from: "2026-12-01T00:00:00.000Z",
            to: "2026-12-04T00:00:00.000Z",
            totals: {},
            by_member: [{ key: "u-1", cost_micros: 5, cost_partial: true }],
        })!;
        expect(usage.totals).toEqual({
            key: "",
            requests: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            credits: 0,
            costMicros: null,
            costPartial: false,
        });
        expect(usage.byDay).toEqual([]);
        expect(usage.byMember).toEqual([
            expect.objectContaining({ userId: "u-1", name: null, email: null, costMicros: 5, costPartial: true }),
        ]);
        expect(toApiKeyUsage({ totals: {}, from: "a", to: "b", by_member: [{}] })!.byMember[0].userId).toBe("");
        expect(toApiKeyUsage({ totals: {}, from: "a", to: "b" })!.byMember).toEqual([]);
    });

    it("draws only the days with use when the range is too long for a column each, or unreadable", () => {
        const long = toApiKeyUsage({
            totals: wireRow("total"),
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-12-31T00:00:00.000Z",
            by_day: [wireRow("2026-03-01")],
        })!;
        expect(everyDay(long).map((day) => day.key)).toEqual(["2026-03-01"]);
        const unreadable = toApiKeyUsage({ totals: wireRow("total"), from: "soon", to: "later", by_day: [wireRow("2026-03-01")] })!;
        expect(everyDay(unreadable)).toHaveLength(1);
        const reversed = toApiKeyUsage({ totals: wireRow("total"), from: "2026-12-05T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" })!;
        expect(everyDay(reversed)).toEqual([]);
    });

    it("has no percentage of nothing", () => {
        expect(percentOf(5, 0)).toBe(0);
        expect(percentOf(5, 10)).toBe(50);
    });
});
