import type { AssistantEvent } from "../../shared/types";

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


/**
 * The same rule per EVENT TYPE, tied to the union: a new `doc_*` event type does not compile until
 * someone classifies it here. («docCopies» above is not an event: it names the per-copy buttons of
 * a `doc_replicated` block, which open the version each copy names.)
 */
export const ANSWER_DOCUMENT_EVENT_OPENS = {
    doc_edited: "current",
    doc_created: "current",
    doc_read: "named",
    doc_find: "named",
    doc_replicated: "named",
    // these open no document version: results are listed, and a download is a file
    doc_search: "none",
    doc_download: "none",
} as const satisfies Record<Extract<AssistantEvent["type"], `doc_${string}`>, "current" | "named" | "none">;
