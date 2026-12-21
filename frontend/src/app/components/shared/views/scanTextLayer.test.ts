import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import reading from "./__fixtures__/scanned-deed/reading.json";
import { appendScanTextLayer, ensureEndOfContent } from "./scanTextLayer";
import type { ScanWord } from "@/app/lib/mikeApi";

// A real LandingAI reading (dpt-3-pro-20261111, atomic grounding) of a synthetic scanned deed; see the fixture's README.
const page = (number: number) => reading.words.find((entry) => entry.page === number)!.words as ScanWord[];
const SIZE = { width: 816, height: 1056 };
// Every character is 0.6 em wide, so the width the browser would measure is known.
const CHAR_EM = 0.6;

beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        font: "",
        measureText: (text: string) => ({ width: text.length * CHAR_EM * 100 }),
    } as unknown as CanvasRenderingContext2D);
});
afterEach(() => vi.restoreAllMocks());

/** The page's layer as copying all of it would give it: the text of the spans, with a line break at each <br>. */
const linesOf = (layer: HTMLElement) => {
    const lines = [""];
    for (const node of layer.childNodes) {
        if ((node as HTMLElement).tagName === "BR") lines.push("");
        else lines[lines.length - 1] += node.textContent;
    }
    lines.pop();
    return lines;
};

describe("the text layer of a scanned page", () => {
    it("reads the words line by line, as a text PDF does, and stretches each word to its box", () => {
        const layer = document.createElement("div");
        const spans = appendScanTextLayer(layer, page(1), SIZE);

        // LandingAI sends the words of a line in no steady order (the margin note arrives inside the paragraph beside it):
        // the layer has each line whole, top to bottom, left to right.
        const lines = linesOf(layer);
        expect(lines.slice(0, 3)).toEqual([
            "ESCRITURA PÚBLICA NÚMERO 4.872",
            "En la ciudad de Santiago de Querétaro, a los doce días del mes de agosto de dos",
            "mil veintitrés, ante mí, licenciada Marina Valdés Ortega, titular de la notaría",
        ]);
        expect(lines).toContain("Cuauhtémoc número 905, colonia Centro, y que lo transmite libre de gravamen a");
        expect(lines).toContain("anotó el aviso de");
        expect(spans).toHaveLength(page(1).length);
        // A table is read across, row by row.
        const table = document.createElement("div");
        appendScanTextLayer(table, page(2), SIZE);
        expect(linesOf(table)).toContain("Impuesto sobre adquisición 38.250");

        // Every word's span is as wide as its box once stretched: the width of its text at the font size, times --scale-x.
        // (The first four words are the title, which arrives and is read in the same order; the last one ends its line.)
        for (const index of [0, 1, 2, 3]) {
            const [x0, , x1, , text] = page(1)[index];
            const span = spans[index];
            expect(span.firstChild?.textContent).toBe(text);
            const stretched = text.length * CHAR_EM * parseFloat(span.style.fontSize) * parseFloat(span.style.getPropertyValue("--scale-x"));
            expect(stretched).toBeCloseTo((x1 - x0) * SIZE.width, 1);
            expect(parseFloat(span.style.left)).toBeCloseTo(x0 * SIZE.width, 1);
        }
    });

    it("a press leaves no listener behind on the window once it ends, however it ends", () => {
        const layer = document.createElement("div");
        ensureEndOfContent(layer);
        const signals: AbortSignal[] = [];
        const add = window.addEventListener.bind(window);
        vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: unknown, options?: unknown) => {
            if ((options as { signal?: AbortSignal } | undefined)?.signal) signals.push((options as { signal: AbortSignal }).signal);
            add(type, listener as EventListener, options as AddEventListenerOptions);
        });
        layer.dispatchEvent(new Event("pointerdown"));
        expect(layer.classList.contains("selecting")).toBe(true);
        window.dispatchEvent(new Event("pointerup"));
        expect(layer.classList.contains("selecting")).toBe(false);
        // The `pointercancel` listener went with the `pointerup` one.
        expect(signals).toHaveLength(2);
        expect(signals.every((signal) => signal.aborted)).toBe(true);
    });
});
