"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { AppTranslate } from "@/i18n/Translate";
import { formatNumericDateTime, formatShortDateTime } from "@/app/lib/dateText";
import { createPortal } from "react-dom";
import {
    AlertCircle,
    AlertTriangle,
    Check,
    Download,
    Eye,
    GitCompare,
    Loader2,
    Pencil,
    Plus,
    Trash2,
    Upload,
} from "lucide-react";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { FileTypeIcon } from "@/app/components/shared/FileTypeIcon";
import { DocumentPaneTitle } from "@/app/components/shared/DocumentPaneTitle";
import { PdfView } from "@/app/components/shared/views/PdfView";
import { DocxView } from "@/app/components/shared/views/DocxView";
import { PptxView } from "@/app/components/shared/views/PptxView";
import { SpreadsheetView } from "@/app/components/shared/views/SpreadsheetView";
import { VersionCompareModal } from "@/app/components/versions/VersionCompareModal";
import { MarkdownView } from "@/app/components/shared/views/MarkdownView";
import { MediaView } from "@/app/components/shared/views/MediaView";
import { CloseButton, PillButtonUI, TabPillButtonUI, TextButtonUI } from "@mike/ui";
import type { Document } from "@/app/components/shared/types";
import type { DocumentVersion } from "@/app/lib/mikeApi";
import { cn } from "@/app/lib/utils";
import { reportFault,
    UserVisibleError,
    notifyError,
} from "@/app/lib/userFacingError";
import { resolveDocumentViewType, supportsDocumentSummary } from "@/app/lib/documentViewType";
import { SUPPORTED_DOCUMENT_ACCEPT } from "@/app/lib/documentUploadValidation";
import { textLayerWarning } from "@/app/lib/textLayerWarning";
import { ScanReadingStatus } from "@/app/components/shared/ScanReadingStatus";
import { SplitDocumentModal } from "@/app/components/modals/SplitDocumentModal";
import { showToast } from "@/app/components/ui/toast";
import type { DocumentSplitCreateResult } from "@mike/contracts";
import {
    LIQUID_FLOAT_PANEL_SURFACE_CLASS,
    LIQUID_GLASS_FLAT_CLASS,
    LIQUID_GLASS_HOVER_CLASS,
    LIQUID_GLASS_SUBTLE_CLASS,
} from "@/app/components/ui/liquid-surface";
import { isTrainingHeld, TrainingHeldNoteUI } from "@mike/ui";
import { TrainingVersionStatus } from "./TrainingVersionStatus";
import { DocumentAuthorshipPanel } from "./DocumentAuthorshipPanel";
import { formatBytes } from "@/app/components/projects/ProjectPageParts";
import { CitationQuotesSection } from "@/app/components/assistant/CitationQuotesSection";
import { DocumentSummaryPanel } from "./DocumentSummaryPanel";
import { EditInIde } from "./EditInIde";
import { DocumentSummaryMenu } from "./DocumentSummaryMenu";
import { useDocumentSummary } from "@/app/hooks/useDocumentSummary";
import { indexSummaryCitations } from "@/app/lib/documentSummaryCitations";

const MIN_DOC_COLUMN_WIDTH = 420;
const DEFAULT_DOC_COLUMN_WIDTH = 620;
const MIN_DATA_COLUMN_WIDTH = 280;
const DEFAULT_DATA_COLUMN_WIDTH = 340;
const RESIZER_WIDTH = 0;
const MAX_PANEL_WIDTH = 1180;

interface DocumentSidePanelProps {
    doc: Document | null;
    displayUrl?: string | null;
    readOnly?: boolean;
    versionId?: string | null;
    currentVersionId?: string | null;
    versions: DocumentVersion[];
    versionsLoading: boolean;
    onClose: () => void;
    onLoadVersions: (docId: string) => Promise<void> | void;
    onSelectVersion: (versionId: string, label: string) => void;
    onDownloadDocument: (docId: string) => Promise<void> | void;
    onDownloadVersion: (
        docId: string,
        versionId: string,
        filename: string,
    ) => Promise<void> | void;
    onRenameVersion: (
        docId: string,
        versionId: string,
        filename: string,
    ) => Promise<void> | void;
    onDeleteVersion: (docId: string, versionId: string) => Promise<void> | void;
    onUploadNewVersion: (
        doc: Document,
        file: File,
        filename: string,
    ) => Promise<void>;
    onReplaceVersion: (
        docId: string,
        versionId: string,
        file: File,
        filename: string,
    ) => Promise<void> | void;
    canDelete?: boolean;
    onOwnerOnlyAction?: (action: string) => void;
    onDelete: (doc: Document) => Promise<void> | void;
    /** Read-only panels only: copies the document into the caller's collection. */
    onAdd?: (doc: Document) => void;
    addLabel?: string;
    /** LiTT training: a version was approved; reload what shows its status. */
    onTrainingApproved?: (docId: string) => void;
    /** A scan reading that was running has finished; reload what shows the document's text state. */
    onScanRead?: (docId: string) => void;
    /** "Separar expediente" created new documents beside this one; reload the list that shows them. */
    onSplitCreated?: (result: DocumentSplitCreateResult) => void;
    /** The matter role's «content.edit». A host that passes it offers «Editar en el IDE» on a matter's Word file. */
    canEditContent?: boolean;
}

/** The tab the person used last (the summary or the details), kept in this browser. */
const PANEL_TAB_KEY = "litt.documentPanelTab";
type PanelTab = "summary" | "details";

function readStoredTab(): PanelTab {
    try {
        return window.localStorage.getItem(PANEL_TAB_KEY) === "details" ? "details" : "summary";
    } catch {
        return "summary";
    }
}

/**
 * No version picked means the document as it stands. A picked version is the
 * current one only when the current version is known and it is that one.
 */
export function isCurrentVersion(
    selectedVersionId: string | null | undefined,
    currentVersionId: string | null | undefined,
): boolean {
    return selectedVersionId == null || selectedVersionId === currentVersionId;
}

