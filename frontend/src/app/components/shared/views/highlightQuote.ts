import { locatePdfQuoteSegment, normalizePdfQuoteText, pdfQuoteSegments } from "./pdfQuoteSearch";
let pdfjsLib: typeof import("pdfjs-dist") | null = null;

export async function getPdfJs() {
    if (pdfjsLib) return pdfjsLib;
    pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
    ).toString();
    return pdfjsLib;
}

// Served by the app itself: scripts/copyPdfViewerAssets.mjs publishes these
// directories of the installed pdfjs-dist under public/pdfjs/ before `next dev`
// and `next build`. Without them pdf.js cannot decode CCITT, JBIG2 or JPEG 2000
// images (the page is drawn blank) or read the character maps of CJK fonts that
// are not embedded (the text is neither drawn nor extracted).
const PDF_VIEWER_ASSET_ROOT = "/pdfjs";

/** The `getDocument` options that tell pdf.js where its assets are: same-origin absolute paths. */
export const PDF_VIEWER_ASSET_URLS = {
    standardFontDataUrl: `${PDF_VIEWER_ASSET_ROOT}/standard_fonts/`,
    wasmUrl: `${PDF_VIEWER_ASSET_ROOT}/wasm/`,
    cMapUrl: `${PDF_VIEWER_ASSET_ROOT}/cmaps/`,
    iccUrl: `${PDF_VIEWER_ASSET_ROOT}/iccs/`,
} as const;

const HIGHLIGHT_CLASS = "pdf-text-highlight";
const ORIGINAL_TEXT_ATTR = "data-original-text";

// Strip everything except alphanumerics (a-z A-Z 0-9) for robust matching
function onlyLetters(s: string): string {
    return normalizePdfQuoteText(s);
}

function escapeHtml(str: string): string {
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

// Given a position in the stripped (letters-only) version of `original`,
// return the corresponding index in `original`.
function strippedPosToOriginal(original: string, strippedPos: number): number {
    let count = 0;
    for (let i = 0; i < original.length; i++) {
        if (/[a-zA-Z0-9]/.test(original[i])) {
            if (count === strippedPos) return i;
            count++;
        }
    }
    return original.length;
}

const highlightedDivs = new WeakMap<HTMLElement[], Set<HTMLElement>>();
// The nodes a span had before it was highlighted, put back as they were: the scan layer's words end in a
// zero-size space span that a plain `textContent` restore would flatten into full-size text.
const originalNodes = new WeakMap<HTMLElement, Node[]>();
export function clearHighlights(textDivs: HTMLElement[]) {
    for (const div of highlightedDivs.get(textDivs) ?? []) {
        const nodes = originalNodes.get(div);
        if (nodes) div.replaceChildren(...nodes);
        else div.textContent = div.getAttribute(ORIGINAL_TEXT_ATTR)!;
        originalNodes.delete(div);
        div.removeAttribute(ORIGINAL_TEXT_ATTR);
    }
    highlightedDivs.delete(textDivs);
}

function buildTextIndex(textDivs: HTMLElement[], order?: readonly number[]) {
    const divOrigTexts = new Array<string>(textDivs.length).fill("");
    const divStripped = new Array<string>(textDivs.length).fill("");
    const divStartInFull = new Array<number>(textDivs.length).fill(0);
    const readingOrder = order ?? textDivs.map((_, index) => index);
    const parts: string[] = [];
    let length = 0;
    for (const i of readingOrder) {
        const original = textDivs[i]?.getAttribute(ORIGINAL_TEXT_ATTR) ?? textDivs[i]?.textContent ?? "";
        divOrigTexts[i] = original;
        divStripped[i] = onlyLetters(original);
        divStartInFull[i] = length;
        parts.push(divStripped[i]);
        length += divStripped[i].length;
    }
    return {order, readingOrder, divOrigTexts, divStripped, divStartInFull, fullStripped:parts.join("")};
}
const indexes = new WeakMap<HTMLElement[], ReturnType<typeof buildTextIndex>>();

/**
 * Wrap the part of the text layer matching `quote` in a highlight span.
 *
 * `order` lists indices into `textDivs` in reading order, as produced by
 * `computeReadingOrder`. It matters because the backend reorders PDF text
 * items into reading order before the model ever sees them, so a quote's
 * characters are contiguous in *that* order — not in `textDivs`, which is in
 * the content stream's drawing order. On a table drawn column by column the
 * two disagree, and a quote reading across a row would never be found. Omit
 * it to match in drawing order.
 *
 * With `whole`, only a page that has a whole segment of the quote counts.
 * `next` is the letters of the following page (see `locatePdfQuoteSegment`).
 */
export async function highlightQuote(
    textDivs: HTMLElement[],
    quote: string,
    order?: readonly number[],
    { whole = false, next = "" }: { whole?: boolean; next?: string } = {},
): Promise<boolean> {
    clearHighlights(textDivs);
    const segments = pdfQuoteSegments(quote);

    let indexed = indexes.get(textDivs);
    if (!indexed || indexed.order !== order) {
        indexed = buildTextIndex(textDivs, order);
        indexes.set(textDivs, indexed);
    }
    const { readingOrder, divOrigTexts, divStripped, divStartInFull, fullStripped } = indexed;

    // Map: divIndex -> [strippedLocalStart, strippedLocalEnd]
    const divHighlightRanges = new Map<number, [number, number]>();

    let matchEnd = 0;
    for (const segment of segments) {
        const match = locatePdfQuoteSegment(fullStripped, segment, matchEnd, whole, next);
        if (!match) continue;
        const matchPos = match.at;
        matchEnd = matchPos + match.length;

        // Binary-search the first intersecting span instead of scanning all
        // spans for every quote segment.
        let low = 0, high = readingOrder.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            const i = readingOrder[middle];
            if (divStartInFull[i] + divStripped[i].length <= matchPos) low = middle + 1;
            else high = middle;
        }
        for (let position = low; position < readingOrder.length; position++) {
            const i = readingOrder[position];
            const divStart = divStartInFull[i];
            const divEnd = divStart + divStripped[i].length;
            if (matchEnd <= divStart) break;
            if (matchPos >= divEnd) continue;

            const localStart = Math.max(0, matchPos - divStart);
            const localEnd = Math.min(
                divStripped[i].length,
                matchEnd - divStart,
            );
            divHighlightRanges.set(i, [localStart, localEnd]);
        }
    }

    if (divHighlightRanges.size === 0) return false;

    const changed = new Set<HTMLElement>();
    highlightedDivs.set(textDivs, changed);
    for (const [idx, [strStart, strEnd]] of divHighlightRanges) {
        const div = textDivs[idx];
        const orig = divOrigTexts[idx];

        // Map stripped positions back to original character positions
        const origStart = strippedPosToOriginal(orig, strStart);
        const origEnd = strippedPosToOriginal(orig, strEnd);

        changed.add(div);
        div.setAttribute(ORIGINAL_TEXT_ATTR, orig);
        originalNodes.set(div, Array.from(div.childNodes));
        div.innerHTML =
            escapeHtml(orig.slice(0, origStart)) +
            `<span class="${HIGHLIGHT_CLASS}">${escapeHtml(orig.slice(origStart, origEnd))}</span>` +
            escapeHtml(orig.slice(origEnd));
    }

    return true;
}
