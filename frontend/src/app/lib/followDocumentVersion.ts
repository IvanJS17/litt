// «Una sola verdad de la versión»: a decision (on the card or by right-click in the
// viewer) makes a new version; the open viewer's tab and header move to it through the
// same path as choosing a version in the tab (requestClose + onVersionChange).
// A bulk decision announces one version per change: the viewer is moved once per
// document at a time and ends on the last.

import { listDocumentVersions, type DocumentVersion } from "@/app/lib/mikeApi";
import { noteDocumentHead } from "./documentState";

const followed = new Map<string, string>();
const wanted = new Map<string, string>();
const running = new Set<string>();

// The documents each host has open in a viewer. A host that reports (the project page) saves the
// version read for a document nobody shows. While NO host has reported, every document is assumed
// shown; once any host reports, only the documents some reporting host has open are (a host that
// never reports counts as showing nothing).
const openByHost = new Map<string, ReadonlySet<string>>();

export function reportOpenDocuments(host: string, documentIds: readonly string[] | null): void {
    if (documentIds) openByHost.set(host, new Set(documentIds));
    else openByHost.delete(host);
}

function nobodyShows(documentId: string): boolean {
    if (openByHost.size === 0) return false;
    return ![...openByHost.values()].some((open) => open.has(documentId));
}

/**
 * The head moved by whatever means: a viewer followed to another version is no longer where the
 * document is, so a later change back to that version is news again (never deduplicated away).
 */
export function headMovedTo(documentId: string, versionId: string): void {
    if (followed.get(documentId) !== versionId) followed.delete(documentId);
}

/** Test helper: forget everything. */
export function resetFollowedVersions(): void {
    openByHost.clear();
    followed.clear();
    wanted.clear();
    running.clear();
}

export async function followDocumentVersion(
    documentId: string,
    versionId: string,
    apply: (version: DocumentVersion) => void,
    /** The viewer could not be moved (the list cannot be read, or lacks the version): the card says so. */
    onFail?: () => void,
): Promise<void> {
    noteDocumentHead(documentId, versionId);
    // No open tab shows it: nothing to move, so the versions are not read (it opens on the current one).
    if (nobodyShows(documentId)) return;
    if (followed.get(documentId) === versionId) return;
    wanted.set(documentId, versionId);
    if (running.has(documentId)) return;
    running.add(documentId);
    try {
        let target: string | undefined = versionId;
        while (target) {
            const list = await listDocumentVersions(documentId).catch(() => null);
            const version = list?.versions.find((candidate) => candidate.id === target);
            if (version) {
                followed.set(documentId, target);
                apply(version);
            } else if (wanted.get(documentId) === target) {
                onFail?.();
            }
            const next: string | undefined = wanted.get(documentId);
            target = next === target ? undefined : next;
        }
    } finally {
        running.delete(documentId);
    }
}
