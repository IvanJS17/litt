import { describe, expect, it, vi } from "vitest";
import { LANDINGAI_ASYNC_MAX_BYTES, LANDINGAI_HOST, LANDINGAI_TOTAL_TIMEOUT_MS, OcrError, parsePdfWithLandingAi, totalTimeoutFor } from "../landingai";
import { estimateOcrCostUsd, splitOcrPages, readOcrPages, OCR_PAGE_BREAK } from "../pages";

// The real LandingAI API is never called: fetch is a mock.
const SECRET = "synthetic-key-0001";
const JOB = "parse-01k04g2b8xv9q3m5n7r2sd4tfe";
const pdf = new Uint8Array([37, 80, 68, 70, 45]);

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const completed = (extra: Record<string, unknown> = {}) =>
    json(200, {
        job_id: JOB,
        status: "completed",
        result: {
            markdown: "uno\n\n<!-- PAGE BREAK -->\n\ndos\n\n<!-- PAGE BREAK -->\n\ntres",
            structure: {
                type: "document",
                children: [
                    { type: "page", grounding: { page: 1, range: { start: 0, end: 3 } } },
                    { type: "page", grounding: { page: 3, range: { start: 52, end: 56 } } },
                ],
            },
            metadata: {
                page_count: 3,
                model_version: "dpt-3-pro-20260710",
                failed_pages: [],
                billing: { service_tier: "standard", total_credits: 5.5 },
                ...extra,
            },
        },
    });
const deps = (fetchImpl: ReturnType<typeof vi.fn>) => ({
    fetch: fetchImpl as unknown as typeof fetch,
    sleep: async () => undefined,
});
// The request body is a multipart stream (not a FormData, which would copy the PDF): read it back as a server would.
const formOf = (init: RequestInit) => new Response(init.body, { headers: init.headers }).formData();
const codeOf = async (promise: Promise<unknown>) => {
    try {
        await promise;
    } catch (error) {
        expect(error).toBeInstanceOf(OcrError);
        return (error as OcrError).code;
    }
    throw new Error("expected a failure");
};

