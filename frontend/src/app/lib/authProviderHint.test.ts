import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAuthProviderHint } from "./authProviderHint";

const fetchMock = vi.fn();

beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("API_BASE_URL", "https://backend.example.test/base/");
});

afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("readAuthProviderHint", () => {
    it("reads the two provider flags from the API, cached rather than per request", async () => {
        fetchMock.mockResolvedValue(Response.json({ sso: false, google: true, inviteOnly: true }));

        // inviteOnly stays with the browser's own check.
        await expect(readAuthProviderHint()).resolves.toEqual({ sso: false, google: true });

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { next?: unknown }];
        expect(url).toBe("https://backend.example.test/base/auth/providers");
        // A per-request (`no-store`) read would turn the static sign-in
        // pages into dynamic ones that wait on the API.
        expect(init.next).toEqual({ revalidate: 60 });
        expect(init.cache).toBeUndefined();
    });

    it.each([
        ["the API answers with an error", () => fetchMock.mockResolvedValue(new Response(null, { status: 503 }))],
        ["the API is unreachable", () => fetchMock.mockRejectedValue(new TypeError("fetch failed"))],
        ["the answer is not the expected shape", () => fetchMock.mockResolvedValue(Response.json({ sso: "yes" }))],
        ["the google flag is neither a boolean nor null", () => fetchMock.mockResolvedValue(Response.json({ sso: true, google: "yes" }))],
    ])("has no hint when %s", async (_name, arrange) => {
        arrange();
        await expect(readAuthProviderHint()).resolves.toBeNull();
    });
});