export function DocumentSidePanel({
    doc,
    displayUrl,
    readOnly = false,
    versionId,
    currentVersionId,
    versions,
    versionsLoading,
    onClose,
    onLoadVersions,
    onSelectVersion,
    onDownloadDocument,
    onDownloadVersion,
    onRenameVersion,
    onDeleteVersion,
    onUploadNewVersion,
    onReplaceVersion,
    canDelete = true,
    onOwnerOnlyAction,
    onDelete,
    onAdd,
    addLabel,
    onTrainingApproved,
    onScanRead,
    onSplitCreated,
    canEditContent,
}: DocumentSidePanelProps) {
    const t = useTranslations();
    const format = useFormatter();
    const [mounted, setMounted] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [editingName, setEditingName] = useState(false);
    const [nameDraft, setNameDraft] = useState("");
    const [savingName, setSavingName] = useState(false);
    const [nameError, setNameError] = useState<string | null>(null);
    const [deletingVersionId, setDeletingVersionId] = useState<string | null>(
        null,
    );
    // Pages still without text after a reading that finished while this panel was open.
    const [readTextless, setReadTextless] = useState<{
        docId: string;
        count: number | null;
    } | null>(null);
    const [replaceTargetVersion, setReplaceTargetVersion] =
        useState<DocumentVersion | null>(null);
    const [replaceFile, setReplaceFile] = useState<File | null>(null);
    const [replaceConfirmOpen, setReplaceConfirmOpen] = useState(false);
    const [replacingVersionId, setReplacingVersionId] = useState<string | null>(
        null,
    );
    const [compareOpen, setCompareOpen] = useState(false);
    const [splitOpen, setSplitOpen] = useState(false);
    const [splitReading, setSplitReading] = useState<"none" | "processing" | "ready" | "failed">("none");
    const [deletingDocument, setDeletingDocument] = useState(false);
    const [confirmDeleteDocumentOpen, setConfirmDeleteDocumentOpen] =
        useState(false);
    const [deleteDocumentStatus, setDeleteDocumentStatus] = useState<
        "idle" | "deleting" | "deleted"
    >("idle");
    const [dataColumnWidth, setDataColumnWidth] = useState(
        DEFAULT_DATA_COLUMN_WIDTH,
    );
    const [panelWidth, setPanelWidth] = useState(
        DEFAULT_DOC_COLUMN_WIDTH + RESIZER_WIDTH + DEFAULT_DATA_COLUMN_WIDTH,
    );
    const [isMobile, setIsMobile] = useState(false);
    const [mobilePane, setMobilePane] = useState<"document" | "summary" | "details">(
        "document",
    );
    const [tab, setTab] = useState<PanelTab>(readStoredTab);
    // The citation of the summary shown in the viewer (its position in the summary's one list), or none.
    const [activeCitation, setActiveCitation] = useState<number | null>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    // Menus and popups opened from the panel portal outside its DOM, but their
    // events still propagate through the panel's React tree.
    const panelEvents = useRef(new WeakSet<Event>());
    const fileInputRef = useRef<HTMLInputElement>(null);
    const replaceFileInputRef = useRef<HTMLInputElement>(null);
    const dragStartX = useRef(0);
    const dragStartDataWidth = useRef(DEFAULT_DATA_COLUMN_WIDTH);
    const dragStartPanelWidth = useRef(
        DEFAULT_DOC_COLUMN_WIDTH + RESIZER_WIDTH + DEFAULT_DATA_COLUMN_WIDTH,
    );

    // The post-delete close runs after a short confirmation; cancel it if the panel unmounts first.
    const deleteCloseTimer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(deleteCloseTimer.current), []);

    useEffect(() => setMounted(true), []);

    useEffect(() => {
        if (!mounted) return;
        function handleWindowResize() {
            setIsMobile(window.innerWidth < 768);
            setPanelWidth((width) => clampPanelWidth(width, dataColumnWidth));
        }
        handleWindowResize();
        window.addEventListener("resize", handleWindowResize);
        return () => window.removeEventListener("resize", handleWindowResize);
    }, [dataColumnWidth, mounted]);

    useEffect(() => {
        if (!doc) return;
        setUploadError(null);
        if (!readOnly) void onLoadVersions(doc.id);
        // The selected document is the fetch identity; callers commonly pass
        // an inline adapter for onLoadVersions.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc?.id, readOnly]);

    useEffect(() => {
        setEditingName(false);
        setNameDraft("");
        setNameError(null);
        setReplaceTargetVersion(null);
        setReplaceFile(null);
        setReplaceConfirmOpen(false);
        setMobilePane("document");
        setActiveCitation(null);
    }, [doc?.id, versionId, currentVersionId]);

    // The summary of the version on show. Opening the document's current version starts its summary (once, on the
    // server); the hook sits above the early return below so it runs whatever tab is on show.
    const summaryVersion =
        versions.find((version) => version.id === versionId) ??
        versions.find((version) => version.id === currentVersionId) ??
        null;
    const summaryVersionId = summaryVersion?.id ?? versionId ?? null;
    const summaryViewType = doc
        ? resolveDocumentViewType({
              filename: summaryVersion?.filename?.trim() || doc.filename,
              fileType: summaryVersion ? fileTypeForVersion(summaryVersion, doc.file_type) : doc.file_type,
          })
        : null;
    const summaryAvailable =
        !!doc && !readOnly && !displayUrl && !!summaryViewType && supportsDocumentSummary(summaryViewType);
    const summary = useDocumentSummary({
        documentId: doc?.id ?? "",
        versionId: summaryVersionId,
        isCurrent: isCurrentVersion(summaryVersionId, currentVersionId),
        enabled: mounted && summaryAvailable,
    });
    const summaryRecord = summary.state?.summary ?? null;
    const summaryIndex = useMemo(
        () => (summaryRecord ? indexSummaryCitations(summaryRecord.content) : null),
        [summaryRecord],
    );
    const summaryStamp = summaryRecord?.generated_at ?? null;
    useEffect(() => setActiveCitation(null), [summaryStamp]);
    const showSummary = summaryAvailable && (isMobile ? mobilePane === "summary" : tab === "summary");
    // At 390 the summary and the document take turns: the column keeps how far it was read.
    const summaryScroll = useRef<HTMLDivElement>(null);
    const summaryScrolled = useRef(0);
    useEffect(() => {
        if (showSummary && summaryScroll.current) summaryScroll.current.scrollTop = summaryScrolled.current;
    }, [showSummary]);

    useEffect(() => {
        if (!mounted || !doc) return;

        const handleOutsidePointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (
                !(target instanceof Node) ||
                panelRef.current?.contains(target) ||
                panelEvents.current.has(event)
            ) {
                return;
            }

            if (
                event
                    .composedPath()
                    .some(
                        (node) =>
                            node instanceof HTMLElement &&
                            node.hasAttribute("data-document-row"),
                    )
            ) {
                return;
            }

            // A failure notice for this panel (Retry, Contact support) renders
            // outside it; clicking one must not close the panel underneath.
            if (
                target instanceof Element &&
                target.closest('[aria-label="Notifications"]')
            ) {
                return;
            }

            if (replaceConfirmOpen || confirmDeleteDocumentOpen) {
                return;
            }

            onClose();
        };

        document.addEventListener("pointerdown", handleOutsidePointerDown);
        return () =>
            document.removeEventListener(
                "pointerdown",
                handleOutsidePointerDown,
            );
    }, [
        confirmDeleteDocumentOpen,
        doc,
        mounted,
        onClose,
        replaceConfirmOpen,
    ]);

    if (!mounted || !doc) return null;

    const activeDoc = doc;
    const documentId = activeDoc.id;
    const newVersionAccept = SUPPORTED_DOCUMENT_ACCEPT;
    // Latest first: by version number, then by upload time.
    const orderedVersions = [...versions].sort(
        (a, b) =>
            (b.version_number ?? -Infinity) -
                (a.version_number ?? -Infinity) ||
            b.created_at.localeCompare(a.created_at),
    );
    const activeVersionCount = versions.filter(
        (version) => version.deleted_at == null,
    ).length;
    const selectedVersion =
        versions.find((version) => version.id === versionId) ??
        versions.find((version) => version.id === currentVersionId) ??
        orderedVersions[0] ??
        null;
    const selectedVersionId = selectedVersion?.id ?? versionId ?? null;
    const selectedFilename = selectedVersion?.filename?.trim() || doc.filename;
    const selectedFileType =
        selectedVersion != null
            ? fileTypeForVersion(selectedVersion, doc.file_type)
            : doc.file_type;
    const selectedViewType = resolveDocumentViewType({
        filename: selectedFilename,
        fileType: selectedFileType,
    });
    const selectedSizeBytes =
        selectedVersion?.size_bytes === undefined
            ? doc.size_bytes
            : selectedVersion.size_bytes;
    const selectedPageCount =
        selectedVersion?.page_count === undefined
            ? doc.page_count
            : selectedVersion.page_count;
    const isSelectedCurrentPdf =
        !readOnly &&
        selectedFileType?.toLowerCase() === "pdf" &&
        isCurrentVersion(selectedVersionId, currentVersionId);
    const selectedTextless =
        readTextless?.docId === doc.id && isSelectedCurrentPdf
            ? readTextless.count
            : selectedVersion?.textless_page_count === undefined
              ? doc.textless_page_count
              : selectedVersion.textless_page_count;
    const selectedTextLayerWarning = textLayerWarning(
        selectedPageCount,
        selectedTextless,
    );
    const selectedVersionNumber =
        selectedVersion?.version_number ?? doc.active_version_number ?? null;
    const selectedUploadedAt = selectedVersion?.created_at ?? doc.created_at;
    const selectedExtension = filenameExtension(selectedFilename);
    // LiTT training: before the versions load, the row's own status speaks
    // for the current version.
    const selectedHeld = selectedVersion
        ? isTrainingHeld(selectedVersion)
        : isTrainingHeld(doc);
    const replaceFileType = replaceTargetVersion
        ? fileTypeForVersion(replaceTargetVersion, selectedFileType)
        : selectedFileType;
    const replaceVersionAccept =
        replaceFileType === "pdf"
            ? ".pdf"
            : replaceFileType === "md"
              ? ".md"
              : ".docx,.doc";
    const ownerLabel =
        doc.owner_display_name?.trim() || doc.owner_email?.trim() || "—";

    const activeQuote = activeCitation !== null ? summaryIndex?.list[activeCitation] ?? null : null;
    const viewerQuotes = activeQuote
        ? [{ page: activeQuote.page ?? undefined, quote: activeQuote.quote }]
        : undefined;

    function chooseTab(next: PanelTab) {
        setTab(next);
        if (isMobile) setMobilePane(next);
        try {
            window.localStorage.setItem(PANEL_TAB_KEY, next);
        } catch {
            // The choice is only not remembered.
        }
    }

    function selectCitation(position: number) {
        setActiveCitation(position);
        // At 390 the viewer is another pane: tapping a citation goes to the document.
        if (isMobile) setMobilePane("document");
    }

    function stepCitation(delta: -1 | 1) {
        const total = summaryIndex?.list.length ?? 0;
        setActiveCitation((current) => (current === null || total === 0 ? current : Math.min(total - 1, Math.max(0, current + delta))));
    }

    async function handleSaveName() {
        if (!selectedVersionId) return;
        const trimmed = nameDraft.trim();
        if (!trimmed) {
            setNameError(t("shared.documentSidePanel.nameIsRequired"));
            return;
        }
        if (hasExtensionChange(selectedFilename, trimmed)) {
            notifyError(
                new UserVisibleError(
                    selectedExtension
                        ? t("shared.documentSidePanel.fileExtensionsCannotBeChangedKeep", { extension: selectedExtension })
                        : t("shared.documentSidePanel.fileExtensionsCannotBeChanged"),
                    { kind: "validation" },
                ),
                { action: t("shared.documentSidePanel.renameThisVersion") },
            );
            return;
        }
        if (trimmed === selectedFilename) {
            setEditingName(false);
            setNameError(null);
            return;
        }

        setSavingName(true);
        setNameError(null);
        try {
            await onRenameVersion(documentId, selectedVersionId, trimmed);
            setEditingName(false);
        } catch (err) {
            setNameError(
                reportFault(err, {
                    action: t("shared.documentSidePanel.renameThisVersion"),
                    fallback: t("shared.documentSidePanel.couldNotSaveTheNewName"),
                    operation: "documents.edit",
                }).message,
            );
        } finally {
            setSavingName(false);
        }
    }

    async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0] ?? null;
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (!file || !doc) return;
        setUploadError(null);
        setUploading(true);
        try {
            await onUploadNewVersion(doc, file, file.name);
        } catch (err) {
            setUploadError(
                reportFault(err, {
                    action: t("shared.documentSidePanel.uploadANewVersion"),
                    fallback:
                        t("shared.documentSidePanel.theNewVersionCouldNotBe"),
                    operation: "documents.upload",
                }).message,
            );
        } finally {
            setUploading(false);
        }
    }

    async function handleDeleteVersion(versionIdToDelete: string) {
        if (!canDelete) {
            onOwnerOnlyAction?.(t("shared.documentSidePanel.deleteThisDocumentVersion"));
            return;
        }
        setDeletingVersionId(versionIdToDelete);
        try {
            await onDeleteVersion(documentId, versionIdToDelete);
        } catch (err) {
            notifyError(err, {
                action: t("shared.documentSidePanel.deleteThisVersion"),
                operation: "documents.edit",
                onRetry: () => void handleDeleteVersion(versionIdToDelete),
                supportNote: `Document: ${selectedFilename}`,
            });
        } finally {
            setDeletingVersionId(null);
        }
    }

    function requestReplaceVersion(version: DocumentVersion) {
        setUploadError(null);
        setReplaceTargetVersion(version);
        setReplaceFile(null);
        window.setTimeout(() => replaceFileInputRef.current?.click(), 0);
    }

    function handleReplaceFileInputChange(
        e: React.ChangeEvent<HTMLInputElement>,
    ) {
        const file = e.target.files?.[0] ?? null;
        e.target.value = "";
        if (!file || !replaceTargetVersion) return;
        setReplaceFile(file);
        setReplaceConfirmOpen(true);
    }

    async function handleConfirmReplaceVersion() {
        if (!replaceTargetVersion || !replaceFile) return;
        const targetId = replaceTargetVersion.id;
        setReplacingVersionId(targetId);
        setUploadError(null);
        try {
            await onReplaceVersion(
                documentId,
                targetId,
                replaceFile,
                replaceFile.name,
            );
            setReplaceConfirmOpen(false);
            setReplaceTargetVersion(null);
            setReplaceFile(null);
        } catch (err) {
            setUploadError(
                reportFault(err, {
                    action: t("shared.documentSidePanel.replaceThisVersion"),
                    fallback: t("shared.documentSidePanel.thisVersionCouldNotBeReplaced"),
                    operation: "documents.upload",
                }).message,
            );
        } finally {
            setReplacingVersionId(null);
        }
    }

    async function handleDeleteDocument() {
        if (deleteDocumentStatus === "deleting") return;
        setDeleteDocumentStatus("deleting");
        setDeletingDocument(true);
        try {
            await onDelete(activeDoc);
            setDeleteDocumentStatus("deleted");
            deleteCloseTimer.current = window.setTimeout(() => {
                setConfirmDeleteDocumentOpen(false);
                setDeleteDocumentStatus("idle");
                onClose();
            }, 650);
        } catch (err) {
            setDeleteDocumentStatus("idle");
            notifyError(err, {
                action: t("shared.documentSidePanel.deleteThisDocument"),
                operation: "documents.edit",
                onRetry: requestDeleteDocument,
                supportNote: `Document: ${selectedFilename}`,
            });
        } finally {
            setDeletingDocument(false);
        }
    }

    function requestDeleteDocument() {
        if (!canDelete) {
            onOwnerOnlyAction?.(t("shared.documentSidePanel.deleteThisDocument"));
            return;
        }
        // Always ask: a delete has no undo, whether it takes one version or
        // several with it.
        setDeleteDocumentStatus("idle");
        setConfirmDeleteDocumentOpen(true);
    }

    function handleResizeMouseDown(e: React.MouseEvent<HTMLDivElement>) {
        e.preventDefault();
        dragStartX.current = e.clientX;
        dragStartDataWidth.current = dataColumnWidth;

        const handleMouseMove = (event: MouseEvent) => {
            const panelWidth =
                panelRef.current?.clientWidth ?? window.innerWidth;
            const maxDataWidth = Math.max(
                MIN_DATA_COLUMN_WIDTH,
                panelWidth - MIN_DOC_COLUMN_WIDTH - RESIZER_WIDTH,
            );
            const nextWidth =
                dragStartDataWidth.current +
                (dragStartX.current - event.clientX);
            setDataColumnWidth(
                Math.min(
                    maxDataWidth,
                    Math.max(MIN_DATA_COLUMN_WIDTH, nextWidth),
                ),
            );
        };

        const handleMouseUp = () => {
            document.removeEventListener("mousemove", handleMouseMove);
            document.removeEventListener("mouseup", handleMouseUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        };

        document.addEventListener("mousemove", handleMouseMove);
        document.addEventListener("mouseup", handleMouseUp);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    }

    function handlePanelResizeMouseDown(e: React.MouseEvent<HTMLDivElement>) {
        e.preventDefault();
        dragStartX.current = e.clientX;
        dragStartPanelWidth.current = panelWidth;

        const handleMouseMove = (event: MouseEvent) => {
            const nextWidth =
                dragStartPanelWidth.current +
                (dragStartX.current - event.clientX);
            setPanelWidth(clampPanelWidth(nextWidth, dataColumnWidth));
        };

        const handleMouseUp = () => {
            document.removeEventListener("mousemove", handleMouseMove);
            document.removeEventListener("mouseup", handleMouseUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        };

        document.addEventListener("mousemove", handleMouseMove);
        document.addEventListener("mouseup", handleMouseUp);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    }

    return createPortal(
        <div
            ref={panelRef}
            onPointerDownCapture={(event) =>
                panelEvents.current.add(event.nativeEvent)
            }
            className={cn(
                "fixed z-[190] flex flex-col",
                LIQUID_FLOAT_PANEL_SURFACE_CLASS,
                "inset-3 md:left-auto overflow-hidden",
            )}
            style={isMobile ? undefined : { width: panelWidth }}
        >
            <div
                onMouseDown={handlePanelResizeMouseDown}
                className="absolute inset-y-0 left-0 z-20 hidden w-1 cursor-col-resize bg-transparent transition-colors hover:bg-interactive/60 active:bg-interactive md:block"
                title={t("shared.documentSidePanel.resizeDocumentView")}
            />
            <div className="flex shrink-0 justify-end px-3 py-2 md:absolute md:right-3 md:top-3 md:z-20 md:p-0">
                <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex h-7 items-center rounded-full bg-gray-200/70 p-0.5 md:hidden">
                        <button
                            type="button"
                            onClick={() => setMobilePane("document")}
                            className={cn(
                                "h-6 rounded-full px-2 text-2xs font-medium transition-colors",
                                mobilePane === "document"
                                    ? `${LIQUID_GLASS_SUBTLE_CLASS} text-gray-900`
                                    : "text-gray-500 hover:text-gray-800",
                            )}
                        >
                            {t("shared.documentSidePanel.document")}
                        </button>
                        {summaryAvailable && (
                            <button
                                type="button"
                                onClick={() => chooseTab("summary")}
                                className={cn(
                                    "h-6 rounded-full px-2 text-2xs font-medium transition-colors",
                                    mobilePane === "summary"
                                        ? `${LIQUID_GLASS_SUBTLE_CLASS} text-gray-900`
                                        : "text-gray-500 hover:text-gray-800",
                                )}
                            >
                                {t("shared.documentSidePanel.summary.tab")}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => (summaryAvailable ? chooseTab("details") : setMobilePane("details"))}
                            className={cn(
                                "h-6 rounded-full px-2 text-2xs font-medium transition-colors",
                                mobilePane === "details"
                                    ? `${LIQUID_GLASS_SUBTLE_CLASS} text-gray-900`
                                    : "text-gray-500 hover:text-gray-800",
                            )}
                        >
                            {t("shared.documentSidePanel.details")}
                        </button>
                    </div>
                    <CloseButton onClick={onClose} label={t("shared.documentSidePanel.closePanel")} />
                </div>
            </div>

            {/* Two rows on desktop: the title row, then the view. The details
                column starts on the second row, so it stays level with the
                view however many lines a long filename wraps onto. */}
            <div
                className="grid min-h-0 flex-1 md:grid-rows-[auto_minmax(0,1fr)]"
                style={{
                    gridTemplateColumns: isMobile
                        ? "minmax(0, 1fr)"
                        : `minmax(${MIN_DOC_COLUMN_WIDTH}px, 1fr) ${RESIZER_WIDTH}px ${dataColumnWidth}px`,
                }}
            >
                <section
                    className={cn(
                        "min-h-0 min-w-0 flex-col md:row-span-2 md:grid md:grid-rows-subgrid",
                        mobilePane === "document" ? "flex" : "hidden",
                    )}
                >
                    <DocumentPaneTitle
                        filename={selectedFilename}
                        fileType={selectedFileType}
                        versionNumber={selectedVersionNumber}
                        actions={
                            // The IDE exists inside a matter only, and only a Word file is edited there.
                            !readOnly && !displayUrl && doc.project_id && canEditContent !== undefined && selectedViewType === "docx" ? (
                                <EditInIde
                                    documentId={doc.id}
                                    projectId={doc.project_id}
                                    canEditContent={canEditContent}
                                    currentVersionNumber={
                                        isCurrentVersion(selectedVersionId, currentVersionId)
                                            ? null
                                            : (versions.find((version) => version.id === currentVersionId)?.version_number ?? null)
                                    }
                                />
                            ) : undefined
                        }
                    />
                    {/* At 390 the details are another tab: a draft's mark and who
                        approves it also go with the document itself. */}
                    {isMobile && selectedHeld && (
                        <TrainingVersionStatus
                            className="mx-5 mb-2"
                            documentId={doc.id}
                            versionId={selectedVersionId}
                            held
                            canApprove={selectedVersion?.training_can_approve === true}
                            onApproved={() => onTrainingApproved?.(doc.id)}
                        />
                    )}
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                        {/* The citation of the summary: in the flow above the page, never over the highlighted text. It sits inside the viewer's column so the title stays the first row of the grid. */}
                        {activeQuote && summaryIndex && (
                            <div className="shrink-0">
                                <CitationQuotesSection
                                    quotes={summaryIndex.list.map((citation, position) => ({
                                        id: `summary:${position}`,
                                        quote: citation.quote,
                                        quoteLabel: citation.page
                                            ? t("assistant.citationQuotesSection.pageNumber", { page: citation.page })
                                            : null,
                                    }))}
                                    currentIndex={activeCitation ?? 0}
                                    activeQuoteId={`summary:${activeCitation}`}
                                    citationRef={(activeCitation ?? 0) + 1}
                                    onStep={stepCitation}
                                    onSelect={(_, position) => setActiveCitation(position)}
                                    onClose={() => setActiveCitation(null)}
                                />
                            </div>
                        )}
                        {selectedViewType === "spreadsheet" ? (
                            <SpreadsheetView
                                rounded="top-right"
                                key={`${selectedVersionId ?? "current"}:${selectedUploadedAt ?? ""}:${selectedSizeBytes ?? ""}`}
                                documentId={doc.id}
                                versionId={selectedVersionId}
                                displayUrl={displayUrl}
                            />
                        ) : selectedViewType === "image" || selectedViewType === "audio" ? (
                            <MediaView
                                rounded="top-right"
                                key={`${selectedVersionId ?? "current"}:${selectedUploadedAt ?? ""}:${selectedSizeBytes ?? ""}`}
                                documentId={doc.id}
                                versionId={selectedVersionId}
                                filename={selectedFilename}
                                kind={selectedViewType}
                            />
                        ) : selectedViewType === "markdown" ? (
                            <MarkdownView
                                rounded="top-right"
                                key={`${selectedVersionId ?? "current"}:${selectedUploadedAt ?? ""}:${selectedSizeBytes ?? ""}`}
                                documentId={doc.id}
                                versionId={selectedVersionId}
                                canEdit={!readOnly && !displayUrl}
                                onSaved={(saved) => {
                                    void onLoadVersions(doc.id);
                                    onSelectVersion(
                                        saved.id,
                                        saved.filename,
                                    );
                                }}
                            />
                        ) : selectedViewType === "docx" ? (
                            <DocxView
                                rounded="top-right"
                                // A read-only preview: no EigenPal editing toolbar.
                                toolbarVisible={false}
                                filename={doc.filename}
                                key={`${selectedVersionId ?? "current"}:${selectedUploadedAt ?? ""}:${selectedSizeBytes ?? ""}`}
                                documentId={doc.id}
                                versionId={selectedVersionId}
                                displayUrl={displayUrl}
                                quotes={viewerQuotes}
                            />
                        ) : selectedViewType === "presentation" && !displayUrl ? (
                            // A deck is drawn from its own bytes. A catalog
                            // document read through its display URL keeps
                            // the PDF that URL serves.
                            <PptxView
                                rounded="top-right"
                                filename={selectedFilename}
                                key={`${selectedVersionId ?? "current"}:${selectedUploadedAt ?? ""}:${selectedSizeBytes ?? ""}`}
                                documentId={doc.id}
                                versionId={selectedVersionId}
                                quotes={viewerQuotes}
                            />
                        ) : (
                            <PdfView
                                rounded="top-right"
                                key={`${selectedVersionId ?? "current"}:${selectedUploadedAt ?? ""}:${selectedSizeBytes ?? ""}`}
                                doc={{
                                    document_id: doc.id,
                                    version_id: selectedVersionId,
                                }}
                                displayUrl={displayUrl}
                                quotes={viewerQuotes}
                                quoteFocusKey={activeCitation ?? undefined}
                            />
                        )}
                    </div>
                </section>

                <div
                    onMouseDown={handleResizeMouseDown}
                    className={cn(
                        "relative z-10 hidden w-1.5 -translate-x-1/2 cursor-col-resize transition-colors md:row-span-2 md:block",
                        "bg-transparent hover:bg-interactive/60 active:bg-interactive",
                    )}
                    title={t("shared.documentSidePanel.resizeDocumentPanel")}
                />

                <aside
                    className={cn(
                        "mt-2 mr-3 ml-5 min-h-0 flex-col md:col-start-3 md:row-start-2 md:mt-0",
                        mobilePane === "details" || mobilePane === "summary" ? "flex" : "hidden md:flex",
                    )}
                >
                    {summaryAvailable && (
                        <div className={cn("mb-3 flex shrink-0 items-center justify-between gap-2", !showSummary && "max-md:hidden")}>
                            <div role="group" aria-label={t("shared.documentSidePanel.summary.tabs")} className="flex items-center gap-1 max-md:hidden">
                                <TabPillButtonUI surface="plain" active={tab === "summary"} onClick={() => chooseTab("summary")}>
                                    {t("shared.documentSidePanel.summary.tab")}
                                </TabPillButtonUI>
                                <TabPillButtonUI surface="plain" active={tab === "details"} onClick={() => chooseTab("details")}>
                                    {t("shared.documentSidePanel.details")}
                                </TabPillButtonUI>
                            </div>
                            {summaryRecord && (
                                <p className="text-xs text-gray-500 md:hidden">
                                    {t("shared.documentSidePanel.summary.mobileLabel", { version: summaryRecord.version_number ?? "—" })}
                                </p>
                            )}
                            {showSummary && (
                                <div className="ml-auto">
                                    <DocumentSummaryMenu
                                        documentId={doc.id}
                                        record={summaryRecord}
                                        canGenerate={summary.state?.can_generate === true}
                                        busy={summary.busy}
                                        onRegenerate={() => void summary.generate()}
                                    />
                                </div>
                            )}
                        </div>
                    )}
                    {summaryAvailable && (
                        <div
                            ref={summaryScroll}
                            onScroll={(event) => {
                                if (showSummary) summaryScrolled.current = event.currentTarget.scrollTop;
                            }}
                            className={cn("min-h-0 flex-1 overflow-y-auto pb-3 pr-1", !showSummary && "hidden")}
                        >
                            <DocumentSummaryPanel
                                state={summary.state}
                                loadFailed={summary.loadFailed}
                                busy={summary.busy}
                                isCurrentVersion={isCurrentVersion(selectedVersionId, currentVersionId)}
                                index={summaryIndex}
                                activeCitation={activeCitation}
                                onSelectCitation={selectCitation}
                                onGenerate={() => void summary.generate()}
                                onReload={summary.reload}
                            />
                        </div>
                    )}
                    {/* Kept mounted behind the summary: the reading of a scan and its status live here. */}
                    <div className={cn("flex min-h-0 flex-1 flex-col", showSummary && "hidden")}>
                    <div className="mb-4 shrink-0">
                        <div className="mb-3 text-xs font-medium text-gray-900">
                            {t("shared.documentSidePanel.name")}
                        </div>
                        {editingName ? (
                            <div className="space-y-1.5">
                                <div className="flex min-h-6 items-center gap-2">
                                    <input
                                        value={nameDraft}
                                        onChange={(e) => {
                                            setNameDraft(e.target.value);
                                            setNameError(null);
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                void handleSaveName();
                                            }
                                            if (e.key === "Escape") {
                                                setEditingName(false);
                                                setNameError(null);
                                            }
                                        }}
                                        className="h-6 min-w-0 flex-1 border-0 border-b border-gray-300 bg-transparent px-0 text-xs leading-6 text-gray-900 outline-none transition-colors focus:border-gray-500"
                                        autoFocus
                                    />
                                    <button
                                        type="button"
                                        onClick={() => void handleSaveName()}
                                        disabled={savingName}
                                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-interactive-soft hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-40"
                                        title={t("shared.documentSidePanel.saveName")}
                                    >
                                        {savingName ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                            <Check className="h-3.5 w-3.5" />
                                        )}
                                    </button>
                                </div>
                                {nameError && (
                                    <div className="text-xs text-red-600">
                                        {nameError}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="flex min-h-6 items-center gap-2">
                                <div className="min-w-0 flex-1 py-0.5 text-xs leading-5 text-gray-800 [overflow-wrap:anywhere]">
                                    {selectedFilename}
                                </div>
                                {selectedVersionId && !readOnly && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setNameDraft(selectedFilename);
                                            setEditingName(true);
                                            setNameError(null);
                                        }}
                                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-interactive-soft hover:text-gray-900"
                                        title={t("shared.documentSidePanel.editName")}
                                    >
                                        <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="mb-3 shrink-0 text-xs font-medium text-gray-900">
                        {t("shared.documentSidePanel.documentData")}
                    </div>
                    <div className="shrink-0 rounded-xl py-2">
                        <div className="space-y-1.5">
                            <DataRow
                                label={t("shared.documentSidePanel.type")}
                                value={selectedFileType ?? "—"}
                            />
                            <DataRow
                                label={t("shared.documentSidePanel.size")}
                                value={
                                    selectedSizeBytes != null
                                        ? formatBytes(selectedSizeBytes)
                                        : "—"
                                }
                            />
                            <DataRow
                                label={t("shared.documentSidePanel.version")}
                                value={
                                    selectedVersionNumber != null
                                        ? String(selectedVersionNumber)
                                        : "—"
                                }
                            />
                            <DataRow label={t("shared.documentSidePanel.uploadedBy")} value={ownerLabel} />
                            <DataRow
                                label={t("shared.documentSidePanel.uploaded")}
                                value={
                                    selectedUploadedAt
                                        ? formatShortDateTime(format, selectedUploadedAt)
                                        : "—"
                                }
                            />
                            {/* A picture or a voice note has no pages. */}
                            {selectedViewType === "image" || selectedViewType === "audio" ? null : (
                                <DataRow
                                    label={t("shared.documentSidePanel.pages")}
                                    value={
                                        selectedPageCount != null
                                            ? String(selectedPageCount)
                                            : "—"
                                    }
                                />
                            )}
                            <TrainingVersionStatus
                                documentId={doc.id}
                                versionId={selectedVersionId}
                                held={selectedHeld}
                                canApprove={selectedVersion?.training_can_approve === true}
                                onApproved={() => onTrainingApproved?.(doc.id)}
                            />
                            {selectedVersion?.training_authorship === true && (
                                <DocumentAuthorshipPanel
                                    documentId={doc.id}
                                    versionId={selectedVersionId}
                                />
                            )}
                            {selectedTextLayerWarning && (
                                <p className="flex items-start gap-1.5 rounded-md bg-warning-surface px-2 py-1.5 text-xs text-warning">
                                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    {selectedTextLayerWarning}
                                </p>
                            )}
                            {isSelectedCurrentPdf && (
                                <ScanReadingStatus
                                    documentId={doc.id}
                                    onRead={(state) => {
                                        setReadTextless({
                                            docId: doc.id,
                                            count: state.textless_page_count,
                                        });
                                        onScanRead?.(doc.id);
                                    }}
                                    // The same condition as the server: a file of a project or the
                                    // user's own, never a skill's or a library template.
                                    onSplit={
                                        !doc.skill_id && (doc.library_kind ?? "file") === "file"
                                            ? (status) => {
                                                  setSplitReading(status);
                                                  setSplitOpen(true);
                                              }
                                            : undefined
                                    }
                                />
                            )}
                        </div>
                    </div>

                    {!readOnly && (
                        <>
                            <div className="mb-2 mt-4 flex shrink-0 items-center justify-between gap-2 text-xs font-medium text-gray-900">
                                {t("shared.documentSidePanel.versions")}
                                {activeVersionCount >= 2 && (
                                    <TextButtonUI
                                        size="sm"
                                        onClick={() => setCompareOpen(true)}
                                    >
                                        <GitCompare
                                            aria-hidden="true"
                                            className="h-3.5 w-3.5"
                                        />
                                        {t("versionCompare.compare")}
                                    </TextButtonUI>
                                )}
                            </div>
                    <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 py-2">
                            {versionsLoading && versions.length === 0 ? (
                                <div className="space-y-1.5">
                                    {Array.from({
                                        length: versionSkeletonCount(
                                            doc.active_version_number,
                                        ),
                                    }).map((_, index) => (
                                        <VersionUploadSkeleton
                                            key={`version-skeleton-${index}`}
                                        />
                                    ))}
                                </div>
                            ) : orderedVersions.length === 0 ? (
                                <div className="py-2 text-xs text-gray-400">
                                    {t("shared.documentSidePanel.noVersionHistory")}
                                </div>
                            ) : (
                                    <div className="space-y-1.5">
                                        {uploading && <VersionUploadSkeleton />}
                                        {orderedVersions.map((version) => {
                                            const title =
                                                versionTitleFor(t, version);
                                            const filename =
                                                versionFilenameFor(t, version);
                                            const selected =
                                                selectedVersionId ===
                                                version.id;
                                            const deleted =
                                                version.deleted_at != null;
                                            const versionDeleting =
                                                deletingVersionId ===
                                                version.id;
                                            const versionReplacing =
                                                replacingVersionId ===
                                                version.id;
                                            return (
                                                <div
                                                    key={version.id}
                                                role="button"
                                                tabIndex={0}
                                                aria-current={
                                                    selected ? "true" : undefined
                                                }
                                                onClick={() => {
                                                    if (deleted) return;
                                                    onSelectVersion(
                                                        version.id,
                                                        filename,
                                                    );
                                                }}
                                                    onKeyDown={(event) => {
                                                        if (deleted) return;
                                                        if (
                                                            event.key !==
                                                                "Enter" &&
                                                            event.key !== " "
                                                        )
                                                            return;
                                                    event.preventDefault();
                                                    onSelectVersion(
                                                        version.id,
                                                        filename,
                                                    );
                                                }}
                                                aria-disabled={deleted}
                                                className={cn(
                                                    `group relative flex w-full flex-col overflow-hidden rounded-lg px-3 py-2 ${LIQUID_GLASS_FLAT_CLASS} ${LIQUID_GLASS_HOVER_CLASS} transition-colors`,
                                                    deleted
                                                        ? "cursor-not-allowed opacity-55"
                                                        : "cursor-pointer",
                                                )}
                                            >
                                                <div className="flex min-w-0 items-center gap-1.5">
                                                    <FileTypeIcon
                                                        fileType={filename}
                                                        className="h-3 w-3 shrink-0"
                                                    />
                                                    <div
                                                        className={cn(
                                                            "min-w-0 flex-1 truncate text-xs font-medium text-gray-950",
                                                        )}
                                                    >
                                                        {filename}
                                                    </div>
                                                    <span
                                                        className={cn(
                                                            "inline-flex shrink-0 items-center gap-1 text-2xs font-normal",
                                                            deleted
                                                                ? "text-gray-300"
                                                                : selected
                                                                  ? "text-interactive"
                                                                  : "text-gray-400",
                                                        )}
                                                    >
                                                        {selected &&
                                                            !deleted && (
                                                                <Eye className="h-3 w-3" />
                                                            )}
                                                        {title}
                                                    </span>
                                                </div>
                                                <div className="flex min-w-0 items-center gap-2">
                                                    <div className="min-w-0 flex-1 truncate text-2xs text-gray-400">
                                                        {version.created_at
                                                            ? formatNumericDateTime(
                                                                  format,
                                                                  version.created_at,
                                                              )
                                                            : "—"}
                                                    </div>
                                                        <div
                                                            className={cn(
                                                                "flex h-5 shrink-0 items-center gap-0.5 transition-opacity",
                                                                deleted ||
                                                                    selected
                                                                    ? "opacity-100"
                                                                    : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
                                                            )}
                                                    >
                                                        {deleted ? (
                                                            <span className="text-2xs font-medium text-gray-800">
                                                                {t("shared.documentSidePanel.deleted")}
                                                            </span>
                                                        ) : (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    onClick={(
                                                                        event,
                                                                    ) => {
                                                                        event.stopPropagation();
                                                                        requestReplaceVersion(
                                                                            version,
                                                                        );
                                                                    }}
                                                                    disabled={
                                                                        replacingVersionId !=
                                                                            null ||
                                                                        deletingVersionId !=
                                                                            null
                                                                    }
                                                                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-interactive transition-colors hover:bg-interactive-soft hover:text-interactive-hover disabled:cursor-not-allowed disabled:opacity-40"
                                                                    aria-label={t("shared.documentSidePanel.replaceTitle", { title })}
                                                                    title={t("shared.documentSidePanel.replaceVersionFile")}
                                                                >
                                                                    {versionReplacing ? (
                                                                        <Loader2 className="h-3 w-3 animate-spin" />
                                                                    ) : (
                                                                        <Upload className="h-3 w-3" />
                                                                    )}
                                                                </button>
                                                                {!isTrainingHeld(version) && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(
                                                                        event,
                                                                    ) => {
                                                                        event.stopPropagation();
                                                                        void onDownloadVersion(
                                                                            doc.id,
                                                                            version.id,
                                                                            filename,
                                                                        );
                                                                    }}
                                                                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                                                                    aria-label={t("shared.documentSidePanel.downloadTitle", { title })}
                                                                    title={t("shared.documentSidePanel.downloadVersion")}
                                                                >
                                                                    <Download className="h-3 w-3" />
                                                                </button>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    onClick={(
                                                                        event,
                                                                    ) => {
                                                                        event.stopPropagation();
                                                                        void handleDeleteVersion(
                                                                            version.id,
                                                                        );
                                                                    }}
                                                                    disabled={
                                                                        (canDelete &&
                                                                            activeVersionCount <=
                                                                                1) ||
                                                                        deletingVersionId !=
                                                                            null
                                                                    }
                                                                    className={cn(
                                                                        "inline-flex h-5 w-5 items-center justify-center rounded-full text-red-500 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40",
                                                                        !canDelete &&
                                                                            "cursor-not-allowed opacity-40 hover:bg-transparent hover:text-red-500",
                                                                    )}
                                                                    aria-label={t("shared.documentSidePanel.deleteTitle", { title })}
                                                                    title={
                                                                        canDelete
                                                                            ? t("shared.documentSidePanel.deleteVersion")
                                                                            : t("shared.documentSidePanel.onlyThePersonWhoUploadedThis")
                                                                    }
                                                                >
                                                                    {versionDeleting ? (
                                                                        <Loader2 className="h-3 w-3 animate-spin" />
                                                                    ) : (
                                                                        <Trash2 className="h-3 w-3" />
                                                                    )}
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                                {isTrainingHeld(version) && (
                                                    <TrainingHeldNoteUI className="text-2xs" />
                                                )}
                                            </div>
                                        );
                                    })}
                                    </div>
                                )}
                            </div>
                        </>
                    )}

                    {uploadError && (
                        <div className="mx-4 mb-2 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-gray-900">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                            <span>{uploadError}</span>
                        </div>
                    )}

                    <div
                        className={cn(
                            "flex shrink-0 items-center justify-between py-3",
                            "bg-interactive-soft",
                            // No versions list fills the column, so the
                            // actions are pinned to the bottom themselves.
                            readOnly && "mt-auto",
                        )}
                    >
                        {readOnly ? (
                            <>
                                {!isTrainingHeld(doc) && (
                                <PillButtonUI
                                    tone="white"
                                    size="normal"
                                    onClick={() =>
                                        void onDownloadDocument(doc.id)
                                    }
                                    className={onAdd ? undefined : "ml-auto"}
                                >
                                    <Download className="h-3.5 w-3.5 shrink-0" />
                                    {t("shared.documentSidePanel.download")}
                                </PillButtonUI>
                                )}
                                {onAdd && (
                                    <PillButtonUI
                                        tone="blue"
                                        size="normal"
                                        onClick={() => onAdd(doc)}
                                    >
                                        <Plus className="h-3.5 w-3.5 shrink-0" />
                                        {addLabel ?? t("shared.documentSidePanel.add")}
                                    </PillButtonUI>
                                )}
                            </>
                        ) : (
                            <>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                            accept={newVersionAccept}
                            className="hidden"
                            onChange={handleUpload}
                        />
                        <input
                            ref={replaceFileInputRef}
                            type="file"
                            accept={replaceVersionAccept}
                            className="hidden"
                            onChange={handleReplaceFileInputChange}
                        />
                        <PillButtonUI
                            tone="whiteDanger"
                            size="normal"
                            onClick={requestDeleteDocument}
                            disabled={deletingDocument}
                            loading={deletingDocument}
                            className={cn(
                                !canDelete &&
                                    "cursor-not-allowed opacity-45 active:scale-100",
                            )}
                            title={
                                canDelete
                                    ? t("shared.documentSidePanel.deleteDocument")
                                    : t("shared.documentSidePanel.onlyThePersonWhoUploadedThis2")
                            }
                        >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" />
                            {t("shared.documentSidePanel.delete")}
                        </PillButtonUI>
                                <PillButtonUI
                                    tone="blue"
                                    size="normal"
                                    onClick={() =>
                                        fileInputRef.current?.click()
                                    }
                                    disabled={uploading}
                                    loading={uploading}
                                >
                                    <Upload className="h-3.5 w-3.5 shrink-0" />
                                    {t("shared.documentSidePanel.uploadNewVersion")}
                                </PillButtonUI>
                            </>
                        )}
                    </div>
                    </div>
                </aside>
            </div>
            <SplitDocumentModal
                request={splitOpen ? { documentId, filename: activeDoc.filename, scanReading: splitReading } : null}
                onClose={() => setSplitOpen(false)}
                onCreated={(result) => {
                    setSplitOpen(false);
                    showToast({
                        tone: "success",
                        title: t("documents.split.created", { count: result.documents.length }),
                    });
                    onSplitCreated?.(result);
                }}
            />
            <VersionCompareModal
                open={compareOpen}
                onClose={() => setCompareOpen(false)}
                documentId={documentId}
                versions={versions}
                currentVersionId={currentVersionId ?? null}
            />
            <ConfirmPopup
                open={replaceConfirmOpen}
                title={t("shared.documentSidePanel.replaceVersion")}
                message={t("shared.documentSidePanel.thisWillWipeVersionAndReplaceIt", {
                    version: versionTitleFor(t, replaceTargetVersion),
                    file:
                        replaceFile?.name ??
                        t("shared.documentSidePanel.theSelectedFile"),
                })}
                confirmLabel={t("shared.documentSidePanel.replace")}
                confirmStatus={replacingVersionId != null ? "loading" : "idle"}
                cancelLabel={t("shared.documentSidePanel.cancel")}
                onCancel={() => {
                    if (replacingVersionId != null) return;
                    setReplaceConfirmOpen(false);
                    setReplaceTargetVersion(null);
                    setReplaceFile(null);
                }}
                onConfirm={() => void handleConfirmReplaceVersion()}
            />
            <ConfirmPopup
                open={confirmDeleteDocumentOpen}
                title={t("shared.documentSidePanel.deleteDocument2")}
                message={
                    versions.length > 1
                        ? t("shared.documentSidePanel.selectedfilenameHasLengthVersionsDeletingThis", { selectedFilename, length: versions.length })
                        : t("shared.documentSidePanel.selectedfilenameWillBePermanentlyDeletedThis", { selectedFilename })
                }
                confirmLabel={t("shared.documentSidePanel.delete")}
                confirmVariant="danger"
                confirmStatus={
                    deleteDocumentStatus === "deleting"
                        ? "loading"
                        : deleteDocumentStatus === "deleted"
                          ? "complete"
                          : "idle"
                }
                cancelLabel={t("shared.documentSidePanel.cancel")}
                onCancel={() => {
                    if (deleteDocumentStatus === "deleting") return;
                    setConfirmDeleteDocumentOpen(false);
                    setDeleteDocumentStatus("idle");
                }}
                onConfirm={() => void handleDeleteDocument()}
            />
        </div>,
        document.body,
    );
}

function DataRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-2 text-xs">
            <span className="text-gray-600">{label}</span>
            <span className="min-w-0 text-gray-800 [overflow-wrap:anywhere]">
                {value}
            </span>
        </div>
    );
}

function VersionUploadSkeleton() {
    return (
        <div className={`rounded-lg px-3 py-2 ${LIQUID_GLASS_FLAT_CLASS}`}>
            <div className="animate-pulse space-y-2">
                <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <div className="h-3 w-3 shrink-0 rounded bg-gray-200" />
                        <div className="h-3 w-3/5 rounded-full bg-gray-200" />
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                        <div className="h-3 w-3 rounded bg-gray-200" />
                        <div className="h-[11px] w-12 rounded-full bg-gray-200" />
                    </div>
                </div>
                <div className="h-2.5 w-2/5 rounded-full bg-gray-200" />
            </div>
        </div>
    );
}

function versionSkeletonCount(activeVersionNumber: number | null | undefined) {
    if (
        typeof activeVersionNumber === "number" &&
        Number.isFinite(activeVersionNumber) &&
        activeVersionNumber > 0
    ) {
        return Math.min(activeVersionNumber, 8);
    }
    return 2;
}

function clampPanelWidth(width: number, dataColumnWidth: number) {
    const minWidth = MIN_DOC_COLUMN_WIDTH + RESIZER_WIDTH + dataColumnWidth;
    const maxWidth =
        typeof window === "undefined"
            ? MAX_PANEL_WIDTH
            : Math.min(MAX_PANEL_WIDTH, window.innerWidth - 16);
    return Math.min(maxWidth, Math.max(minWidth, width));
}

function versionTitleFor(
    t: AppTranslate,
    version: DocumentVersion | null,
) {
    if (!version) return t("shared.documentSidePanel.thisVersion");
    if (
        typeof version.version_number === "number" &&
        version.version_number >= 1
    ) {
        return t("shared.documentSidePanel.versionNumber", {
            number: version.version_number,
        });
    }
    return t("shared.documentSidePanel.version");
}

function versionFilenameFor(
    t: AppTranslate,
    version: DocumentVersion,
) {
    if (version.filename?.trim()) return version.filename.trim();
    return version.source === "upload" ? t("shared.documentSidePanel.original") : "—";
}

function fileTypeForVersion(version: DocumentVersion, fallback: string | null) {
    const name = version.filename?.trim().toLowerCase() ?? "";
    if (name.endsWith(".pdf")) return "pdf";
    if (name.endsWith(".docx")) return "docx";
    // Not "docx": a legacy .doc is shown as its PDF rendition.
    if (name.endsWith(".doc")) return "doc";
    if (name.endsWith(".md") || name.endsWith(".markdown")) return "md";
    return fallback;
}

function filenameExtension(filename: string) {
    const trimmed = filename.trim();
    const dotIndex = trimmed.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === trimmed.length - 1) return null;
    return trimmed.slice(dotIndex);
}

function hasExtensionChange(previous: string, next: string) {
    const previousExtension = filenameExtension(previous);
    if (previousExtension == null) return false;
    return (
        filenameExtension(next)?.toLowerCase() !==
        previousExtension.toLowerCase()
    );
}
