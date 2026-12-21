import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfView } from "./PdfView";

// Three pages: 1 and 2 have their own text, 3 is a scan whose words come from its reading. Only page 1 is drawn at first.
const mocks = vi.hoisted(() => ({
    words: new Map<number, [number, number, number, number, string][]>(),
    text: { 1: "Notaría de Querétaro", 2: "Otra cosa" } as Record<number, string>,
    pageDelay: 0,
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
                numPages: 3,
                getPage: async (number: number) => {
                    if (mocks.pageDelay) await new Promise((resolve) => setTimeout(resolve, mocks.pageDelay));
                    return {
                    getViewport: () => ({ width: 200, height: 100 }),
                    render: () => ({ promise: Promise.resolve(), cancel() {} }),
                    streamTextContent: () =>
                        new ReadableStream({
                            start(controller) {
                                const str = mocks.text[number];
                                if (str) controller.enqueue({ items: [{ str, transform: [1, 0, 0, 10, 0, 0], width: 80, height: 10 }] });
                                controller.close();
                            },
                        }),
                    };
                },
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
    mocks.words = new Map([[3, [[0.1, 0.1, 0.6, 0.2, "QUERETARO"], [0.65, 0.1, 0.9, 0.2, "final"]]]]);
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    HTMLElement.prototype.scrollTo = vi.fn();
    // jsdom has no layout: a range answers with a box in view.
    Range.prototype.getBoundingClientRect = () => new DOMRect(0, 200, 40, 10);
});
afterEach(() => {
    mocks.pageDelay = 0;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const page = (container: HTMLElement, number: number) => container.querySelectorAll(".pdf-page-wrapper")[number - 1];

describe("searching inside the viewer", () => {
    it("Ctrl+F in the viewer opens its own search bar and keeps the browser's closed", async () => {
        const { container } = render(<PdfView doc={{ document_id: "doc" }} />);
        await waitFor(() => expect(page(container, 1)?.querySelector(".pdf-text-layer")).not.toBeNull());
        expect(screen.queryByRole("search")).toBeNull();

        // Not cancelled (the browser would open its own) when the person is typing in a field outside the viewer.
        const outside = document.createElement("input");
        document.body.appendChild(outside);
        expect(fireEvent.keyDown(outside, { key: "f", ctrlKey: true })).toBe(true);
        outside.remove();

        // fireEvent returns false when the default action was prevented.
        expect(fireEvent.keyDown(container.querySelector("[data-document-scroll-viewport]")!, { key: "f", metaKey: true })).toBe(false);
        const input = await screen.findByRole("searchbox", { name: "Search in the document" });
        await waitFor(() => expect(document.activeElement).toBe(input));

        // Escape closes it.
        fireEvent.keyDown(input, { key: "Escape" });
        expect(screen.queryByRole("search")).toBeNull();
    });

    it("finds a word without accents on a text page and on a scanned page that is not drawn yet, and goes to it", async () => {
        const { container } = render(<PdfView doc={{ document_id: "doc" }} />);
        await waitFor(() => expect(page(container, 1)?.querySelector(".pdf-text-layer")).not.toBeNull());
        expect(page(container, 3).querySelector(".pdf-text-layer")).toBeNull();

        fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
        const input = await screen.findByRole("searchbox");
        fireEvent.change(input, { target: { value: "queretaro" } });
        // Page 1 ("Querétaro", with its accent) and page 3 (a scan: "QUERETARO", capitals).
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 of 2"));
        expect(page(container, 3).querySelector(".pdf-text-layer")).toBeNull();

        fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
        // Going to the match draws the lazy page: its scan words are there to be highlighted.
        await waitFor(() => expect(page(container, 3).querySelector("[data-scan-word]")?.textContent).toBe("QUERETARO "));
        await act(async () => {});
        fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 of 2"));
    });

    it("a viewer that cannot be seen (an inactive tab) does not take Ctrl+F from outside; the visible one does", async () => {
        const { container } = render(
            <>
                <div data-testid="shown"><PdfView doc={{ document_id: "doc" }} /></div>
                <div data-testid="hidden" style={{ visibility: "hidden" }}><PdfView doc={{ document_id: "doc" }} /></div>
                <button>outside</button>
            </>,
        );
        await waitFor(() => expect(container.querySelectorAll(".pdf-text-layer").length).toBe(2));
        const hiddenOnly = container.querySelector('[data-testid="hidden"]')!;
        const outside = screen.getByRole("button", { name: "outside" });

        // The hidden viewer mounted last, which is how it used to end up as "the one in use".
        expect(fireEvent.keyDown(outside, { key: "f", ctrlKey: true })).toBe(false);
        await waitFor(() => expect(container.querySelector('[data-testid="shown"] [role="search"]')).not.toBeNull());
        expect(hiddenOnly.querySelector('[role="search"]')).toBeNull();
    });

    it("a search typed while the pages are still being built is run again when they exist", async () => {
        mocks.pageDelay = 120;
        const { container } = render(<PdfView doc={{ document_id: "doc" }} />);
        fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
        const input = await screen.findByRole("searchbox");
        fireEvent.change(input, { target: { value: "otra cosa" } });
        // Not «No results» while there is nothing to search yet.
        expect(screen.getByRole("status")).not.toHaveTextContent("No results");
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 of 1"), { timeout: 4000 });
        expect(container.querySelectorAll(".pdf-page-wrapper")).toHaveLength(3);
    });
});