describe("parsePdfWithLandingAi", () => {
    it("creates a standard-tier job, polls it and reads markdown, pages and credits", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB, status: "pending", created_at: "x" }))
            .mockResolvedValueOnce(json(200, { job_id: JOB, status: "processing", progress: 0.4 }))
            .mockResolvedValueOnce(completed());
        const result = await parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock));
        expect(result).toEqual({
            pages: [
                { page: 1, text: "uno" },
                { page: 3, text: "tres" },
            ],
            words: [],
            pageCount: 3,
            failedPages: [],
            credits: 5.5,
            model: "dpt-3-pro-20260710",
        });
        const [createUrl, createInit] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(createUrl).toBe(`${LANDINGAI_HOST}/v2/parse/jobs`);
        expect(createInit.method).toBe("POST");
        expect(createInit.redirect).toBe("manual");
        const form = await formOf(createInit);
        expect((form.get("document") as File).name).toBe("document.pdf");
        expect(new Uint8Array(await (form.get("document") as File).arrayBuffer())).toEqual(pdf);
        expect(form.get("service_tier")).toBe("standard");
        expect(form.get("model")).toBe("dpt-3-pro-20261111");
        expect(JSON.parse(String(form.get("options")))).toEqual({ atomic_grounding: true });
        expect((fetchMock.mock.calls[1] as [string])[0]).toBe(`${LANDINGAI_HOST}/v2/parse/jobs/${JOB}`);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("reads each word with its box from atomic grounding and keeps the stamp and signature marks in the page text", async () => {
        // Synthetic parse job shaped as the docs show (dpt-3-pro-20261111): page nodes hold blocks, a leaf block holds one entry per word.
        const markdown = "Escritura 12\n[stamp: Notaria 5]\n[signature]\n\n<!-- PAGE BREAK -->\n\nSegunda hoja";
        const at = (word: string, from = 0) => {
            const start = Array.from(markdown.slice(0, markdown.indexOf(word, from))).length;
            return { start, end: start + Array.from(word).length };
        };
        const entry = (page: number, word: string, box: [number, number, number, number], from = 0) => ({
            page, range: at(word, from), box: { xmin: box[0], ymin: box[1], xmax: box[2], ymax: box[3] },
        });
        const structure = {
            type: "document",
            children: [
                {
                    type: "page", grounding: { page: 1, range: at("Escritura 12\n[stamp: Notaria 5]\n[signature]") },
                    children: [
                        { type: "text", atomic_grounding: [entry(1, "Escritura", [0.1, 0.1, 0.3, 0.14]), entry(1, "12", [0.31, 0.1, 0.35, 0.14]), entry(1, "Notaria", [0.1, 0.2, 0.2, 0.24]), entry(1, "5", [0.21, 0.2, 0.23, 0.24]), { page: 1, range: { start: 0, end: 0 }, box: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 } }, entry(1, "Escritura", [0.5, 0.5, 0.4, 0.6])] },
                    ],
                },
                { type: "page", grounding: { page: 2, range: at("Segunda hoja") }, children: [{ type: "text", atomic_grounding: [entry(2, "Segunda", [0.1, 0.1, 0.4, 0.15]), entry(2, "hoja", [0.42, 0.1, 0.6, 0.15])] }] },
            ],
        };
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB, status: "pending" }))
            .mockResolvedValueOnce(json(200, { status: "completed", result: { markdown, structure, metadata: { page_count: 2, model_version: "dpt-3-pro-20261111", billing: { total_credits: 2.2 } } } }));
        const result = await parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock));
        // The marks stay in the page's own text, so the assistant still cites "page N".
        expect(result.pages).toEqual([{ page: 1, text: "Escritura 12\n[stamp: Notaria 5]\n[signature]" }, { page: 2, text: "Segunda hoja" }]);
        // Words keep their boxes; an empty range and an inverted box are dropped.
        expect(result.words).toEqual([
            { page: 1, words: [[0.1, 0.1, 0.3, 0.14, "Escritura"], [0.31, 0.1, 0.35, 0.14, "12"], [0.1, 0.2, 0.2, 0.24, "Notaria"], [0.21, 0.2, 0.23, 0.24, "5"]] },
            { page: 2, words: [[0.1, 0.1, 0.4, 0.15, "Segunda"], [0.42, 0.1, 0.6, 0.15, "hoja"]] },
        ]);
    });

    it("asks LandingAI for only the requested pages and places the reading on them", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB, status: "pending" }))
            .mockResolvedValueOnce(
                // No structure: the markers separate just the two requested pages (2 and 5 of 6).
                json(200, { status: "completed", result: { markdown: "dos\n\n<!-- PAGE BREAK -->\n\ncinco", metadata: { page_count: 6 } } }),
            );
        const result = await parsePdfWithLandingAi(SECRET, pdf, { ...deps(fetchMock), pages: [2, 5] });
        const form = await formOf((fetchMock.mock.calls[0] as [string, RequestInit])[1]);
        expect(JSON.parse(String(form.get("options")))).toEqual({ atomic_grounding: true, pages: [2, 5] });
        expect(result.pages).toEqual([{ page: 2, text: "dos" }, { page: 5, text: "cinco" }]);
    });

    it("keeps the pages LandingAI failed on a partial (206) result", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB, status: "pending" }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        status: "completed",
                        result: { markdown: "a\n\n<!-- PAGE BREAK -->\n\nb\n\n<!-- PAGE BREAK -->\n\nc", metadata: { page_count: 3, failed_pages: [2, "x", 0] } },
                    }),
                    { status: 206 },
                ),
            );
        const result = await parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock));
        expect(result.failedPages).toEqual([2]);
        expect(result.credits).toBe(0);
        // No structure: the page-break marker still gives each passage its real page.
        expect(result.pages).toEqual([{ page: 1, text: "a" }, { page: 2, text: "b" }, { page: 3, text: "c" }]);
    });

    it.each([
        [401, "ocr_key_invalid"],
        [403, "ocr_key_invalid"],
        [402, "ocr_no_credits"],
        [413, "ocr_too_large"],
        [422, "ocr_not_supported"],
        [429, "ocr_unavailable"],
        [503, "ocr_unavailable"],
    ])("maps HTTP %i to %s and does not retry it", async (status, code) => {
        const fetchMock = vi.fn().mockResolvedValue(json(status, { code: "x", message: SECRET }));
        expect(await codeOf(parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock)))).toBe(code);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("maps a failed job by its code", async () => {
        for (const [jobCode, code] of [
            ["encrypted_pdf_password_required", "ocr_not_supported"],
            ["corrupt_pdf", "ocr_not_supported"],
            ["ParseImageTooLarge", "ocr_too_large"],
            ["internal", "ocr_unavailable"],
        ] as const) {
            const fetchMock = vi
                .fn()
                .mockResolvedValueOnce(json(202, { job_id: JOB, status: "pending" }))
                .mockResolvedValueOnce(json(200, { status: "failed", error: { code: jobCode, message: "m" } }));
            expect(await codeOf(parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock)))).toBe(code);
        }
    });

    it("treats a network failure, a redirect and a malformed answer as unavailable", async () => {
        expect(
            await codeOf(parsePdfWithLandingAi(SECRET, pdf, deps(vi.fn().mockRejectedValue(new TypeError("boom"))))),
        ).toBe("ocr_unavailable");
        expect(
            await codeOf(
                parsePdfWithLandingAi(
                    SECRET,
                    pdf,
                    deps(vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://evil.example" } }))),
                ),
            ),
        ).toBe("ocr_unavailable");
        expect(
            await codeOf(parsePdfWithLandingAi(SECRET, pdf, deps(vi.fn().mockResolvedValue(json(202, { job_id: "../x" }))))),
        ).toBe("ocr_unavailable");
        expect(
            await codeOf(
                parsePdfWithLandingAi(
                    SECRET,
                    pdf,
                    deps(
                        vi
                            .fn()
                            .mockResolvedValueOnce(json(202, { job_id: JOB }))
                            .mockResolvedValueOnce(json(200, { status: "completed", output_url: "https://x" })),
                    ),
                ),
            ),
        ).toBe("ocr_unavailable");
    });

    it("refuses a reading it cannot place on real pages", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB }))
            .mockResolvedValueOnce(json(200, { status: "completed", result: { markdown: "sin saltos\n\n<!-- PAGE BREAK -->\n\nmás", metadata: { page_count: 5 } } }));
        expect(await codeOf(parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock)))).toBe("ocr_unavailable");
    });

    it("gives up when the total time passes", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB }))
            .mockImplementation(async () => json(200, { status: "processing" }));
        const code = await codeOf(
            parsePdfWithLandingAi(SECRET, pdf, {
                fetch: fetchMock as unknown as typeof fetch,
                sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
                totalTimeoutMs: 20,
            }),
        );
        expect(code).toBe("ocr_unavailable");
    });

    it("marks a failure after LandingAI took the file as submitted, and one before it as not", async () => {
        let error: unknown;
        const after = vi.fn().mockResolvedValueOnce(json(202, { job_id: JOB })).mockResolvedValueOnce(json(500, {}));
        await parsePdfWithLandingAi(SECRET, pdf, deps(after)).catch((e) => (error = e));
        expect(error).toMatchObject({ code: "ocr_unavailable", submitted: true });
        await parsePdfWithLandingAi(SECRET, pdf, deps(vi.fn().mockResolvedValue(json(503, {})))).catch((e) => (error = e));
        expect(error).toMatchObject({ code: "ocr_unavailable", submitted: false });
    });

    it("marks a 2xx whose body cannot be used as submitted, so it is never sent again by itself", async () => {
        const unreadable = vi.fn().mockResolvedValue(new Response("not json", { status: 202 }));
        expect(await parsePdfWithLandingAi(SECRET, pdf, deps(unreadable)).catch((e) => e)).toMatchObject({ code: "ocr_unavailable", submitted: true });
        const noJobId = vi.fn().mockResolvedValue(json(202, { status: "pending" }));
        expect(await parsePdfWithLandingAi(SECRET, pdf, deps(noJobId)).catch((e) => e)).toMatchObject({ code: "ocr_unavailable", submitted: true });
    });

    it("grows the total time with the file so the send does not eat the polling time", () => {
        expect(totalTimeoutFor(1)).toBe(LANDINGAI_TOTAL_TIMEOUT_MS + 1000);
        expect(totalTimeoutFor(100 * 1024 * 1024)).toBe(LANDINGAI_TOTAL_TIMEOUT_MS + 100_000);
    });

    it("refuses an empty, an oversize or a keyless request before anything is sent", async () => {
        const fetchMock = vi.fn();
        expect(await codeOf(parsePdfWithLandingAi(SECRET, new Uint8Array(0), deps(fetchMock)))).toBe("ocr_not_supported");
        expect(await codeOf(parsePdfWithLandingAi("  ", pdf, deps(fetchMock)))).toBe("ocr_key_invalid");
        const big = { byteLength: LANDINGAI_ASYNC_MAX_BYTES + 1 } as unknown as Uint8Array;
        expect(await codeOf(parsePdfWithLandingAi(SECRET, big, deps(fetchMock)))).toBe("ocr_too_large");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends a PDF over 50 MiB: only an async job's own limit refuses a file", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(202, { job_id: JOB, status: "pending", created_at: "x" }))
            .mockResolvedValueOnce(completed());
        const big = new Uint8Array(60 * 1024 * 1024);
        await parsePdfWithLandingAi(SECRET, big, deps(fetchMock));
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        const form = await formOf(init);
        expect((form.get("document") as Blob).size).toBe(big.byteLength);
        // the declared length is the real one, so the server can take a body it cannot buffer
        expect(Number((init.headers as Record<string, string>)["content-length"])).toBeGreaterThan(big.byteLength);
    });

    it("sends the key only as a header and never puts it in an error", async () => {
        const fetchMock = vi.fn().mockResolvedValue(json(401, { message: SECRET }));
        let caught: unknown;
        try {
            await parsePdfWithLandingAi(SECRET, pdf, deps(fetchMock));
        } catch (error) {
            caught = error;
        }
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect((init.headers as Record<string, string>).authorization).toContain(SECRET);
        expect(String((await formOf(init)).get("options"))).not.toContain(SECRET);
        expect(JSON.stringify(caught, Object.getOwnPropertyNames(caught as object))).not.toContain(SECRET);
    });
});

