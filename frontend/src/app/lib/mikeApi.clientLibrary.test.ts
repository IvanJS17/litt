import { beforeEach, describe, expect, it, vi } from "vitest";
import { getClientLibrary, markClientLibraryDocument, unmarkClientLibraryDocument } from "./mikeApi";
import { setStepUpRunner } from "./stepUpRunner";

// The client library calls: route, method and body, identifiers encoded, the
// two writes go through the second-factor prompt, and a malformed reply is a
// failure rather than an empty library.
const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const reply = (body: unknown, status = 200) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
};
const goodLibrary = { retainer: true, can_write: true, pieces: [] };
const marked = { document_id: "d 1", version_id: "v 2", marked: true, changed: true };
const unmarked = { document_id: "d 1", version_id: null, marked: false, changed: true };

beforeEach(() => {
    fetchMock.mockReset();
    setStepUpRunner(null);
});

const BASE = "/api/projects/p%201/client-library";
describe("client library API", () => {
    it("reads the library of a project", async () => {
        reply(goodLibrary);
        expect(await getClientLibrary("p 1")).toEqual(goodLibrary);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(BASE);
        expect(init.method ?? "GET").toBe("GET");
    });

    it("marks a version with a PUT that names it, through the second-factor prompt", async () => {
        reply(marked);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        expect(await markClientLibraryDocument("p 1", "d 1", "v 2")).toEqual(marked);
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/documents/d%201`);
        expect(init.method).toBe("PUT");
        expect(JSON.parse(init.body as string)).toEqual({ version_id: "v 2" });
    });

    it("removes a mark with a DELETE, through the second-factor prompt", async () => {
        reply(unmarked);
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        expect(await unmarkClientLibraryDocument("p 1", "d 1")).toEqual(unmarked);
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/documents/d%201`);
        expect(init.method).toBe("DELETE");
        expect(init.body).toBeUndefined();
    });

    it.each([
        ["a library that is not one", () => getClientLibrary("p"), { retainer: true }],
        ["a mark that did not mark", () => markClientLibraryDocument("p", "d", "v"), { marked: false }],
        ["a removal that did not remove", () => unmarkClientLibraryDocument("p", "d"), { marked: true }],
    ] as const)("rejects %s", async (_name, call, answer) => {
        reply(answer);
        await expect(call()).rejects.toThrow("Malformed client library response");
    });
});
