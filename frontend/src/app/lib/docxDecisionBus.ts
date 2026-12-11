// A tracked change decided IN the document (the right-click menu of the viewer)
// is told to the chat cards of that document once the file without it is
// stored, so each card records the decision through the route a card click
// uses. Nothing here reaches the server: it is a page-local announcement.

export interface DocRevisionsResolved {
    documentId: string;
    /** Every revision id of the change the reader decided. */
    ids: string[];
    verb: "accept" | "reject";
}

type Listener = (event: DocRevisionsResolved) => void;
const listeners = new Set<Listener>();

export function announceDocRevisionsResolved(event: DocRevisionsResolved): void {
    for (const listener of [...listeners]) listener(event);
}

/** Subscribe; returns the unsubscribe function. */
export function onDocRevisionsResolved(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
