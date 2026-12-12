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
let version = 0;

function changed() {
    version += 1;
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

const getVersion = () => version;
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export function useDocumentState(documentId: string): { head: Head; dirty: boolean } {
    useSyncExternalStore(subscribe, getVersion, getVersion);
    useEffect(() => ensureHead(documentId), [documentId]);
    return { head: heads.get(documentId), dirty: dirtyViewers.has(documentId) };
}
