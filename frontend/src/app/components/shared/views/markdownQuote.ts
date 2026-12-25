import { paintRanges } from "./pdfSearch";
import { findQuote } from "./quoteText";

const CITATION_HIGHLIGHT = "document-quote";

/** What the reader sees of a piece of Markdown: no link targets and no list numbers, which are drawn but are not text. */
// A link's address may hold one level of parentheses of its own (`x_(y)_z`).
const asShown = (markdown: string) =>
    markdown.replace(/\]\((?:[^()]|\([^()]*\))*\)/g, "]").replace(/^\s*\d+[.)]\s+/gm, "");

/**
 * Mark the first of `quotes` that the formatted text under `root` shows and bring
 * it into view. Returns what takes the mark away.
 */
export function markQuoteIn(root: HTMLElement, quotes: readonly string[]): () => void {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    const texts = nodes.map((node) => node.data);
    for (const segment of quotes.flatMap((quote) => quote.split(/\[\[PAGE_BREAK\]\]|\.{3}|…/))) {
        const pieces = findQuote(texts, asShown(segment));
        if (!pieces) continue;
        paintRanges(CITATION_HIGHLIGHT, pieces.map(({ part, start, end }) => {
            const range = document.createRange();
            range.setStart(nodes[part], start);
            range.setEnd(nodes[part], end);
            return range;
        }));
        nodes[pieces[0].part].parentElement?.scrollIntoView({ block: "center" });
        break;
    }
    return () => paintRanges(CITATION_HIGHLIGHT, []);
}
