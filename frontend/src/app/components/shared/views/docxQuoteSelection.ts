import type { HighlightRange } from "@docx-editor.dev/core";
import type { Editor, ReviewCommentPlacement } from "@docx-editor.dev/core/contracts/editor";
import { findQuote } from "./quoteText";

// How the server labels, in the text the assistant reads, a comment, its replies and the passage it is about (backend docxNotes.ts).
const COMMENT_LABEL = /^\s*(?:Comentario|Respuesta de [^:]+):/u;
const PASSAGE_LABEL = /^\s*Texto comentado:/u;

/** Whether a quote says itself that it was taken from a comment, whose words may be in the body too. */
export const isDocxCommentQuote = (quote: string) => COMMENT_LABEL.test(quote);

/**
 * The ranges a quote covers, in document order, or null. It is looked for in the
 * text with every tracked change accepted, which is the text the assistant reads:
 * the editor's own search also sees what a tracked change deletes. Paragraphs of
 * unpainted pages, tables, notes and text boxes are included.
 */
export function findDocxQuote(
    editor: Pick<Editor, "getParagraphs">,
    quote: string,
): HighlightRange[] | null {
    const paragraphs = editor.getParagraphs({ fields: "result" });
    const pieces = findQuote(paragraphs.map((paragraph) => paragraph.acceptedText), quote.replace(PASSAGE_LABEL, "")) ?? [];
    const ranges = pieces.flatMap(({ part, start, end }) => {
        const { blockId, acceptedSpans } = paragraphs[part];
        return acceptedSpans.flatMap((span) => {
            const from = Math.max(start, span.acceptedStart);
            const to = Math.min(end, span.acceptedStart + span.length);
            return to > from ? [{ blockId, start: span.start + from - span.acceptedStart, length: to - from }] : [];
        });
    });
    return ranges.length ? ranges : null;
}

/** The key of the comment thread a quote was taken from, or null. */
export function findDocxQuoteComment(
    editor: Pick<Editor, "getReviewItems">,
    quote: string,
): string | null {
    const comments = editor.getReviewItems({ placement: false })
        .filter((item): item is ReviewCommentPlacement => item.kind === "comment");
    const said = quote.replace(COMMENT_LABEL, "");
    const comment = comments.find((item) => findQuote([item.text], said));
    if (!comment) return null;
    return (comments.find((item) => item.id === comment.parentId) ?? comment).key;
}
