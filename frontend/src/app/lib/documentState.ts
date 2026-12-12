"use client";

// What the chat needs to know about a document to offer «Volver a la versión anterior»
// without a click that cannot work: which version is current, and whether its open
// viewer holds unsaved edits. ONE cheap read (`getDocument`) per document, shared by
// every card of every message and made only once; after that the answer is kept up to
// date by what the page already learns (a decision's version, a save, a restore,
// the viewer's own dirty state). The server's 409 stays the authority.

import { useEffect, useSyncExternalStore } from "react";
import { getDocument, MikeApiError } from "@/app/lib/mikeApi";

/** undefined = being read; null = could not be known (the server decides at the click). */
type Head = string | null | undefined;

const heads = new Map<string, Head>();
const dirtyViewers = new Set<string>();
const listeners = new Set<() => void>();
// Versions whose turn was undone («Volver a la versión anterior»): their cards say «Retirado».
// Replaced, never mutated, so the snapshot is stable until it really changes.
let withdrawnVersions: ReadonlySet<string> = new Set();
// Versions whose turn was undone IN THIS WINDOW («Volver» here), as opposed to learned from the head.
let undoneVersions: ReadonlySet<string> = new Set();
// The turns a message shows: the version each made and the one it started from.
const turns = new Map<string, { documentId: string; previousVersionId: string }>();

/**
 * ONE place decides «this turn was undone»: its own «Volver», or the document's head being the
 * version the turn started from (learned live, by any means, or read on load). Cards never decide.
 */
function recomputeWithdrawn(): boolean {
    const next = new Set(undoneVersions);
    for (const [versionId, turn] of turns) {
        const head = heads.get(turn.documentId);
        if (head && head === turn.previousVersionId && head !== versionId) next.add(versionId);
    }
    if (next.size === withdrawnVersions.size && [...next].every((id) => withdrawnVersions.has(id))) return false;
    withdrawnVersions = next;
    return true;
}

/** A turn made `versionId` from `previousVersionId`: it is withdrawn whenever the head is the latter. */
export function registerTurn(documentId: string, versionId: string, previousVersionId: string): void {
    const known = turns.get(versionId);
    if (known?.documentId === documentId && known.previousVersionId === previousVersionId) return;
    turns.set(versionId, { documentId, previousVersionId });
    if (recomputeWithdrawn()) changed();
}

function changed() {
    for (const listener of [...listeners]) listener();
}

/** What made the current version, only when this session saw it happen (never guessed). */
export type HeadCause = "assistant-edit" | "decision" | "undo" | "restore" | "upload" | "save" | "delete";
// The cause belongs to the VERSION it made, not to the document: it only speaks for that version.
const headCauses = new Map<string, { versionId: string; cause: HeadCause }>();

export function noteDocumentHead(documentId: string, versionId: string, cause?: HeadCause): void {
    if (heads.get(documentId) === versionId) {
        if (cause && headCauses.get(documentId)?.cause !== cause) {
            headCauses.set(documentId, { versionId, cause });
            changed();
        }
        return;
    }
    heads.set(documentId, versionId);
    if (cause) headCauses.set(documentId, { versionId, cause });
    else headCauses.delete(documentId);
    recomputeWithdrawn();
    changed();
}

const announcedVersions = new Map<string, string>();

/** True the first time this version is announced for the document (a repeat is not news). */
export function claimVersionAnnouncement(documentId: string, versionId: string): boolean {
    if (announcedVersions.get(documentId) === versionId) return false;
    announcedVersions.set(documentId, versionId);
    return true;
}

/** The turn that made `versionId` was undone: its changes are withdrawn, not pending. */
export function noteVersionWithdrawn(versionId: string): void {
    if (undoneVersions.has(versionId)) return;
    undoneVersions = new Set(undoneVersions).add(versionId);
    recomputeWithdrawn();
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
    withdrawnVersions = new Set();
    undoneVersions = new Set();
    turns.clear();
    headCauses.clear();
    announcedVersions.clear();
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
            recomputeWithdrawn();
            changed();
        });
}

/**
 * The document's current version AT THIS MOMENT: what the page already knows, else one read of the
 * server. Used by the answer's «Ver» actions, which must open the current version and never the one
 * an old answer made, so a failed read is reported as one, never as «unknown, open what you have»:
 * `gone` = the person cannot reach the document (403/404), `failed` = network, server or no version.
 */
export type CurrentHead = { head: string } | { failure: "gone" | "failed" };

export async function resolveCurrentHead(documentId: string): Promise<CurrentHead> {
    const known = heads.get(documentId);
    if (known) return { head: known };
    try {
        const head = (await getDocument(documentId)).current_version_id ?? null;
        if (!head) return { failure: "failed" };
        if (!heads.get(documentId)) noteDocumentHead(documentId, head);
        return { head: heads.get(documentId) ?? head };
    } catch (error) {
        return { failure: error instanceof MikeApiError && (error.status === 403 || error.status === 404) ? "gone" : "failed" };
    }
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
// is compiled, so `documentState.test.tsx` runs this hook the same way.
export function useDocumentState(documentId: string): { head: Head; dirty: boolean } {
    const readHead = () => heads.get(documentId);
    const readDirty = () => dirtyViewers.has(documentId);
    const head = useSyncExternalStore(subscribe, readHead, readHead);
    const dirty = useSyncExternalStore(subscribe, readDirty, readDirty);
    useEffect(() => ensureHead(documentId), [documentId]);
    return { head, dirty };
}

/** The document's current version as this window knows it (no read is started), for screens that list versions. */
export function useDocumentHead(documentId: string): string | null | undefined {
    const read = () => heads.get(documentId);
    return useSyncExternalStore(subscribe, read, read);
}

/** The versions whose turn was undone, as one stable snapshot (read inside the snapshot, see above). */
export function useWithdrawnVersions(): ReadonlySet<string> {
    const read = () => withdrawnVersions;
    return useSyncExternalStore(subscribe, read, read);
}

/**
 * What made `versionId` (default: the document's current version; `null` = a version that is not
 * known, so no cause), if this session saw it; undefined = not known. A cause recorded for another version never speaks for this one.
 */
export function useHeadCause(documentId: string, versionId?: string | null): HeadCause | undefined {
    const read = () => {
        const record = headCauses.get(documentId);
        if (!record || versionId === null) return undefined;
        return record.versionId === (versionId ?? heads.get(documentId)) ? record.cause : undefined;
    };
    return useSyncExternalStore(subscribe, read, read);
}
