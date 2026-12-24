/**
 * Search inside a PDF, for the viewer's own find bar (Ctrl/Cmd+F).
 *
 * Matching ignores case and accents (a Spanish reader types "queretaro" and finds
 * "Querétaro") and treats any run of white space as one space, so a phrase is found
 * across a line break. Matches are found on the text of every page, rendered or
 * not; `highlightRanges` then maps them onto the text layer of a page that is drawn.
 */

export type FoldedText = {
    /** The text with accents and case removed and white space collapsed. */
    text: string;
    /** For each character of `text`, where it started in the source string (UTF-16 index). */
    origin: number[];
};

/** A match, as offsets into the folded text. */
export type SearchMatch = { start: number; end: number };

const COMBINING_MARKS = /\p{M}/gu;

/** Fold `source` for matching, remembering where every character came from. */
export function foldSearchText(source: string): FoldedText {
    let text = "";
    const origin: number[] = [];
    let index = 0;
    for (const char of source) {
        const at = index;
        index += char.length;
        const folded = /\s/u.test(char) ? " " : char.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
        if (folded === " " && text.endsWith(" ")) continue;
        for (const piece of folded) {
            text += piece;
            for (let unit = 0; unit < piece.length; unit++) origin.push(at);
        }
    }
    return { text, origin };
}

/** The query as it is matched: folded, with no space at either end. Empty when there is nothing to look for. */
export const foldSearchQuery = (query: string): string => foldSearchText(query).text.trim();

/** Every match of `query` (already folded) in `folded`, in order and without overlap. */
export function findMatches(folded: FoldedText, query: string): SearchMatch[] {
    const matches: SearchMatch[] = [];
    if (!query) return matches;
    for (let from = folded.text.indexOf(query); from !== -1; from = folded.text.indexOf(query, from + query.length)) {
        matches.push({ start: from, end: from + query.length });
    }
    return matches;
}

/** The matches of `query` (as the person typed it) in the text of one page. */
export const searchPageText = (pageText: string, query: string): SearchMatch[] =>
    findMatches(foldSearchText(pageText), foldSearchQuery(query));

/** Where a match starts and ends in the source string the folded text was made from. */
export function sourceSpan(folded: FoldedText, source: string, match: SearchMatch): [number, number] {
    const start = folded.origin[match.start];
    const last = folded.origin[match.end - 1];
    return [start, last + (source.codePointAt(last)! > 0xffff ? 2 : 1)];
}

type TextSegment = { node: Text; start: number; length: number };

/**
 * The text of a drawn page, in reading order, with the text nodes that hold it.
 * `order` lists the indices of `textDivs` in reading order (drawing order when
 * absent). The end of a line, a `<br>` after a span, counts as a space, as it does
 * in the text the matches were found on.
 */
export function pageTextIndex(textDivs: readonly HTMLElement[], order?: readonly number[]) {
    let source = "";
    const segments: TextSegment[] = [];
    for (const position of order ?? textDivs.map((_, index) => index)) {
        const div = textDivs[position];
        if (!div) continue;
        const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
            segments.push({ node, start: source.length, length: node.data.length });
            source += node.data;
        }
        if (div.nextElementSibling?.tagName === "BR") source += " ";
    }
    return { source, segments, folded: foldSearchText(source) };
}

function locate(segments: readonly TextSegment[], offset: number, end: boolean): [Text, number] | null {
    for (const segment of segments) {
        const inside = end ? offset > segment.start && offset <= segment.start + segment.length : offset >= segment.start && offset < segment.start + segment.length;
        if (inside) return [segment.node, offset - segment.start];
    }
    return null;
}

/** DOM ranges for the matches of `query` on a drawn page, in the order of its matches. A match on a gap that holds no text node gets null. */
export function highlightRanges(index: ReturnType<typeof pageTextIndex>, query: string): (Range | null)[] {
    return findMatches(index.folded, foldSearchQuery(query)).map((match) => {
        const [start, end] = sourceSpan(index.folded, index.source, match);
        const from = locate(index.segments, start, false);
        const to = locate(index.segments, end, true);
        if (!from || !to) return null;
        const range = document.createRange();
        range.setStart(from[0], from[1]);
        range.setEnd(to[0], to[1]);
        return range;
    });
}

/** Every match of `query` in the document: `[page, number of the match on that page]`, pages in order. */
export async function searchDocument(
    pages: number,
    pageText: (page: number) => Promise<string>,
    query: string,
    isCurrent: () => boolean = () => true,
): Promise<{ page: number; index: number }[] | null> {
    const found: { page: number; index: number }[] = [];
    const folded = foldSearchQuery(query);
    if (!folded) return found;
    for (let page = 1; page <= pages; page++) {
        const matches = searchPageText(await pageText(page), query);
        if (!isCurrent()) return null;
        matches.forEach((_, index) => found.push({ page, index }));
    }
    return found;
}

type HighlightRegistry = { set(name: string, highlight: unknown): void; delete(name: string): void };
const SEARCH_HIGHLIGHT = "pdf-search";
const SEARCH_HIGHLIGHT_CURRENT = "pdf-search-current";

/** The browser's CSS Custom Highlight API, which paints ranges without touching the text layer's DOM; absent in older browsers and in jsdom. */
const highlightRegistry = (): HighlightRegistry | null =>
    typeof CSS === "undefined" ? null : ((CSS as unknown as { highlights?: HighlightRegistry }).highlights ?? null);

/** Paint `ranges` as the named highlight (`::highlight(name)` in globals.css); none clears it. */
export function paintRanges(name: string, ranges: readonly Range[]) {
    const registry = highlightRegistry();
    const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    if (!registry) return;
    if (ranges.length && Highlight) registry.set(name, new Highlight(...ranges));
    else registry.delete(name);
}

export function clearSearchHighlights() {
    paintRanges(SEARCH_HIGHLIGHT, []);
    paintRanges(SEARCH_HIGHLIGHT_CURRENT, []);
}

/** Paint every match softly and the current one strongly (`::highlight(pdf-search)` in globals.css). */
export function paintSearchHighlights(all: readonly Range[], current: Range | null) {
    paintRanges(SEARCH_HIGHLIGHT, all);
    paintRanges(SEARCH_HIGHLIGHT_CURRENT, current ? [current] : []);
}
