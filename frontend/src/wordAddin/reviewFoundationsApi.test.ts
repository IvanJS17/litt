/** The Word add-in's calls for «Revisar fundamentos»: what travels, and the confirmation that travels with it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("Word add-in review calls", () => {
    it("asks whether the button is offered, and sends the text with the confirmation", async () => {
        const { getReviewFoundationsAvailability, reviewWordFoundations } = await import(
            "../../../word-addin/src/taskpane/api/mikeApi"
        );
        fetchMock.mockResolvedValueOnce(json({ available: true }));
        await expect(getReviewFoundationsAvailability()).resolves.toBe(true);
        expect(fetchMock.mock.calls[0][0]).toMatch(/\/documents\/review-foundations$/);

        fetchMock.mockResolvedValueOnce(json({ available: false }));
        await expect(getReviewFoundationsAvailability()).resolves.toBe(false);

        fetchMock.mockResolvedValueOnce(json({ status: "unavailable", failure: "failed" }));
        await expect(reviewWordFoundations("Art. 47")).resolves.toEqual({ status: "unavailable", failure: "failed" });
        const [url, init] = fetchMock.mock.calls[2];
        expect(url).toMatch(/\/documents\/review-foundations$/);
        expect(init.method).toBe("POST");
        expect(JSON.parse(init.body)).toEqual({ text: "Art. 47", confirmed: true });
    });

    it("throws, with the server's code, when the server refuses", async () => {
        const { getReviewFoundationsAvailability, reviewWordFoundations } = await import(
            "../../../word-addin/src/taskpane/api/mikeApi"
        );
        fetchMock.mockResolvedValueOnce(json({ code: "review_text_too_large", detail: "too long" }, 422));
        await expect(reviewWordFoundations("x")).rejects.toMatchObject({ code: "review_text_too_large" });
        fetchMock.mockResolvedValueOnce(json({ detail: "no" }, 404));
        await expect(getReviewFoundationsAvailability()).rejects.toBeTruthy();
    });
});
