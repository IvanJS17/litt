"use client";

import { documentCapabilities } from "./documentCapabilities";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PdfView } from "./views/PdfView";
import { DocxView } from "./views/DocxView";
import type { DocxCloseGuard, DocxSaveState } from "./views/DocxRenderer.types";
import { SpreadsheetView } from "./views/SpreadsheetView";
import { PptxView } from "./views/PptxView";
import { MarkdownView } from "./views/MarkdownView";
import { MediaView } from "./views/MediaView";
import {
    CitationQuotesSection,
    documentQuoteId,
} from "../assistant/CitationQuotesSection";
import { EditCard } from "../assistant/EditCard";
import { expandDocumentQuoteEntry } from "./types";
import type { Citation, ClosedEditStatus, EditAnnotation, PanelDocument } from "./types";
import { cardAsServerHas, useServerCards } from "@/app/lib/serverEditCards";
import { quoteVerificationState } from "../assistant/message/citationVerification";
import { CaseView } from "../assistant/CaseView";
import { useResolvedPanelDocument } from "../assistant/useResolvedPanelDocument";
import type { DocumentVersion } from "@/app/lib/mikeApi";
import { DocumentTitleRow } from "./DocumentTitleRow";
import type { TrainingRelease } from "@/app/hooks/useTrainingVersionStatus";
import { DocumentAnnotationLayer } from "./DocumentAnnotationLayer";
import { resolveDocumentViewType, supportsDocumentSummary } from "@/app/lib/documentViewType";
import { useTranslations } from "next-intl";
import { cn } from "@/app/lib/utils";
import {
    DocumentSummaryPane,
    DocumentViewSwitch,
    useViewerSummary,
    type DocumentView,
} from "./DocumentSummaryPane";

/**
 * Discriminated-union describing which header annotation the viewer is showing.
 *   - "document":  title row + viewer.
 *   - "citation":  title row + relevant quote + viewer.
 *   - "edit":      title row + tracked change + viewer.
 */
export type DocumentContentMode =
    | { kind: "document" }
    | { kind: "citation"; citation: Citation }
    | {
          kind: "edit";
          edit: EditAnnotation;
          changeNumber?: number;
          /**
           * True while an accept/reject request for this exact edit is in
           * flight. Scoped per-edit (not per-document) so sibling edits on
           * the same doc stay clickable.
           */
          isEditReloading?: boolean;
          onResolveStart?: (args: {
              editId: string;
              documentId: string;
              verb: "accept" | "reject";
          }) => void;
          onResolved?: (args: {
              editId: string;
              documentId: string;
              status: ClosedEditStatus;
              versionId: string | null;
              downloadUrl: string | null;
          }) => void;
          onError?: (args: {
              editId: string;
              documentId: string;
              versionId: string | null;
              message: string;
          }) => void;
      };

export interface DocumentContentProps {
    document: PanelDocument;
    mode: DocumentContentMode;
    isReloading?: boolean;
    compactActions?: boolean;
    /** Assistant default: start with editing locked and the DOCX toolbar hidden. */
    showToolbarToggle?: boolean;
    /**
     * Whether the viewer may edit the document. Fails closed: without it a
     * DOCX stays read-only and offers no Edit toggle, so a reader never types
     * into a file whose every save the server would refuse.
     */
    canEdit?: boolean;
    active?: boolean;
    warning?: string | null;
    onWarningDismiss?: () => void;
    /**
     * Dismisses the citation quote / tracked change shown in the header,
     * leaving the document itself open. The host owns this because the mode
     * comes from the tab: hiding the section locally would strand the user if
     * they reopened the same citation, which produces no prop change.
     */
    onCloseAnnotation?: () => void;
    initialScrollTop?: number | null;
    onScrollChange?: (scrollTop: number) => void;
    /** Host controls file freshness and whether bytes outlive an open tab. */
    refetchKey?: number | string;
    cacheBytes?: boolean;
    onVersionChange?: (version: DocumentVersion) => void;
    onCloseGuardReady?: (guard: DocxCloseGuard | null) => void;
    onDownloadReady?: (download: (() => Promise<void>) | null) => void;
    /** LiTT training: whether the shown version may leave LiTT (docs/training.md). */
    onTrainingReleaseChange?: (release: TrainingRelease) => void;
    /** A host that passes `onViewChange` offers «Resumen» in place of the page (the IDE). */
    view?: DocumentView;
    onViewChange?: (view: DocumentView) => void;
    /** The shown version is the document's current one: picking «Resumen» may generate it. */
    isCurrentVersion?: boolean;
    /** The host picks the view itself (the workspace switcher, one panel at a time). */
    hideViewSwitch?: boolean;
    /** Opens with the editing toolbar already on («Editar en el IDE»). */
    initialEditing?: boolean;
    /** The host's panel holding the viewer is on the screen (not folded, not another view of a phone). */
    onScreen?: boolean;
}

