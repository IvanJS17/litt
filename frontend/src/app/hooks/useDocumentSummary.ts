"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getDocumentSummary, startDocumentSummary, type DocumentSummaryState } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

const POLL_MS = 3000;

/**
 * The summary of a document version (docs/document-summary.md). For the document's current version, opening it starts
 * the summary (the server does so once and answers with the state otherwise); an older version only reads what exists.
 * While it is being written (or waits for a scan to be read) the state is polled. `generate` is the person's «Volver a
 * generar» / «Volver a intentar». The decisions use the server's `status` and `blocked`, never the translated text.
 */
export function useDocumentSummary(args: {
    documentId: string;
    versionId: string | null;
    /** The version being shown is the document's current one: opening it starts its summary. */
    isCurrent: boolean;
    enabled: boolean;
}) {
    const { documentId, versionId, isCurrent, enabled } = args;
    const t = useTranslations();
    const [state, setState] = useState<DocumentSummaryState | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        setState(null);
        setLoadFailed(false);
        const load = isCurrent
            ? startDocumentSummary(documentId, { auto: true, versionId })
            : getDocumentSummary(documentId, versionId, controller.signal);
        load
            .then((next) => {
                if (!controller.signal.aborted) setState(next);
            })
            .catch(() => {
                if (!controller.signal.aborted) setLoadFailed(true);
            });
        return () => controller.abort();
    }, [documentId, versionId, isCurrent, enabled, attempt]);

    // A block (no reading is running, a limit, a missing key) is final until the person acts: nothing is polled for it.
    const waiting = (state?.status === "generating" || state?.status === "waiting_scan") && !state.blocked;
    useEffect(() => {
        if (!waiting) return;
        const controller = new AbortController();
        const timer = setInterval(() => {
            getDocumentSummary(documentId, versionId, controller.signal)
                .then((next) => {
                    if (!controller.signal.aborted) setState(next);
                })
                .catch(() => undefined);
        }, POLL_MS);
        return () => {
            controller.abort();
            clearInterval(timer);
        };
    }, [waiting, documentId, versionId]);

    const generate = useCallback(async () => {
        setBusy(true);
        try {
            setState(await startDocumentSummary(documentId, { versionId }));
            setLoadFailed(false);
        } catch (error) {
            notifyError(error, { action: t("shared.documentSidePanel.summary.menu.regenerate") });
        } finally {
            setBusy(false);
        }
    }, [documentId, versionId, t]);

    return { state, loadFailed, busy, generate, reload: () => setAttempt((n) => n + 1) };
}
