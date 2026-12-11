import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentVersion } from "@/app/lib/mikeApi";

/**
 * What a chat's «Volver a la versión anterior» needs from the document side panel, in ONE place for every
 * page that shows chats beside it (ChatView, the standalone assistant page):
 *   - before the undo is sent, the panel's viewers of that document are settled (saved, or the person is
 *     asked, exactly as when closing a tab): `onBeforeDocumentRestore`. With no viewer open there is
 *     nothing to settle and the undo goes ahead;
 *   - after it, the panel's open viewer follows the restored version through the same path as choosing a
 *     version in its tab: `onDocumentVersionRestored` (a new request each time).
 * `settleRef` and `versionRequest` go to AssistantDocumentPanelHost.
 */
export type DocumentVersionRequest = { seq: number; documentId: string; version: DocumentVersion };

export function useDocumentPanelBridge(parent?: {
    onBeforeDocumentRestore?: (documentId: string) => Promise<boolean>;
    onDocumentVersionRestored?: (documentId: string, version: DocumentVersion) => void;
}) {
    const settleRef = useRef<((documentId: string) => Promise<boolean>) | null>(null);
    const [versionRequest, setVersionRequest] = useState<DocumentVersionRequest | null>(null);
    const parentRef = useRef(parent);
    useEffect(() => {
        parentRef.current = parent;
    });
    const onBeforeDocumentRestore = useCallback(
        async (documentId: string) =>
            (await (parentRef.current?.onBeforeDocumentRestore?.(documentId) ?? true)) && (await (settleRef.current?.(documentId) ?? true)),
        [],
    );
    const onDocumentVersionRestored = useCallback((documentId: string, version: DocumentVersion) => {
        setVersionRequest((current) => ({ seq: (current?.seq ?? 0) + 1, documentId, version }));
        parentRef.current?.onDocumentVersionRestored?.(documentId, version);
    }, []);
    return { settleRef, versionRequest, onBeforeDocumentRestore, onDocumentVersionRestored };
}