/** Under this width the header's save status is a dot (the viewer's useful minimum is DOCUMENT_USEFUL_MIN). */
const HEADER_CRAMPED_WIDTH = 420;

/** Under this width the save status is a dot once the row also holds «Documento | Resumen». */
const HEADER_SWITCH_CRAMPED_WIDTH = 720;

/** Shared viewer content; hosts own tab state, sizing and annotation lifecycle. */
export function DocumentContent({
    document,
    mode,
    isReloading = false,
    compactActions,
    showToolbarToggle = false,
    canEdit = false,
    active = true,
    warning,
    onWarningDismiss,
    onCloseAnnotation,
    initialScrollTop,
    onScrollChange,
    onDownloadReady,
    onTrainingReleaseChange,
    onCloseGuardReady,
    refetchKey,
    cacheBytes = true,
    onVersionChange,
    view = "document",
    onViewChange,
    isCurrentVersion = true,
    hideViewSwitch = false,
    initialEditing = false,
    onScreen = true,
}: DocumentContentProps) {
    const t = useTranslations();
    const contentRef = useRef<HTMLDivElement>(null);
    const [narrow, setNarrow] = useState(false);
    const [cramped, setCramped] = useState(false);
    const [tight, setTight] = useState(false);
    const [toolbarVisible, setToolbarVisible] = useState(!showToolbarToggle);
    useEffect(() => {
        const element = contentRef.current;
        if (!element || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(([entry]) => {
            if (entry.contentRect.width > 0) {
                setNarrow(entry.contentRect.width < 600);
                setCramped(entry.contentRect.width < HEADER_CRAMPED_WIDTH);
                setTight(entry.contentRect.width < HEADER_SWITCH_CRAMPED_WIDTH);
            }
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    const [saveState, setSaveState] = useState<DocxSaveState | null>(null);
    // «Editar en el IDE» turns editing on once, when the editor is ready: a mode that changes while it is still
    // loading the file is lost, and it would open read-only.
    const [startEditing, setStartEditing] = useState(initialEditing);
    if (startEditing && canEdit && saveState?.ready) {
        setStartEditing(false);
        setToolbarVisible(true);
    }
    const onSaveStateChange = useCallback(
        (_documentId: string, state: DocxSaveState | null) =>
            setSaveState(state),
        [],
    );
    const localDownload = useRef<(() => Promise<void>) | null>(null);
    const handleDownloadReady = useCallback(
        (download: (() => Promise<void>) | null) => {
            localDownload.current = download;
            onDownloadReady?.(download);
        },
        [onDownloadReady],
    );
    const {
        document: resolvedDocument,
        isLoading: isDocumentLoading,
        error: documentError,
        retry: retryDocument,
    } = useResolvedPanelDocument(document);

    const documentId = resolvedDocument.document_id;
    const versionId = resolvedDocument.version_id ?? null;
    const isCase = documentCapabilities(resolvedDocument).external;
    const viewType = resolveDocumentViewType({
        filename: resolvedDocument.title,
        fileType: resolvedDocument.type,
    });
    const citation = mode.kind === "citation" ? mode.citation : null;
    const summaryAvailable = !!onViewChange && !isCase && supportsDocumentSummary(viewType);
    const showSummary = summaryAvailable && view === "summary";
    const summary = useViewerSummary({
        documentId,
        versionId,
        isCurrent: isCurrentVersion,
        // A tab left on «Resumen» and then hidden asks for nothing: no one is there to choose to spend the key.
        shown: showSummary && active && onScreen,
    });
    const summaryQuote =
        summary.activeCitation === null ? null : (summary.index?.list[summary.activeCitation] ?? null);
    const { selectCitation } = summary;
    // A citation from the chat (or a tracked change) takes the place of the summary's one.
    const editId = mode.kind === "edit" ? mode.edit.edit_id : null;
    const annotationKey = citation ?? editId;
    const [seenAnnotation, setSeenAnnotation] = useState(annotationKey);
    if (seenAnnotation !== annotationKey) {
        setSeenAnnotation(annotationKey);
        // Only a newly arrived one: choosing a citation of the summary also dismisses the chat's.
        if (annotationKey) selectCitation(null);
    }
    const firstSelectableQuoteIndex =
        mode.kind === "citation"
            ? resolvedDocument.quotes.findIndex(
                  (quote) => quoteVerificationState(quote) !== "unverified",
              )
            : -1;
    const citationQuoteId =
        firstSelectableQuoteIndex >= 0
            ? documentQuoteId(documentId, firstSelectableQuoteIndex)
            : null;
    const [activeCitationQuoteId, setActiveCitationQuoteId] = useState<
        string | null
    >(citationQuoteId);
    const [quoteFocusKey, setQuoteFocusKey] = useState(0);
    const [editFocusKey, setEditFocusKey] = useState(0);

    const activeQuoteIndex = activeCitationQuoteId
        ? Number(activeCitationQuoteId.split(":quote:").at(-1))
        : Number.NaN;
    const activeDocumentQuote = Number.isFinite(activeQuoteIndex)
        ? resolvedDocument.quotes[activeQuoteIndex]
        : undefined;

    const { activeViewerQuotes, activeHighlightCells } = useMemo(() => {
        if (mode.kind !== "citation" || isCase) {
            return {
                activeViewerQuotes: undefined,
                activeHighlightCells: undefined,
            };
        }
        if (!activeDocumentQuote) {
            return {
                activeViewerQuotes: [],
                activeHighlightCells: [],
            };
        }

        return {
            activeViewerQuotes: expandDocumentQuoteEntry({
                page: activeDocumentQuote.target.page,
                quote: activeDocumentQuote.quote,
            }),
            activeHighlightCells:
                activeDocumentQuote.target.cell ||
                activeDocumentQuote.target.sheet
                    ? [
                          {
                              sheet: activeDocumentQuote.target.sheet,
                              cell: activeDocumentQuote.target.cell,
                          },
                      ]
                    : [],
        };
    }, [activeDocumentQuote, isCase, mode.kind]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reset quote selection for a newly opened citation without remounting the editor
        setActiveCitationQuoteId(citationQuoteId);
    }, [citationQuoteId, citation]);

    const handleCitationQuoteSelect = useCallback(
        (quoteId: string) => {
            const shouldSelect = activeCitationQuoteId !== quoteId;
            setActiveCitationQuoteId(shouldSelect ? quoteId : null);
            if (shouldSelect) setQuoteFocusKey((current) => current + 1);
        },
        [activeCitationQuoteId],
    );

    // Choosing it in the summary makes the focused pill inert: focus follows to the card, once it is drawn.
    const citationCardRef = useRef<HTMLDivElement>(null);
    const focusCitationCard = useRef(false);
    useEffect(() => {
        if (!focusCitationCard.current || showSummary || !citationCardRef.current) return;
        focusCitationCard.current = false;
        citationCardRef.current.focus();
    }, [showSummary, summaryQuote]);
    // A citation of the summary shows its page: back to «Documento», marked, with its card above the page.
    function showSummaryCitation(position: number) {
        selectCitation(position);
        setQuoteFocusKey((current) => current + 1);
        onCloseAnnotation?.();
        onViewChange?.("document");
    }
    const viewerQuotes = active ? (summary.quotes ?? activeViewerQuotes) : undefined;

    // The marks to highlight are those the change has in the file now.
    const serverCards = useServerCards();
    const highlightEdit = useMemo(() => {
        if (mode.kind !== "edit") return null;
        const edit = cardAsServerHas(mode.edit, serverCards);
        return {
            key: `${edit.edit_id}:${editFocusKey}`,
            inserted_text: edit.inserted_text,
            deleted_text: edit.deleted_text,
            ins_w_id: edit.ins_w_id ?? null,
            del_w_id: edit.del_w_id ?? null,
            w_ids: edit.w_ids ?? null,
        };
    }, [editFocusKey, mode, serverCards]);

    return (
        <div ref={contentRef} className="flex h-full min-h-0 flex-col">
            <DocumentAnnotationLayer
                title={
                    <DocumentTitleRow
                        document={resolvedDocument}
                        isReloading={isReloading}
                        active={active}
                        compactActions={compactActions ?? narrow}
                        cramped={cramped || (tight && summaryAvailable && !hideViewSwitch)}
                        saveState={saveState}
                        onVersionChange={onVersionChange}
                        onDownload={() => localDownload.current?.()}
                        onTrainingReleaseChange={onTrainingReleaseChange}
                        toolbarVisible={toolbarVisible}
                        onToggleToolbar={
                            viewType === "docx" && canEdit
                                ? () => {
                                      // Editing happens on the page: from «Resumen», go to it with the toolbar on.
                                      if (showSummary) onViewChange?.("document");
                                      setToolbarVisible((visible) => showSummary || !visible);
                                  }
                                : undefined
                        }
                        viewSwitch={
                            summaryAvailable && !hideViewSwitch ? (
                                <DocumentViewSwitch view={view} onChange={onViewChange!} />
                            ) : undefined
                        }
                    />
                }
                annotation={
                    showSummary ? undefined : summaryQuote && summary.index ? (
                        <div
                            ref={citationCardRef}
                            role="group"
                            aria-label={t("assistant.citationQuotesSection.citation")}
                            tabIndex={-1}
                            className="outline-none [&:focus-visible>div>div]:outline-2 [&:focus-visible>div>div]:outline-solid [&:focus-visible>div>div]:outline-offset-2 [&:focus-visible>div>div]:outline-focus"
                        >
                            <CitationQuotesSection
                                quotes={summary.index.list.map((item, position) => ({
                                    id: `summary:${position}`,
                                    quote: item.quote,
                                    quoteLabel: item.page
                                        ? t("assistant.citationQuotesSection.pageNumber", { page: item.page })
                                        : null,
                                }))}
                                currentIndex={summary.activeCitation ?? 0}
                                activeQuoteId={`summary:${summary.activeCitation}`}
                                citationRef={(summary.activeCitation ?? 0) + 1}
                                onStep={(delta) =>
                                    showSummaryCitation(
                                        Math.min(
                                            summary.index!.list.length - 1,
                                            Math.max(0, (summary.activeCitation ?? 0) + delta),
                                        ),
                                    )
                                }
                                onSelect={(_, position) => showSummaryCitation(position)}
                                onClose={() => selectCitation(null)}
                            />
                        </div>
                    ) : mode.kind === "citation" ||
                      (mode.kind === "edit" && !isCase) ? (
                        <>
                            {mode.kind === "citation" && (
                                <CitationQuotesSection
                                    document={resolvedDocument}
                                    activeQuoteId={activeCitationQuoteId}
                                    citationRef={mode.citation.ref}
                                    onSelect={(quote) => {
                                        if (
                                            quote.verificationState !==
                                            "unverified"
                                        ) {
                                            handleCitationQuoteSelect(quote.id);
                                        }
                                    }}
                                    onIndexChange={(index) => {
                                        handleCitationQuoteSelect(
                                            documentQuoteId(documentId, index),
                                        );
                                    }}
                                    onClose={onCloseAnnotation}
                                />
                            )}

                            {mode.kind === "edit" && !isCase && (
                                <div className="px-2 pb-2">
                                    <EditCard
                                        annotation={mode.edit}
                                        changeNumber={mode.changeNumber}
                                        isReloading={mode.isEditReloading}
                                        canEdit={canEdit}
                                        onResolveStart={mode.onResolveStart}
                                        onResolved={mode.onResolved}
                                        onError={mode.onError}
                                        onViewClick={() =>
                                            setEditFocusKey(
                                                (current) => current + 1,
                                            )
                                        }
                                        onClose={onCloseAnnotation}
                                    />
                                </div>
                            )}
                        </>
                    ) : undefined
                }
            >
                {/* Hidden by visibility, never unmounted: the editor, its unsaved text and the scroll stay. */}
                <div
                    data-document-page
                    className={cn("flex min-h-0 flex-1 flex-col", showSummary && "invisible pointer-events-none")}
                    inert={showSummary}
                >
                    {isCase ? (
                        <CaseView
                            document={resolvedDocument}
                            activeQuote={active ? activeDocumentQuote : undefined}
                            quoteFocusKey={quoteFocusKey}
                            isLoading={isDocumentLoading}
                            error={documentError}
                            onRetry={retryDocument}
                            onClearQuote={() => setActiveCitationQuoteId(null)}
                        />
                    ) : viewType === "docx" ? (
                        <DocxView
                            onVersionChange={onVersionChange}
                            onDownloadReady={handleDownloadReady}
                            onSaveStateChange={onSaveStateChange}
                            cacheBytes={cacheBytes}
                            refetchKey={refetchKey}
                            onCloseGuardReady={onCloseGuardReady}
                            defaultMode="edit"
                            canEdit={canEdit}
                            // Read-only while hidden; a permission that resolves
                            // after mount can still enable editing.
                            toolbarVisible={canEdit && toolbarVisible}
                            filename={resolvedDocument.title}
                            documentId={documentId}
                            versionId={versionId ?? undefined}
                            rounded={false}
                            quotes={viewerQuotes}
                            quoteFocusKey={quoteFocusKey}
                            highlightEdit={active ? highlightEdit : null}
                            warning={warning ?? null}
                            onWarningDismiss={onWarningDismiss}
                            initialScrollTop={initialScrollTop ?? null}
                            onScrollChange={onScrollChange}
                        />
                    ) : viewType === "image" || viewType === "audio" ? (
                        <MediaView
                            documentId={documentId}
                            versionId={versionId}
                            filename={resolvedDocument.title}
                            kind={viewType}
                            rounded={false}
                            refetchKey={refetchKey}
                        />
                    ) : viewType === "markdown" ? (
                        <MarkdownView
                            documentId={documentId}
                            versionId={versionId}
                            canEdit={canEdit}
                            rounded={false}
                            refetchKey={refetchKey}
                            quotes={viewerQuotes}
                            quoteFocusKey={quoteFocusKey}
                            onCloseGuardReady={onCloseGuardReady}
                            onSaved={(saved) => onVersionChange?.(saved)}
                        />
                    ) : viewType === "presentation" ? (
                        <PptxView
                            onDownloadReady={handleDownloadReady}
                            cacheBytes={cacheBytes}
                            refetchKey={refetchKey}
                            filename={resolvedDocument.title}
                            documentId={documentId}
                            versionId={versionId}
                            rounded={false}
                            quotes={viewerQuotes}
                            quoteFocusKey={quoteFocusKey}
                        />
                    ) : viewType === "spreadsheet" ? (
                        <SpreadsheetView
                            active={active}
                            documentId={documentId}
                            versionId={versionId}
                            rounded={false}
                            refetchKey={refetchKey}
                            highlightCells={
                                active ? activeHighlightCells : undefined
                            }
                        />
                    ) : (
                        <PdfView
                            refetchKey={refetchKey}
                            doc={{
                                document_id: documentId,
                                version_id: versionId,
                            }}
                            rounded={false}
                            quotes={viewerQuotes}
                            quoteFocusKey={quoteFocusKey}
                        />
                    )}
                </div>
                {summaryAvailable && summary.opened && (
                    <div
                        data-document-summary
                        className={cn("absolute inset-0 flex flex-col", !showSummary && "invisible pointer-events-none")}
                        inert={!showSummary}
                    >
                        <DocumentSummaryPane
                            documentId={documentId}
                            summary={summary}
                            onSelectCitation={(position) => {
                                focusCitationCard.current = true;
                                showSummaryCitation(position);
                            }}
                        />
                    </div>
                )}
            </DocumentAnnotationLayer>
        </div>
    );
}
