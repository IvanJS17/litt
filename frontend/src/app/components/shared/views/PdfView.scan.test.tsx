import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfView } from "./PdfView";

// A two-page PDF: page 1 is a scan (the PDF has no text on it), page 2 has its own text layer.
const mocks = vi.hoisted(() => ({
    words: new Map<number, [number, number, number, number, string][]>(),
    observer: null as IntersectionObserverCallback | null,
}));
// As the real hook, which keeps its result in state: the same object on every render.
vi.mock("@/app/hooks/useFetchSingleDoc", () => {
    const result = { type: "pdf", buffer: new ArrayBuffer(4) };
    return { useFetchSingleDoc: () => ({ result, loading: false, error: null }) };
});
vi.mock("@/app/hooks/useScanWords", () => ({ useScanWords: () => ({ words: mocks.words, reading: null }) }));
vi.mock("./highlightQuote", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./highlightQuote")>()),
    getPdfJs: async () => ({
        getDocument: () => ({
            promise: Promise.resolve({
                numPages: 2,
                getPage: async (number: number) => ({
                    getViewport: () => ({ width: 200, height: 100 }),
                    render: () => ({ promise: Promise.resolve(), cancel() {} }),
                    streamTextContent: () =>
                        new ReadableStream({
                            start(controller) {
                                if (number === 2) controller.enqueue({ items: [{ str: "Texto propio", transform: [1, 0, 0, 10, 0, 0], width: 80, height: 10 }] });
                                controller.close();
                            },
                        }),
                }),
            }),
            destroy: async () => {},
        }),
        TextLayer: class {
            static cleanup() {}
            textDivs: HTMLElement[] = [];
            constructor(private options: { textContentSource: ReadableStream<{ items: { str: string }[] }>; container: HTMLElement }) {}
            async render() {
                const reader = this.options.textContentSource.getReader();
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    for (const item of value.items) {
                        const span = document.createElement("span");
                        span.textContent = item.str;
                        this.textDivs.push(span);
                        this.options.container.appendChild(span);
                    }
                }
            }
        },
    }),
}));

beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: IntersectionObserverCallback) { mocks.observer = callback; } observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    HTMLElement.prototype.scrollTo = vi.fn();
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("a scanned page in the viewer", () => {
    it("gets an invisible, selectable text layer from the words of its reading, placed by their boxes; a page with its own text is untouched", async () => {
        mocks.words = new Map([
            [1, [[0.1, 0.2, 0.5, 0.3, "Escritura"], [0.55, 0.2, 0.7, 0.3, "pública"]]],
            [2, [[0.1, 0.1, 0.2, 0.2, "ajeno"]]],
        ]);
        const { container } = render(<PdfView doc={{ document_id: "doc" }} />);
        const layer = (page: number) => container.querySelectorAll(".pdf-page-wrapper")[page - 1]?.querySelector(".pdf-text-layer");
        await waitFor(() => expect(layer(1)?.querySelectorAll("[data-scan-word]")).toHaveLength(2));
        const [first, second] = [...layer(1)!.querySelectorAll<HTMLElement>("[data-scan-word]")];
        // Selectable text with the page's own text-layer class (transparent, selectable), and the box in pixels of the 200x100 page.
        expect(first.className).toBe("pdf-text-item");
        expect(layer(1)!.textContent).toBe("Escritura pública");
        expect(first.style.left).toBe("20px");
        expect(first.style.top).toBe("20px");
        // Sized from the box (10 px high) and stretched to it, as pdf.js does for text; the width itself is not set.
        expect(first.style.fontSize).toBe("10px");
        expect(first.style.getPropertyValue("--scale-x")).not.toBe("");
        expect(second.style.left).toBe("110px");
        // Page 2 has its own text: its layer is what pdf.js drew, with no scan words added.
        // The viewer draws once more after its first resize measure: scroll page 2 into view after that.
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300));
        });
        await act(async () => {
            const target = container.querySelector('[data-page="2"]')!;
            mocks.observer!([{ target, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
        });
        await waitFor(() => expect(layer(2)?.textContent).toBe("Texto propio"));
        await waitFor(() => expect(layer(1)?.querySelectorAll("[data-scan-word]")).toHaveLength(2));
        expect(layer(2)?.querySelector("[data-scan-word]") ?? null).toBeNull();
    });

    it("finds a citation once the words arrive, on a page other than the cited one", async () => {
        mocks.words = null as never;
        const view = () => <PdfView doc={{ document_id: "doc" }} quotes={[{ page: 2, quote: "Escritura pública" }]} />;
        const { container, rerender } = render(view());
        await waitFor(() => expect(container.querySelector('[data-page="2"] .pdf-text-layer')).not.toBeNull());
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
        expect(container.querySelector(".pdf-text-highlight")).toBeNull();
        mocks.words = new Map([[1, [[0.1, 0.2, 0.5, 0.3, "Escritura"], [0.55, 0.2, 0.7, 0.3, "pública"]]]]);
        rerender(view());
        await waitFor(() => expect([...container.querySelectorAll('[data-page="1"] .pdf-text-highlight')].map((node) => node.textContent)).toEqual(["Escritura", "pública"].map((word) => expect.stringContaining(word))));
    });
});
