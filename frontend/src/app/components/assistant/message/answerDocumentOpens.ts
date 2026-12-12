/**
 * Which version an answer's document actions open (owner decision 2026-12-12; docs/document-editing.md).
 * "current": what the answer PRODUCED (edit card, format card, edited and created chips) opens the
 * document's current version, through `openCurrent`. "named": what the answer CONSULTED (citations,
 * read, found, copies, replicas) opens the version it names. A new chip goes in one list, with a test.
 */
export const ANSWER_DOCUMENT_OPENS = {
    editCard: "current",
    formatCard: "current",
    docEdited: "current",
    docCreated: "current",
    citation: "named",
    docRead: "named",
    docFind: "named",
    docCopies: "named",
    docReplicated: "named",
} as const;

