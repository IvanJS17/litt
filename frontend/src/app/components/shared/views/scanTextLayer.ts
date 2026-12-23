import type { ScanWord } from "@/app/lib/mikeApi";
import { orderTextItemLines, type TextItemGeometry } from "./pdfTextOrder";

/**
 * The invisible text layer of a scanned page.
 *
 * A text PDF gets one span per text item from pdf.js, in reading order, each
 * stretched (`--scale-x`) so its glyphs cover the item's width, with a `<br>`
 * after each line. A scan gets the same thing from the words a scan reading kept
 * with their boxes: words grouped into lines and ordered with the extractor's own
 * `orderTextItemLines`, each span sized from its line and stretched to its word's
 * box. A drag then selects contiguous text, the highlight sits on the words, and
 * copy gives lines with spaces and newlines, as on a text PDF.
 */

/** The width the line grouping reasons in, so its point thresholds do not depend on the zoom. */
const ORDER_PAGE_WIDTH = 600;
/** Size the text is measured at; the width is linear in the font size, and a big size keeps the rounding small. */
const MEASURE_FONT_PX = 100;
export const SCAN_FONT_FAMILY = "sans-serif";

type Size = { width: number; height: number };

/** One word's text as it is placed in the layer: no line breaks or runs of spaces. */
export const scanWordText = (word: ScanWord): string => word[4].replace(/\s+/g, " ").trim();

/** Indices into `words` grouped in lines, lines and words in reading order. Words without text are left out. */
export function orderScanWords(words: readonly ScanWord[], size: Size): number[][] {
    const kept: number[] = [];
    words.forEach((word, index) => {
        if (scanWordText(word)) kept.push(index);
    });
    const aspect = size.width > 0 ? size.height / size.width : 1;
    // The boxes of one line differ in height (a "p" hangs below, an "l" rises above), so neither their top, their
    // bottom nor their middle is the same from one word to the next. Words are on the same line when their boxes
    // overlap by at least half of the smaller one, and a line is as high as the average of its words.
    const middle = (index: number) => words[index][1] + words[index][3];
    const lines: { top: number; bottom: number; count: number; members: number[] }[] = [];
    for (const index of kept.slice().sort((a, b) => middle(a) - middle(b))) {
        const [, top, , bottom] = words[index];
        const line = lines[lines.length - 1];
        const overlap = line ? Math.min(bottom, line.bottom) - Math.max(top, line.top) : -1;
        if (line && overlap >= 0.5 * Math.min(bottom - top, line.bottom - line.top)) {
            line.top = (line.top * line.count + top) / (line.count + 1);
            line.bottom = (line.bottom * line.count + bottom) / (line.count + 1);
            line.count += 1;
            line.members.push(index);
        } else {
            lines.push({ top, bottom, count: 1, members: [index] });
        }
    }
    const geometry: TextItemGeometry[] = new Array(words.length);
    const typical = median(kept.map((index) => (words[index][3] - words[index][1]) * ORDER_PAGE_WIDTH * aspect));
    for (const line of lines) {
        for (const index of line.members) {
            // The grouping sees every word of a line at the same baseline (growing upward) and the same height; what
            // it still decides is the columns.
            geometry[index] = {
                x: words[index][0] * ORDER_PAGE_WIDTH,
                y: (1 - (line.top + line.bottom) / 2) * ORDER_PAGE_WIDTH * aspect,
                w: (words[index][2] - words[index][0]) * ORDER_PAGE_WIDTH,
                h: typical,
            };
        }
    }
    return orderTextItemLines(kept.map((index) => geometry[index])).map((line) => line.map((index) => kept[index]));
}

/** The words of the page in reading order, one string per line. */
export function scanLineTexts(words: readonly ScanWord[], size: Size): string[] {
    return orderScanWords(words, size).map((line) => line.map((index) => scanWordText(words[index])).join(" "));
}

let measureContext: CanvasRenderingContext2D | null | undefined;

/** The width of `text` in the layer's font at `fontPx`, or 0 when there is no canvas to measure with. */
function measureTextWidth(text: string, fontPx: number): number {
    if (measureContext === undefined) {
        measureContext = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    }
    if (!measureContext || typeof measureContext.measureText !== "function") return 0;
    measureContext.font = `${MEASURE_FONT_PX}px ${SCAN_FONT_FAMILY}`;
    return (measureContext.measureText(text).width * fontPx) / MEASURE_FONT_PX;
}

const median = (values: number[]) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * pdf.js's "end of content" element: when a drag starts, it is stretched over the
 * whole layer so the selection ends at it instead of jumping to whatever lies
 * under the pointer in the gaps between words. Idempotent; always the last child.
 */
export function ensureEndOfContent(layer: HTMLElement): HTMLElement {
    const existing = layer.querySelector<HTMLElement>(":scope > .endOfContent");
    if (existing) return existing;
    const end = document.createElement("div");
    end.className = "endOfContent";
    layer.appendChild(end);
    let press: AbortController | null = null;
    layer.addEventListener("pointerdown", () => {
        layer.classList.add("selecting");
        // One pair of listeners per press, both removed when either fires (or the next press starts): a
        // `pointercancel` that never comes would otherwise keep the layer alive.
        press?.abort();
        const own = new AbortController();
        press = own;
        const stop = () => {
            own.abort();
            layer.classList.remove("selecting");
        };
        window.addEventListener("pointerup", stop, { signal: own.signal });
        window.addEventListener("pointercancel", stop, { signal: own.signal });
    });
    return end;
}

/**
 * Draw the words of a scanned page into its text layer and return the spans, in
 * reading order. `size` is the page's size in CSS pixels at the current zoom; the
 * boxes are fractions of the page. The words are text only (`textContent`), never markup.
 */
export function appendScanTextLayer(layer: HTMLElement, words: readonly ScanWord[], size: Size): HTMLElement[] {
    const spans: HTMLElement[] = [];
    const end = layer.querySelector<HTMLElement>(":scope > .endOfContent");
    for (const line of orderScanWords(words, size)) {
        // One band per line, like the line of a text PDF: the middle of its words' boxes, as tall as their median.
        const height = median(line.map((index) => (words[index][3] - words[index][1]) * size.height));
        const middle = median(line.map((index) => ((words[index][1] + words[index][3]) / 2) * size.height));
        line.forEach((index, position) => {
            const word = words[index];
            const text = scanWordText(word);
            const span = document.createElement("span");
            span.className = "pdf-text-item";
            span.dataset.scanWord = "true";
            span.textContent = text;
            if (position < line.length - 1) {
                // The space after each word but the last keeps copied text readable, as the spaces of a text PDF do. It
                // takes no room (font size 0): a space with width would paint its own bit of the selection over the
                // next word's, and the highlight would no longer be the word's.
                const space = document.createElement("span");
                space.textContent = " ";
                space.style.fontSize = "0";
                span.appendChild(space);
            }
            span.style.left = `${word[0] * size.width}px`;
            span.style.top = `${middle - height / 2}px`;
            span.style.fontSize = `${height}px`;
            span.style.lineHeight = "1";
            span.style.fontFamily = SCAN_FONT_FAMILY;
            // Stretch the glyphs so the word is as wide as its box: the selection highlight covers the word.
            const measured = measureTextWidth(text, height);
            span.style.setProperty("--scale-x", String(measured > 0 ? ((word[2] - word[0]) * size.width) / measured : 1));
            layer.insertBefore(span, end);
            spans.push(span);
        });
        const lineBreak = document.createElement("br");
        lineBreak.setAttribute("role", "presentation");
        layer.insertBefore(lineBreak, end);
    }
    return spans;
}
