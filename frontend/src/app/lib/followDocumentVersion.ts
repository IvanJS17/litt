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

/** Test helper: forget everything. */
export function resetFollowedVersions(): void {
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
