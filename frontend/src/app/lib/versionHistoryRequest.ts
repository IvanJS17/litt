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

/**
 * The production side of an «activate the document's tab» callback (the project page and ChatView
 * each have one): nothing moves when the document has no open tab; otherwise the viewer is brought
 * forward (unfolded, or the one-view mobile screen switched to it) and the callback answers true.
 */
export function activateIfOpen(tabIsOpen: boolean, bringForward: () => void): boolean {
    if (!tabIsOpen) return false;
    bringForward();
    return true;
}

/**
 * «Abrir historial de versiones» on a card. The history is the picker of the document's tab, and a
 * picker in a viewer that is folded or off-screen opens its menu on an invisible anchor; so the open
 * tab is brought forward FIRST (the viewer keeps its version), then the picker is asked to open: at
 * once when it is already the visible tab, else the request is held for the picker that becomes
 * visible. Only a document with no open tab is opened (its picker opens as it mounts).
 */
export function openVersionHistory(
    documentId: string,
    hooks: { activate?: (documentId: string) => boolean; open?: () => void },
): void {
    const activated = hooks.activate?.(documentId) ?? false;
    const canShow = !!(hooks.activate || hooks.open);
    if (requestVersionHistory(documentId, canShow)) return;
    if (activated) return;
    hooks.open?.();
}
