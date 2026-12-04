"use client";

import { useCallback, useEffect, useState } from "react";
import { getPanelDocument } from "@/app/lib/mikeApi";
import { useDocumentWorkspace } from "@/app/contexts/WorkspaceContext";
import { CASE_TITLE_FALLBACK, type PanelDocument } from "../shared/types";
import { documentCapabilities } from "../shared/documentCapabilities";
import type { AppTranslate } from "@/i18n/Translate";
import { useTranslations } from "next-intl";

function mergePanelDocuments(
    summary: PanelDocument,
    loaded: PanelDocument,
): PanelDocument {
    return {
        ...loaded,
        title:
            summary.title && summary.title !== CASE_TITLE_FALLBACK
                ? summary.title
                : loaded.title,
        metadata: summary.metadata.length ? summary.metadata : loaded.metadata,
        actions: summary.actions?.length ? summary.actions : loaded.actions,
        legal_source: summary.legal_source ?? loaded.legal_source,
        quote_verification: summary.quote_verification ?? loaded.quote_verification,
        quotes: summary.quotes.length ? summary.quotes : loaded.quotes,
    };
}

function friendlyDocumentError(reason: unknown, t: AppTranslate): string {
    if (!(reason instanceof Error)) {
        return t("assistant.useResolvedPanelDocument.couldNotLoadThisDocument");
    }
    // The person has no connection to the legal source that issued this
    // citation: the way out is to connect it, not to retry.
    if ((reason as { code?: unknown }).code === "legal_source_not_connected") {
        return t("legalSources.connectToView");
    }
    let message = reason.message;
    try {
        const parsed = JSON.parse(message) as { detail?: unknown };
        if (typeof parsed.detail === "string") message = parsed.detail;
    } catch {
        // Keep the original message.
    }
    if (message.includes("429") || /rate limit|throttled/i.test(message)) {
        const wait = message.match(/available in\s+(\d+)\s+seconds/i)?.[1];
        return wait
            ? t("assistant.useResolvedPanelDocument.rateLimitedWait", { seconds: Number(wait) })
            : t("assistant.useResolvedPanelDocument.rateLimited");
    }
    return t("assistant.useResolvedPanelDocument.couldNotLoadShortly");
}

export function useResolvedPanelDocument(document: PanelDocument): {
    document: PanelDocument;
    isLoading: boolean;
    error: string | null;
    retry: () => void;
} {
    const t = useTranslations();
    const documentId = document.document_id;
    // The workspace of the chat, review or project the document is opened
    // from (else the active one): a legal source's text is read again with
    // that workspace's connection.
    const workspace = useDocumentWorkspace();
    const needsHydration = documentCapabilities(document).hydrateOnOpen;
    const [request, setRequest] = useState<{
        documentId: string;
        loaded: PanelDocument | null;
        loading: boolean;
        error: string | null;
    } | null>(null);
    const [requestVersion, setRequestVersion] = useState(0);
    const retry = useCallback(
        () => setRequestVersion((current) => current + 1),
        [],
    );

    useEffect(() => {
        if (!needsHydration) return;
        let cancelled = false;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- start the request for a new case or explicit retry
        setRequest({ documentId, loaded: null, loading: true, error: null });
        void getPanelDocument(documentId, workspace)
            .then((loaded) => {
                if (!cancelled)
                    setRequest({
                        documentId,
                        loaded,
                        loading: false,
                        error: null,
                    });
            })
            .catch((reason: unknown) => {
                if (!cancelled)
                    setRequest({
                        documentId,
                        loaded: null,
                        loading: false,
                        error: friendlyDocumentError(reason, t),
                    });
            });
        return () => {
            cancelled = true;
        };
    }, [documentId, needsHydration, requestVersion, workspace]);

    // File metadata is complete: pass the current version through synchronously
    // with its refetch key. Case hydration is keyed by identity, not by incoming
    // summary objects, which can change on every chat token or quote selection.
    if (!needsHydration)
        return { document, isLoading: false, error: null, retry };
    const currentRequest = request?.documentId === documentId ? request : null;
    return {
        document: currentRequest?.loaded
            ? mergePanelDocuments(document, currentRequest.loaded)
            : document,
        isLoading: currentRequest?.loading ?? true,
        error: currentRequest?.error ?? null,
        retry,
    };
}
