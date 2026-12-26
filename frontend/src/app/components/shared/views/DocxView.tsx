"use client";

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useFetchDocxBytes } from "@/app/hooks/useFetchDocxBytes";
import { useDocxSave } from "@/app/hooks/useDocxSave";
import { DocxRenderBoundary } from "./DocxRenderBoundary";
import { DocxSaveErrorPopup } from "./DocxSaveErrorPopup";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { announceDocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import { documentVersionChanged } from "@/app/lib/documentVersionChanged";
import { setViewerDirty, useHeadCause } from "@/app/lib/documentState";
import { getDocumentFileName, listDocumentVersions, type DocumentVersion } from "@/app/lib/mikeApi";
import type { DocxCloseGuard, DocxMode, DocxSaveState, DocxSurface } from "./DocxRenderer.types";
import type { CitationQuote } from "../types";
import { WarningPopup } from "@/app/components/popups/WarningPopup";
import { PillButtonUI } from "@mike/ui";
import { viewRoundingClass, type ViewRounding } from "./viewRounding";
import { useTranslations } from "next-intl";

const DocxRenderer = lazy(() => import("./EigenpalDocxRenderer"));
/** The document whose «load the new version» was just pressed, until its viewer has focus again. */
let focusAfterLoad: string | null = null;
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function downloadDocx(bytes: ArrayBuffer, filename?: string) {
    const name = filename || "document.docx";
    downloadBlob(new Blob([bytes], { type: DOCX_TYPE }), /\.docx$/i.test(name) ? name : `${name}.docx`);
}
const bufferIds = new WeakMap<ArrayBuffer, number>();
let nextBufferId = 0;

// Keep the mounted renderer during a refresh; replace it only when new bytes arrive.
function bufferId(bytes: ArrayBuffer) {
    let id = bufferIds.get(bytes);
    if (id === undefined) {
        id = ++nextBufferId;
        bufferIds.set(bytes, id);
    }
    return id;
}

interface Props {
    documentId: string;
    /** Initial mode for each document; the reader can change it in the viewer. */
    defaultMode?: DocxMode;
    canEdit?: boolean;
    toolbarVisible?: boolean;
    filename?: string;
    /** Explicit author for standalone previews; app viewers use the signed-in profile. */
    author?: string;
    versionId?: string | null;
    displayUrl?: string | null;
    onReady?: () => void;
    /** «Cargar la versión actual» when the file moved on under the person's edits: the viewer's tab moves to it. */
    onVersionChange?: (version: DocumentVersion) => void;
    onCloseGuardReady?: (guard: DocxCloseGuard | null) => void;
    onDownloadReady?: (download: (() => Promise<void>) | null) => void;
    onSaveStateChange?: (documentId: string, state: DocxSaveState | null) => void;
    highlightEdit?: {
        key: string;
        inserted_text?: string;
        deleted_text?: string;
        ins_w_id?: string | null;
        del_w_id?: string | null;
        /** Every revision id the change carries, where it has more than those two. */
        w_ids?: readonly string[] | null;
    } | null;
    refetchKey?: number | string;
    cacheBytes?: boolean;
    quotes?: CitationQuote[];
    quoteFocusKey?: string | number;
    warning?: string | null;
    onWarningDismiss?: () => void;
    initialScrollTop?: number | null;
    onScrollChange?: (scrollTop: number) => void;
    rounded?: ViewRounding;
}

function focusHighlights(surface: DocxSurface, props: Props): boolean {
    const edit = props.highlightEdit;
    if (edit && (edit.ins_w_id != null || edit.del_w_id != null || edit.w_ids?.length)
        && surface.activateRevision?.({ ins: edit.ins_w_id, del: edit.del_w_id, all: edit.w_ids })) return true;
    surface.clearRevisionHighlight?.();
    const text = edit?.inserted_text || edit?.deleted_text;
    if (text && surface.selectText?.(text)) return true;
    // One citation is highlighted at a time. Highlight the first matching
    // quote segment, including when its page has not been painted yet.
    for (const quote of props.quotes ?? []) {
        for (const segment of quote.quote.split(/\[\[PAGE_BREAK\]\]|\.{3}|…/)) {
            const text = segment.trim();
            if (text && surface.selectText?.(text)) return true;
        }
    }
    surface.clearTextSelection?.();
    return false;
}

/** DOCX view/edit surface shared by the assistant panel and project IDE. */
const identityOf = (props: Pick<Props, "documentId" | "versionId" | "displayUrl">) =>
    JSON.stringify([props.documentId, props.versionId, props.displayUrl]);

export function DocxView(props: Props) {
    const wanted = identityOf(props);
    const guard = useRef<DocxCloseGuard | null>(null);
    // What is on screen. A different document/version must never briefly display the
    // previous file, EXCEPT while the person has edits that are not saved: loading the
    // new version would drop them, so they are saved first, or the person is asked.
    const [shown, setShown] = useState({ key: wanted, identity: wanted, documentId: props.documentId, versionId: props.versionId, displayUrl: props.displayUrl });
    const [waiting, setWaiting] = useState<string | null>(null);
    // Versions this viewer made by saving: the tab moving to one of them is not a different file to open
    // (the editor, its undo stack and selection stay).
    const savedHere = useRef(new Set<string>());
    const target = { key: wanted, identity: wanted, documentId: props.documentId, versionId: props.versionId, displayUrl: props.displayUrl };
    useEffect(() => {
        if (wanted === shown.identity) {
            setWaiting(null);
            return;
        }
        // Only with nothing unsaved: edits made after that save would otherwise be skipped by the save-or-ask below.
        if (props.versionId && savedHere.current.has(props.versionId) && props.documentId === shown.documentId && props.displayUrl === shown.displayUrl && !guard.current?.hasUnsavedChanges()) {
            setWaiting(null);
            setShown({ ...target, key: shown.key });
            return;
        }
        const current = guard.current;
        // A different document is always opened: its tab owns the close guard of the old one.
        if (!current || !current.hasUnsavedChanges() || props.documentId !== shown.documentId) {
            setWaiting(null);
            setShown(target);
            return;
        }
        let live = true;
        void current.prepareClose().then((saved) => {
            if (!live) return;
            if (saved) setShown(target);
            else setWaiting(wanted);
        });
        return () => {
            live = false;
        };
        // `target` is derived from the same props as `wanted`.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wanted, shown.identity]);
    const onCloseGuardReady = useCallback(
        (next: DocxCloseGuard | null) => {
            guard.current = next;
            props.onCloseGuardReady?.(next);
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [props.onCloseGuardReady],
    );
    // A newer version is waiting and the person's edits could not be saved on
    // top of it: the viewer says so once (see DocxViewContent), and loading it
    // is their choice. The notice stays until they decide or the save succeeds.
    const newVersion = waiting === wanted
        ? {
            versionId: props.versionId ?? null,
            load: () => {
                guard.current?.discard();
                setWaiting(null);
                setShown(target);
            },
        }
        : null;
    const onVersionSaved = (version: DocumentVersion) => {
        savedHere.current.add(version.id);
        props.onVersionChange?.(version);
    };
    return (
        <>
            <DocxViewContent key={shown.key} {...props} onVersionSaved={onVersionSaved} newVersion={newVersion} documentId={shown.documentId} versionId={shown.versionId} displayUrl={shown.displayUrl} onCloseGuardReady={onCloseGuardReady} />
        </>
    );
}

/** Manage the mounted document editor and its unsaved-change close guard. */
function DocxViewContent(props: Props & { onVersionSaved?: (version: DocumentVersion) => void; newVersion?: { load: () => void; versionId: string | null } | null }) {
    const t = useTranslations();
    const {
        documentId, versionId, displayUrl, refetchKey, cacheBytes = true,
        warning, onWarningDismiss, onDownloadReady, onSaveStateChange, rounded = true,
    } = props;
    // Whoever may write decides: callers pass `canEdit` from the document's
    // permission; without it the document is read-only. Every explicit save
    // creates a new version (useDocxSave).
    const canEdit = props.canEdit ?? false;
    const [initialMode] = useState<DocxMode>(props.defaultMode ?? "view");
    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState<string | null>(null);
    const fetched = useFetchDocxBytes(documentId, versionId, refetchKey, displayUrl, cacheBytes);
    // Metadata refreshes after a save must not remount the editor, lose
    // its undo stack, or discard edits typed while the upload was in flight.
    const [editedBytes, setEditedBytes] = useState<ArrayBuffer | null>(null);
    const bytes = editedBytes ?? fetched.bytes;
    const { loading } = fetched;
    const error = editedBytes ? null : fetched.error;
    const renderKey = bytes ? String(bufferId(bytes)) : null;
    const [readyKey, setReadyKey] = useState<string | null>(null);
    const [failedKey, setFailedKey] = useState<string | null>(null);
    const [refusedKey, setRefusedKey] = useState<string | null>(null);
    const [dismissedKey, setDismissedKey] = useState<string | null>(null);
    // The mounted editor that has taken an edit, which its input bytes lack.
    const [changedKey, setChangedKey] = useState<string | null>(null);
    const surfaceRef = useRef<DocxSurface | null>(null);
    const docxSave = useDocxSave({
        documentId, versionId, filename: props.filename, bytes,
        enabled: canEdit && !displayUrl,
        exportDocx: () => surfaceRef.current?.exportDocx?.(),
        onVersionSaved: props.onVersionSaved,
    });
    const { markChanged, adoptSnapshot, captureSnapshotRevision } = docxSave;
    const fetchRevision = useRef(0);
    useEffect(() => {
        // Match the fetch hook's request identity. A read that spans a local
        // change/save cannot replace the editor with an earlier server snapshot.
        fetchRevision.current = captureSnapshotRevision();
    }, [documentId, versionId, refetchKey, displayUrl, cacheBytes, captureSnapshotRevision]);
    const seenFetchedBytes = useRef(fetched.bytes);
    useEffect(() => {
        if (seenFetchedBytes.current === fetched.bytes) return;
        seenFetchedBytes.current = fetched.bytes;
        if (editedBytes && fetched.bytes && adoptSnapshot(fetched.bytes, fetchRevision.current)) {
            // Reset the save baseline and replace the clean editor together.
            setEditedBytes(fetched.bytes);
        }
    }, [fetched.bytes, editedBytes, adoptSnapshot]);
    const { dirty, status, error: saveError, conflict, save, hasUnsavedChanges, prepareClose, discard } = docxSave;
    const { onCloseGuardReady } = props;
    useEffect(() => {
        onCloseGuardReady?.({ hasUnsavedChanges, prepareClose, discard });
        return () => onCloseGuardReady?.(null);
    }, [onCloseGuardReady, hasUnsavedChanges, prepareClose, discard]);
    // The chat's «Volver» is not offered while this viewer holds unsaved edits.
    useEffect(() => {
        setViewerDirty(documentId, dirty);
        return () => setViewerDirty(documentId, false);
    }, [documentId, dirty]);
    const saveReady = !!bytes && !error && !displayUrl && readyKey === renderKey && failedKey !== renderKey;
    useEffect(() => {
        onSaveStateChange?.(documentId, { ready: saveReady, dirty, status, error: saveError, editable: canEdit && !displayUrl, save });
    }, [onSaveStateChange, documentId, saveReady, dirty, status, saveError, canEdit, displayUrl, save]);
    useEffect(() => () => onSaveStateChange?.(documentId, null), [onSaveStateChange, documentId]);
    const lastScrollTop = useRef(props.initialScrollTop ?? 0);
    const propsRef = useRef(props);
    const scrollFrame = useRef(0);

    useEffect(() => { propsRef.current = props; });
    useEffect(() => () => {
        cancelAnimationFrame(scrollFrame.current);
    }, []);

    const focusSurface = useCallback((surface: DocxSurface) =>
        focusHighlights(surface, propsRef.current), []);

    const onReady = useCallback((surface: DocxSurface) => {
        const firstMount = surfaceRef.current?.content !== surface.content
            || surfaceRef.current?.scroll !== surface.scroll;
        surfaceRef.current = surface;
        setReadyKey(renderKey);
        setFailedKey(null);
        // Repeated ready notifications must not move the caret viewport
        // back to an earlier citation after an edit.
        if (!firstMount) return;
        if (!focusSurface(surface)) {
            surface.scroll.scrollTop = lastScrollTop.current;
        }
        propsRef.current.onReady?.();
    }, [renderKey, focusSurface]);
    const onError = useCallback(() => setFailedKey(renderKey), [renderKey]);
    const onRefused = useCallback(() => {
        setFailedKey(renderKey);
        setRefusedKey(renderKey);
    }, [renderKey]);
    const onChange = useCallback(() => {
        if (!canEdit || !surfaceRef.current?.content.isConnected) return;
        setEditedBytes(bytes);
        setChangedKey(renderKey);
        markChanged();
    }, [bytes, renderKey, markChanged, canEdit]);
    // A change decided in the document is told to the chat once the file
    // without it is stored: until then the server would still find it there.
    // If it cannot be stored nothing is announced, and the save says so.
    const onRevisionsResolved = useCallback((ids: string[], verb: "accept" | "reject") => {
        if (!canEdit || displayUrl) return;
        onChange();
        void save().then(() => {
            if (!hasUnsavedChanges()) announceDocRevisionsResolved({ documentId, ids, verb });
        });
    }, [canEdit, displayUrl, onChange, save, hasUnsavedChanges, documentId]);
    // The bytes on screen under the name the server gives the version on screen,
    // both taken at the click. A standalone preview is no version of a document:
    // it keeps its own name. So does any download whose name cannot be read:
    // this is how a person keeps their work when the server fails.
    const { versionOnScreen } = docxSave;
    const deliver = useCallback(async (read: () => ArrayBuffer | Promise<ArrayBuffer>) => {
        setDownloading(true);
        setDownloadError(null);
        try {
            const { displayUrl, documentId, filename } = propsRef.current;
            const [buffer, name] = await Promise.all([
                read(),
                displayUrl ? filename : getDocumentFileName(documentId, versionOnScreen()).catch(() => filename),
            ]);
            downloadDocx(buffer, name);
        } catch {
            setDownloadError(t("shared.docxView.thisDocumentCouldNotBeDownloaded"));
        } finally {
            setDownloading(false);
        }
    }, [versionOnScreen, t]);
    const download = useCallback(async (providedBytes?: ArrayBuffer) => {
        const surface = surfaceRef.current;
        if (!surface?.exportDocx || downloading) return;
        await deliver(() => providedBytes ?? surface.exportDocx!());
    }, [downloading, deliver]);
    useEffect(() => {
        if (readyKey !== renderKey || failedKey === renderKey) return;
        onDownloadReady?.(download);
        return () => onDownloadReady?.(null);
    }, [onDownloadReady, readyKey, renderKey, failedKey, download]);
    const quoteKey = JSON.stringify(props.quotes ?? []);
    useEffect(() => {
        if (surfaceRef.current && readyKey === renderKey && bytes) {
            focusSurface(surfaceRef.current);
        }
    }, [bytes, readyKey, renderKey, quoteKey, props.quoteFocusKey, props.highlightEdit?.key, focusSurface]);

    const renderError = bytes && failedKey === renderKey ? t("shared.docxView.thisDocumentCouldNotBeDisplayed") : null;
    const message = error || renderError;
    // A refused document never opened, so its bytes are all of it. One that
    // failed later, or was refused after taking an edit, may hold edits they
    // lack, so they are not offered.
    const refusedBytes = !error && renderError && refusedKey === renderKey && changedKey !== renderKey ? bytes : null;
    const pending = !message && (loading && !bytes || bytes && readyKey !== renderKey);
    // The file moved on under the person's unsaved edits: ONE notice, here in
    // the viewer (not a toast, not an error), with the two ways out. Their edits
    // stay on screen either way; loading the new version is what discards them.
    const versionNotice = !!props.newVersion || conflict;
    // Who made the newer version is said only when this session saw it: otherwise the notice
    // does not attribute it to anyone.
    // The cause speaks only for the version the notice is about (the one known to be waiting), never for
    // another. A notice that only knows the save met a conflict does not know which version that was (the
    // head this session holds can be an older one), so it names no one.
    const assistantMadeIt = useHeadCause(props.documentId, props.newVersion?.versionId ?? null) === "assistant-edit";
    // «Cargar la versión actual» is always offered. When the viewer already knows a newer version
    // is waiting it loads that; when only the save met the conflict, it reads which one is current.
    // A viewer that moved to another version is replaced (its key changes): still mounted later = it did not move.
    const stillMounted = useRef(true);
    useEffect(() => {
        stillMounted.current = true;
        return () => {
            stillMounted.current = false;
        };
    }, []);
    const [loadFailed, setLoadFailed] = useState(false);
    const [loadingCurrent, setLoadingCurrent] = useState(false);
    const loadCurrent = async () => {
        setLoadFailed(false);
        // A save that met a conflict means the version the tab was told about may no longer be the
        // current one: the button promises «la actual», so it reads which one is (574-R4).
        if (props.newVersion && !(conflict && props.onVersionChange)) {
            focusAfterLoad = props.documentId;
            props.newVersion.load();
            return;
        }
        setLoadingCurrent(true);
        try {
            const list = await listDocumentVersions(props.documentId);
            const current = list.versions.find((version) => version.id === list.current_version_id);
            if (!current || !props.onVersionChange) throw new Error("current version unavailable");
            focusAfterLoad = props.documentId;
            // The edits are dropped only for a move that really happens: the person already
            // answered (this notice), so the host is not asked again; if the tab does not move,
            // the discard is taken back and saving keeps working.
            const undo = discard();
            props.onVersionChange(current);
            // This window learned the current version: the explorer moves with the tab (no cause:
            // nobody here made it). The announcement is once per version, so there is no loop.
            documentVersionChanged({ documentId: props.documentId, versionId: current.id, versionNumber: current.version_number ?? null });
            window.setTimeout(() => {
                if (stillMounted.current) undo?.();
            }, 250);
        } catch {
            // Nothing was discarded: the edits stay, and the notice says it could not.
            setLoadFailed(true);
        } finally {
            setLoadingCurrent(false);
        }
    };
    // «Cargar la versión nueva» takes its own button away with the notice, and focus
    // with it. Focus goes to where the person is: the viewer's container (the same
    // one Esc returns to), once the new version is on screen. The viewer may remount
    // for the new version, so the intent outlives this instance (read in an effect only).
    useEffect(() => {
        if (focusAfterLoad !== props.documentId || versionNotice) return;
        const surface = surfaceRef.current;
        if (!surface || readyKey !== renderKey) return;
        focusAfterLoad = null;
        const active = document.activeElement;
        if (active && active !== document.body) return;
        const host = surface.scroll.closest<HTMLElement>("[data-docx-renderer]") ?? surface.scroll;
        host.focus({ preventScroll: true });
    }, [versionNotice, readyKey, renderKey, props.documentId]);
    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {versionNotice && (
                <div
                    role="status"
                    className="flex shrink-0 flex-wrap items-start gap-x-3 gap-y-2 border-b border-warning-border bg-warning-surface px-3 py-2 text-xs text-warning"
                >
                    <div className="min-w-0 flex-1 basis-60">
                        <p className="font-medium">{t("shared.docxView.newVersionTitle")}</p>
                        <p className="mt-0.5">{t(assistantMadeIt ? "shared.docxView.newVersionMessageAssistant" : "shared.docxView.newVersionMessage")}</p>
                        {loadFailed && <p className="mt-0.5">{t("shared.docxView.newVersionLoadFailed")}</p>}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <PillButtonUI tone="white" size="sm" onClick={() => void loadCurrent()} loading={loadingCurrent}>
                            {t("shared.docxView.newVersionLoad")}
                        </PillButtonUI>
                        <PillButtonUI tone="black" size="sm" onClick={() => void download()} loading={downloading}>
                            {t("shared.docxView.newVersionDownload")}
                        </PillButtonUI>
                    </div>
                </div>
            )}
            <WarningPopup open={!!downloadError} title={t("shared.docxView.downloadFailed")} message={downloadError} onClose={() => setDownloadError(null)} />
            <WarningPopup
                open={!!refusedBytes && dismissedKey !== renderKey}
                title={t("shared.docxView.couldNotOpenTitle")}
                message={t("shared.docxView.couldNotOpenMessage")}
                primaryAction={{
                    label: t("shared.docxView.download"),
                    onClick: () => { if (refusedBytes) void deliver(() => refusedBytes); },
                }}
                onClose={() => setDismissedKey(renderKey)}
            />
            <div
                className={`document-canvas relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${viewRoundingClass(rounded)}`}
                data-document-id={documentId}
                data-version-id={versionId ?? ""}
                onScrollCapture={(event) => {
                    const surface = surfaceRef.current;
                    if (!surface || event.target !== surface.scroll) return;
                    lastScrollTop.current = surface.scroll.scrollTop;
                    cancelAnimationFrame(scrollFrame.current);
                    scrollFrame.current = requestAnimationFrame(() => {
                        propsRef.current.onScrollChange?.(lastScrollTop.current);
                    });
                }}
            >
                {warning && (
                    <div className="absolute left-2 top-2 z-20 flex items-center gap-2 rounded-md bg-app-floating px-2 py-1 text-xs text-foreground shadow-sm">
                        <span>{warning}</span>
                        <button type="button" onClick={onWarningDismiss} aria-label={t("shared.docxView.dismissWarning")}
                            className="rounded px-1 focus-visible:outline-2 focus-visible:outline-focus">×</button>
                    </div>
                )}
                {pending && (
                    <div role="status" aria-label={t("shared.docxView.loadingDocument")} className="absolute inset-0 z-10 flex items-center justify-center bg-app-surface">
                        <Loader2 aria-hidden="true" className="h-7 w-7 animate-spin text-muted-foreground" />
                    </div>
                )}
                {/* The popup announces a refused document; this text stays after it is dismissed. */}
                {message && <div role={refusedBytes ? undefined : "alert"} className="flex h-full items-center justify-center p-5 text-sm text-destructive">{message}</div>}
                {!onSaveStateChange && <DocxSaveErrorPopup error={saveError} />}
                <div className="docx-view-container min-h-0 flex-1" hidden={!!message}>
                    {bytes && (
                        <DocxRenderBoundary key={renderKey} onError={onError}>
                            <Suspense fallback={null}>
                                <DocxRenderer bytes={bytes} mode={initialMode} toolbarVisible={canEdit ? props.toolbarVisible : false} readOnly={!canEdit || !!displayUrl} filename={props.filename} author={props.author} onChange={onChange} onRevisionsResolved={onRevisionsResolved} onSave={displayUrl ? download : docxSave.save} onReady={onReady} onError={onError} onRefused={onRefused} />
                            </Suspense>
                        </DocxRenderBoundary>
                    )}
                </div>
            </div>
        </div>
    );
}
