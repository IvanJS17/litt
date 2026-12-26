"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFetchDocxBytes } from "@/app/hooks/useFetchDocxBytes";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { getDocumentFileName } from "@/app/lib/mikeApi";
import { DocxRenderBoundary } from "./DocxRenderBoundary";
import { PdfView } from "./PdfView";
import { viewRoundingClass, type ViewRounding } from "./viewRounding";
import type { CitationQuote } from "../types";

// Adapted from open-legal-products/mike 44068a52c (AGPL-3.0). Where upstream
// stops with a download notice, this viewer returns to the PDF rendition the
// server still makes: a deck it cannot open reads exactly as it did before.

// The editor only ever runs in the browser (it renders bytes fetched there),
// so it stays out of the server bundle and its fonts out of the server output.
const PptxRenderer = dynamic(() => import("./EigenpalPptxRenderer"), { ssr: false });
const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** A deck larger than this is neither downloaded whole nor parsed; the PDF rendition opens instead. */
export const PPTX_MAX_VIEW_BYTES = 50 * 1024 * 1024;

const bufferIds = new WeakMap<ArrayBuffer, number>();
let nextBufferId = 0;

// A refetch that brings new bytes gets a fresh renderer and error boundary.
function bufferId(bytes: ArrayBuffer) {
    let id = bufferIds.get(bytes);
    if (id === undefined) {
        id = ++nextBufferId;
        bufferIds.set(bytes, id);
    }
    return id;
}

function downloadPptx(bytes: ArrayBuffer, filename?: string) {
    const name = filename || "presentation.pptx";
    downloadBlob(new Blob([bytes], { type: PPTX_TYPE }), /\.pptx$/i.test(name) ? name : `${name}.pptx`);
}

interface Props {
    documentId: string;
    versionId?: string | null;
    filename?: string;
    refetchKey?: number | string;
    cacheBytes?: boolean;
    /** Cited passages to show; the first one the deck holds is selected. */
    quotes?: CitationQuote[];
    quoteFocusKey?: string | number;
    /** Hands the title row a download of the bytes on screen. */
    onDownloadReady?: (download: (() => Promise<void>) | null) => void;
    rounded?: ViewRounding;
}

/**
 * Read-only PPTX viewer. The deck's own bytes, fetched through the document's
 * authorized `/file` route, are drawn in the browser by EigenPal's PPTX editor
 * in viewing mode. The deck is never changed, and a deck the viewer cannot open
 * (damaged, too large, refused) shows its PDF rendition instead.
 */
export function PptxView(props: Props) {
    // A different deck or version must never briefly show the previous one.
    const identity = JSON.stringify([props.documentId, props.versionId]);
    return <PptxViewContent key={identity} {...props} />;
}

function PptxViewContent({
    documentId, versionId, filename, refetchKey, cacheBytes = true,
    quotes, quoteFocusKey, onDownloadReady, rounded = true,
}: Props) {
    const t = useTranslations();
    const quoteTexts = useMemo(() => (quotes ?? []).map((entry) => entry.quote), [quotes]);
    const { bytes, loading, error } = useFetchDocxBytes(documentId, versionId, refetchKey, null, cacheBytes, PPTX_MAX_VIEW_BYTES);
    // Which bytes the renderer has opened or given up on.
    const [readyBytes, setReadyBytes] = useState<ArrayBuffer | null>(null);
    const [failedBytes, setFailedBytes] = useState<ArrayBuffer | null>(null);

    const onReady = useCallback(() => setReadyBytes(bytes), [bytes]);
    const onFailed = useCallback(() => setFailedBytes(bytes), [bytes]);

    const tooLarge = !!bytes && bytes.byteLength > PPTX_MAX_VIEW_BYTES;
    const useRendition = !!error || tooLarge || (!!bytes && failedBytes === bytes);
    // The name is the server's for this version, asked at the click; the stored
    // one the view was opened with when it cannot be read.
    const download = useCallback(async () => {
        if (bytes) downloadPptx(bytes, await getDocumentFileName(documentId, versionId).catch(() => filename));
    }, [bytes, documentId, versionId, filename]);
    // The viewer cannot change the deck, so its bytes are the file.
    useEffect(() => {
        if (!bytes || useRendition) return;
        onDownloadReady?.(download);
        return () => onDownloadReady?.(null);
    }, [bytes, download, onDownloadReady, useRendition]);

    if (useRendition) {
        return (
            <PdfView
                doc={{ document_id: documentId, version_id: versionId }}
                refetchKey={refetchKey}
                quotes={quotes}
                quoteFocusKey={quoteFocusKey}
                rounded={rounded}
            />
        );
    }

    const pending = loading && !bytes || !!bytes && readyBytes !== bytes;
    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
                className={`document-canvas relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${viewRoundingClass(rounded)}`}
                data-document-id={documentId}
                data-version-id={versionId ?? ""}
            >
                {pending && (
                    <div role="status" aria-label={t("documents.viewers.pptx.loading")} className="absolute inset-0 z-10 flex items-center justify-center bg-app-surface">
                        <Loader2 aria-hidden="true" className="h-7 w-7 animate-spin text-muted-foreground" />
                    </div>
                )}
                <div className="pptx-view-container min-h-0 flex-1">
                    {bytes && (
                        <DocxRenderBoundary key={bufferId(bytes)} onError={onFailed}>
                            <PptxRenderer bytes={bytes} quotes={quoteTexts} quoteFocusKey={quoteFocusKey} onReady={onReady} onRefused={onFailed} />
                        </DocxRenderBoundary>
                    )}
                </div>
            </div>
        </div>
    );
}
