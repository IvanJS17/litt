// ONE path for «the document's version changed», whatever made it change: the assistant's edit, a
// decision on a card or by right-click, «Volver a la versión anterior», a save, an upload, a restore
// from the history. Everything that shows the document moves to the new version together:
//   - the head the chat reads (documentState: «Volver» is offered only on the current version),
//   - the cards of the undone turn (their changes are withdrawn),
//   - the open tab and header (followDocumentVersion, when the caller can move its viewer),
//   - the explorer / project document list (hosts subscribe with `onDocumentVersionChanged`).
// Nothing else decides a version on its own: a screen that shows a version listens here.

import type { DocumentVersion } from "@/app/lib/mikeApi";
import { claimVersionAnnouncement, noteDocumentHead, noteVersionWithdrawn, type HeadCause } from "./documentState";
import { followDocumentVersion, headMovedTo } from "./followDocumentVersion";

export type VersionChangeCause = HeadCause;

export interface DocumentVersionChange {
    documentId: string;
    versionId: string;
    versionNumber?: number | null;
    /**
     * What made it, only when this window saw it happen. Absent when the window merely LEARNED the
     * current version (e.g. «Cargar la versión actual»): learning it is a change for this window too.
     */
    cause?: VersionChangeCause;
    /** «Volver»: the version the turn had made; its changes are withdrawn at once. */
    withdrawnVersionId?: string;
}

export interface DocumentVersionViewer {
    /** Moves the open tab and header to the version (through the same path as choosing it in the tab). */
    moveViewer?: (version: DocumentVersion) => void;
    /** The viewer could not be moved: the card says so. */
    onViewerFail?: () => void;
}

const listeners = new Set<(change: DocumentVersionChange) => void>();

/** Hosts (the project page: explorer list) learn every change once per version. */
export function onDocumentVersionChanged(listener: (change: DocumentVersionChange) => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function documentVersionChanged(change: DocumentVersionChange, viewer: DocumentVersionViewer = {}): void {
    if (change.withdrawnVersionId) noteVersionWithdrawn(change.withdrawnVersionId);
    if (claimVersionAnnouncement(change.documentId, change.versionId)) {
        noteDocumentHead(change.documentId, change.versionId, change.cause);
        headMovedTo(change.documentId, change.versionId);
        for (const listener of [...listeners]) listener(change);
    }
    if (viewer.moveViewer) void followDocumentVersion(change.documentId, change.versionId, viewer.moveViewer, viewer.onViewerFail);
}
