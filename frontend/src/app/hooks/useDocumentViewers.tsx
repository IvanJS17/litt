"use client";

import { useCallback, useRef, useState } from "react";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { downloadDocumentFile } from "@/app/lib/downloadDocument";
import type { DocxCloseGuard } from "@/app/components/shared/views/DocxRenderer.types";
import { useTranslations } from "next-intl";

/** Share live editor downloads and protect closing/replacing dirty viewers. */
export function useDocumentViewers() {
    const t = useTranslations();
    const downloads = useRef(new Map<string, () => Promise<void>>());
    const guards = useRef(new Map<string, DocxCloseGuard>());
    const busy = useRef(false);
    const [pending, setPending] = useState<{ guards: DocxCloseGuard[]; close: () => void; cancel?: () => void } | null>(null);
    const registerDownload = useCallback((id: string, download: (() => Promise<void>) | null) => {
        if (download) downloads.current.set(id, download);
        else downloads.current.delete(id);
    }, []);
    const registerCloseGuard = useCallback((id: string, guard: DocxCloseGuard | null) => {
        if (guard) guards.current.set(id, guard);
        else guards.current.delete(id);
    }, []);
    const download = useCallback((id: string, documentId: string, versionId?: string | null, filename?: string) => {
        const live = downloads.current.get(id);
        return live ? live() : downloadDocumentFile(documentId, versionId, filename);
    }, []);
    // Call only after confirmed deletion succeeds. A cancelled/failed deletion
    // must retain its draft; a deleted document must not save again on unmount.
    const discardDeleted = useCallback((ids: string[]) => {
        ids.forEach((id) => guards.current.get(id)?.discard());
    }, []);
    // `cancel` runs when nothing was done: another request is in flight, or the person chose to keep editing.
    const requestClose = useCallback((ids: string[], close: () => void, cancel?: () => void) => {
        if (busy.current) { cancel?.(); return; }
        const selected = ids.flatMap((id) => {
            const guard = guards.current.get(id);
            return guard ? [guard] : [];
        });
        if (!selected.some((guard) => guard.hasUnsavedChanges())) { close(); return; }
        busy.current = true;
        void Promise.all(selected.map((guard) => guard.prepareClose().catch(() => false))).then((saved) => {
            if (saved.every(Boolean)) { busy.current = false; close(); }
            else setPending({ guards: selected, close, cancel });
        });
    }, []);
    /**
     * Resolves true once these viewers hold no unsaved edits (nothing to save, saved, or the person
     * chose to discard) and false when nothing was done (keep editing). For callers that must act
     * on the saved document only after that, e.g. going back to a previous version.
     */
    const settle = useCallback(
        (ids: string[]) => new Promise<boolean>((resolve) => requestClose(ids, () => resolve(true), () => resolve(false))),
        [requestClose],
    );
    const confirmation = <ConfirmPopup
        open={!!pending}
        title={t("documents.viewers.discardUnsavedChanges")}
        message={t("documents.viewers.yourChangesCouldNotBeSaved")}
        confirmLabel={t("documents.viewers.discardChanges")}
        confirmVariant="danger"
        cancelLabel={t("documents.viewers.keepEditing")}
        onCancel={() => { pending?.cancel?.(); setPending(null); busy.current = false; }}
        onConfirm={() => {
            pending?.guards.forEach((guard) => guard.discard());
            pending?.close();
            setPending(null);
            busy.current = false;
        }}
    />;
    return { registerDownload, registerCloseGuard, download, requestClose, settle, discardDeleted, confirmation };
}
