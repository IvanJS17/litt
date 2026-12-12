"use client";

// What the chat needs to know about a document to offer «Volver a la versión anterior»
// without a click that cannot work: which version is current, and whether its open
// viewer holds unsaved edits. ONE cheap read (`getDocument`) per document, shared by
// every card of every message and made only once; after that the answer is kept up to
// date by what the page already learns (a decision's version, a save, a restore,
// the viewer's own dirty state). The server's 409 stays the authority.

import { useEffect, useSyncExternalStore } from "react";
import { getDocument } from "@/app/lib/mikeApi";

/** undefined = being read; null = could not be known (the server decides at the click). */
type Head = string | null | undefined;

const heads = new Map<string, Head>();
const dirtyViewers = new Set<string>();
const listeners = new Set<() => void>();

function changed() {
    for (const listener of [...listeners]) listener();
}

export function noteDocumentHead(documentId: string, versionId: string): void {
    if (heads.get(documentId) === versionId) return;
    heads.set(documentId, versionId);
    changed();
}

export function setViewerDirty(documentId: string, dirty: boolean): void {
    if (dirtyViewers.has(documentId) === dirty) return;
    if (dirty) dirtyViewers.add(documentId);
    else dirtyViewers.delete(documentId);
    changed();
}

/** Test helper: forget everything. */
export function resetDocumentState(): void {
    heads.clear();
    dirtyViewers.clear();
    changed();
}

function ensureHead(documentId: string): void {
    if (heads.has(documentId)) return;
    heads.set(documentId, undefined);
    void getDocument(documentId)
        .then((document) => document.current_version_id ?? null)
        .catch(() => null)
        .then((head) => {
            // A version learned meanwhile is newer than this read.
            if (heads.get(documentId) !== undefined) return;
            heads.set(documentId, head);
            changed();
        });
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

// The values are read INSIDE each snapshot, never in the hook body: the React Compiler
// memoizes a body read of a module-level Map/Set by its keys (here `documentId`) and
// would keep serving the first answer («being read») after every re-render. Production
// is compiled, so `documentState.compiler.test.tsx` runs this hook the same way.
export function useDocumentState(documentId: string): { head: Head; dirty: boolean } {
    const readHead = () => heads.get(documentId);
    const readDirty = () => dirtyViewers.has(documentId);
    const head = useSyncExternalStore(subscribe, readHead, readHead);
    const dirty = useSyncExternalStore(subscribe, readDirty, readDirty);
    useEffect(() => ensureHead(documentId), [documentId]);
    return { head, dirty };
}