describe("page helpers", () => {
    it("estimates about one cent per page", () => {
        expect(estimateOcrCostUsd(7)).toBe(0.07);
        expect(estimateOcrCostUsd(0)).toBe(0);
    });

    it("splits the markdown per page, or says it cannot", () => {
        const md = ["uno", "dos", "tres"].join(`\n\n${OCR_PAGE_BREAK}\n\n`) + `\n\n${OCR_PAGE_BREAK}`;
        expect(splitOcrPages(md, 3)).toEqual(["uno", "dos", "tres"]);
        expect(splitOcrPages("solo una", 1)).toEqual(["solo una"]);
        expect(splitOcrPages(md, 2)).toBeNull();
        expect(splitOcrPages(md, 0)).toBeNull();
    });

    it("reads pages by their structure ranges in code points, ignoring malformed nodes", () => {
        const md = "😀 uno\n\n<!-- PAGE BREAK -->\n\ndos";
        const structure = { children: [
            { type: "page", grounding: { page: 1, range: { start: 0, end: 5 } } },
            { type: "page", grounding: { page: 2, range: { start: 6, end: 9999 } } },
            { type: "block", grounding: { page: 2, range: { start: 0, end: 1 } } },
        ] };
        expect(readOcrPages(md, structure, 2)).toEqual([{ page: 1, text: "😀 uno" }]);
        expect(readOcrPages("solo", { children: [] }, 1)).toEqual([{ page: 1, text: "solo" }]);
        expect(readOcrPages("a", null, 2)).toBeNull();
    });
});
