import { beforeEach, describe, expect, it, vi } from "vitest";

import { getFirmKeyUsage, setMemberFirmKeyLimit } from "./mikeApi";

// The monthly limit per member on the firm's key: route, method and body,
// identifiers encoded.

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ month: "2026-12", members: [] }), { status: 200 }));
});

describe("firm key limit API", () => {
    it.each([
        ["read", () => getFirmKeyUsage("o 1"), "/api/orgs/o%201/firm-key-usage", "GET", undefined],
        ["set", () => setMemberFirmKeyLimit("o 1", "u/2", 12), "/api/orgs/o%201/members/u%2F2/firm-key-limit", "PUT", { monthly_limit: 12 }],
        ["zero", () => setMemberFirmKeyLimit("o 1", "u/2", 0), "/api/orgs/o%201/members/u%2F2/firm-key-limit", "PUT", { monthly_limit: 0 }],
        ["remove", () => setMemberFirmKeyLimit("o 1", "u/2", null), "/api/orgs/o%201/members/u%2F2/firm-key-limit", "PUT", { monthly_limit: null }],
    ] as const)("%s", async (_name, call, path, method, body) => {
        await call();
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(path);
        expect(init.method ?? "GET").toBe(method);
        if (body) expect(JSON.parse(init.body as string)).toEqual(body);
        else expect(init.body).toBeUndefined();
    });
});
