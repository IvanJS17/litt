// «Abrir historial de versiones» in a chat card opens the version picker of that
// document's tab. The picker may not be mounted yet (the tab is opening), so a request
// is held for a few seconds for the picker that mounts next.

/** A picker answers true when it opened for this document. */
type Listener = (documentId: string) => boolean;
const listeners = new Set<Listener>();
const HOLD_MS = 5000;
let held: { documentId: string; at: number } | null = null;

/** True when a picker of that document opened at once; otherwise, if `hold`, the request waits a few seconds for the picker of THAT document that mounts or becomes visible next. */
export function requestVersionHistory(documentId: string, hold = true): boolean {
    let opened = false;
    for (const listener of [...listeners]) opened = listener(documentId) || opened;
    // Held only when something is going to show the picker (the tab is being opened or brought
    // forward); otherwise it would open by itself for a document opened later.
    held = opened || !hold ? null : { documentId, at: Date.now() };
    return opened;
}

/** Subscribe; returns the unsubscribe function. */
export function onVersionHistoryRequest(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** True once for a fresh request made for this document before the picker mounted. */
export function takeVersionHistoryRequest(documentId: string): boolean {
    if (!held || held.documentId !== documentId || Date.now() - held.at > HOLD_MS) return false;
    held = null;
    return true;
}
