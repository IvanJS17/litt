import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadDocumentSummaryPdf, getDocumentSummary, startDocumentSummary } from "./mikeApi";

// The summary tab's client calls: route, method, body and the malformed answer of each.
const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const state = (patch: Record<string, unknown> = {}) => ({
    version_id: "v1", version_number: 1, status: "generating", blocked: null, can_generate: true, error_kind: null,
    summary: null, previous: null, scan_progress: null, page_count: 3, ...patch,
});
const reply = (body: unknown) => fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));

beforeEach(() => fetchMock.mockReset());

describe("document summary API", () => {
    it.each([
        ["state of a version", () => getDocumentSummary("d/1", "v 1"), "GET", "/api/single-documents/d%2F1/summary?version_id=v%201", undefined],
        ["state of the current version", () => getDocumentSummary("d1"), "GET", "/api/single-documents/d1/summary", undefined],
        ["start on open", () => startDocumentSummary("d1", { auto: true, versionId: "v1" }), "POST", "/api/single-documents/d1/summary", { auto: true, version_id: "v1" }],
        ["generate again", () => startDocumentSummary("d1"), "POST", "/api/single-documents/d1/summary", {}],
    ] as const)("%s", async (_name, call, method, url, body) => {
        reply(state());
        await call();
        const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(calledUrl).toBe(url);
        expect(init.method ?? "GET").toBe(method);
        if (body) expect(JSON.parse(init.body as string)).toEqual(body);
        else expect(init.body).toBeUndefined();
    });

    it("downloads the summary of a version as a PDF, in the interface's language", async () => {
        fetchMock.mockImplementation(async () => new Response("%PDF", { status: 200, headers: { "content-disposition": 'attachment; filename="Resumen - a.pdf"' } }));
        await expect(downloadDocumentSummaryPdf("d/1", "v1", "es-MX")).resolves.toMatchObject({ filename: "Resumen - a.pdf" });
        expect(fetchMock.mock.calls[0][0]).toBe("/api/single-documents/d%2F1/summary/pdf?version_id=v1&locale=es-MX");
    });

    it("keeps the accents of the file name, and falls back to the plain one when the encoded one is broken", async () => {
        const named = (encoded: string) =>
            fetchMock.mockImplementation(async () => new Response("%PDF", { status: 200, headers: { "content-disposition": `attachment; filename="Resumen - cop_a.pdf"; filename*=UTF-8''${encoded}` } }));
        named("Resumen%20-%20copia%20de%20escritura%20n%C3%BAm.%204.pdf");
        await expect(downloadDocumentSummaryPdf("d1", "v1", "es-MX")).resolves.toMatchObject({ filename: "Resumen - copia de escritura núm. 4.pdf" });
        named("%E9.pdf");
        await expect(downloadDocumentSummaryPdf("d1", "v1", "es-MX")).resolves.toMatchObject({ filename: "Resumen - cop_a.pdf" });
    });

    it("refuses a malformed answer, and a ready state without its summary", async () => {
        reply({ nothing: true });
        await expect(getDocumentSummary("d1")).rejects.toThrow("Malformed document summary response");
        reply(state({ status: "ready", summary: null }));
        await expect(startDocumentSummary("d1")).rejects.toThrow("Malformed document summary response");
        // An earlier version's summary without its parts is as malformed as this one's.
        reply(state({ previous: { content: { about: [] } } }));
        await expect(getDocumentSummary("d1")).rejects.toThrow("Malformed document summary response");
    });
});
