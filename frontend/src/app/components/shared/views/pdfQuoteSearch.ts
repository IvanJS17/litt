export const normalizePdfQuoteText = (text: string) => text.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
/** The parts of a quote that are searched for: what an ellipsis separates, each on its own. */
export const pdfQuoteSegments = (quote: string) => quote.split(/\.{3}|…/).map(normalizePdfQuoteText).filter(Boolean);
/** How many letters of a segment are enough to try a page that does not hold all of it. */
const KEY_LENGTH = 30;
/** How many letters of a segment, at the very end of a page, are enough to say that it goes on in the next one. */
const CUT_LENGTH = 12;

/**
 * The stretch of `text` that a quote segment covers. All of it when the page has it
 * (the first time after `from`, else the first time). Otherwise, unless `whole` is
 * asked for, the longest stretch that starts like the segment, and only as far as
 * the two are the same: the page may end before the quote does, or a word may
 * differ further on. Clauses often start alike, so a stretch that is neither cut
 * by the end of the page nor at least half of the segment is another text. A few
 * letters at the very end of a page count only when `next`, the text of the page
 * that follows, has the letters the segment goes on with.
 */
export function locatePdfQuoteSegment(text: string, segment: string, from = 0, whole = false, next = ""): { at: number; length: number } | null {
    const later = text.indexOf(segment, from);
    const exact = later === -1 ? text.indexOf(segment) : later;
    if (exact !== -1) return { at: exact, length: segment.length };
    if (whole) return null;
    const key = segment.slice(0, KEY_LENGTH);
    let best: { at: number; length: number } | null = null;
    for (let at = text.indexOf(key); at !== -1; at = text.indexOf(key, at + 1)) {
        let length = key.length;
        while (length < segment.length && text[at + length] === segment[length]) length++;
        const same = at + length === text.length || length * 2 >= segment.length;
        if (same && length > (best?.length ?? 0)) best = { at, length };
    }
    // The page ends before the key does.
    for (let length = Math.min(key.length - 1, text.length); !best && length >= CUT_LENGTH; length--)
        if (text.endsWith(segment.slice(0, length)) && next.includes(segment.slice(length, length + CUT_LENGTH)))
            best = { at: text.length - length, length };
    return best;
}

/**
 * Match a batch of quotes in one pass over the pages, in order (Aho–Corasick).
 * `whole` is the first page where a whole segment of the quote starts, even if it
 * ends on the next one; `partial`, the first with only the start of a segment.
 */
export function createPdfQuoteMatcher(quotes: readonly string[]) {
    type Result = { index: number; length: number; found: Map<number, number> };
    type Node = { next: Map<string, number>; fail: number; output: number; results: Result[] };
    const node = (): Node => ({ next: new Map(), fail: 0, output: 0, results: [] });
    const whole = new Map<number, number>();
    const partial = new Map<number, number>();
    const nodes: Node[] = [node()];
    quotes.forEach((quote, index) => {
        for (const segment of pdfQuoteSegments(quote)) {
            let state = 0;
            for (let position = 0; position < segment.length; position++) {
                let next = nodes[state].next.get(segment[position]);
                if (next === undefined) {
                    next = nodes.length;
                    nodes.push(node());
                    nodes[state].next.set(segment[position], next);
                }
                state = next;
                const length = position + 1;
                if (length === segment.length) nodes[state].results.push({ index, length, found: whole });
                else if (length === KEY_LENGTH) nodes[state].results.push({ index, length, found: partial });
            }
        }
    });
    const queue = [...nodes[0].next.values()];
    for (let position = 0; position < queue.length; position++) {
        const state = queue[position];
        for (const [char, next] of nodes[state].next) {
            let fallback = nodes[state].fail;
            while (fallback && !nodes[fallback].next.has(char)) fallback = nodes[fallback].fail;
            const fail = nodes[fallback].next.get(char) ?? 0;
            nodes[next].fail = fail;
            // The nearest suffix with results, so the walk below never visits one without them.
            nodes[next].output = nodes[fail].results.length ? fail : nodes[fail].output;
            queue.push(next);
        }
    }
    const starts: { page: number; at: number }[] = [];
    let state = 0;
    let read = 0;
    return {
        whole,
        partial,
        scan(text: string, page: number) {
            const pageStart = read;
            starts.push({ page, at: read });
            for (const char of text) {
                read++;
                while (state && !nodes[state].next.has(char)) state = nodes[state].fail;
                state = nodes[state].next.get(char) ?? 0;
                for (let suffix = state; suffix; suffix = nodes[suffix].output) {
                    if (!nodes[suffix].results.length) continue;
                    // A short text made of the end of one page and the start of the next is a coincidence.
                    nodes[suffix].results = nodes[suffix].results.filter(({ index, length, found }) => {
                        const at = read - length;
                        if (at < pageStart && length <= KEY_LENGTH) return true;
                        if (!found.has(index)) found.set(index, starts.findLast((start) => start.at <= at)!.page);
                        return false; // First page only; never revisit result fan-out.
                    });
                }
            }
        },
    };
}
