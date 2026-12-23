"use client";

import { LegalSourceIcon } from "./LegalSourceIcon";
import { legalSourceIconKind } from "./documentCapabilities";
import { useEffect, useState, type ReactNode } from "react";
import { Download, ExternalLink, SquarePen } from "lucide-react";
import { cn } from "@/app/lib/utils";
import { downloadDocumentFile } from "@/app/lib/downloadDocument";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { PillButtonUI, TextButtonUI, textButtonUIClassName } from "@mike/ui";
import { WarningPopup } from "../popups/WarningPopup";
import { FileTypeIcon } from "./FileTypeIcon";
import { DocumentVersionPicker } from "./DocumentVersionPicker";
import type { DocumentVersion } from "@/app/lib/mikeApi";
import { VersionChip } from "./VersionChip";
import type { PanelDocument } from "./types";
import type { DocxSaveState } from "./views/DocxRenderer.types";
import { DocxSaveErrorPopup } from "./views/DocxSaveErrorPopup";
import {
    useTrainingVersionStatus,
    type TrainingRelease,
} from "@/app/hooks/useTrainingVersionStatus";
import { TrainingVersionStatus } from "./TrainingVersionStatus";
import { DocumentAuthorshipPanel } from "./DocumentAuthorshipPanel";
import { ReviewFoundationsButton } from "./ReviewFoundationsButton";
import { useFormatter, useTranslations } from "next-intl";
import type { DateFormatter } from "@/app/lib/dateText";

type ExternalSourceLink = {
    href: string;
    label: string;
    title: string;
};

export function DocumentTitleRow({
    document,
    isReloading,
    active = true,
    compactActions,
    cramped = false,
    onDownload,
    saveState,
    onVersionChange,
    toolbarVisible,
    onToggleToolbar,
    onTrainingReleaseChange,
    viewSwitch,
}: {
    document: PanelDocument;
    isReloading: boolean;
    /** The tab is the visible one: only its version picker answers «Abrir historial de versiones». */
    active?: boolean;
    compactActions: boolean;
    /** Under ~420px: the save status is a dot, the name takes what is left. */
    cramped?: boolean;
    /** Export live editor bytes when available; undefined falls back to the server version. */
    onDownload?: () => Promise<void> | undefined;
    saveState?: DocxSaveState | null;
    onVersionChange?: (version: DocumentVersion) => void;
    toolbarVisible?: boolean;
    onToggleToolbar?: () => void;
    /** Tells a host with its own download (a tab menu) whether to offer it. */
    onTrainingReleaseChange?: (release: TrainingRelease) => void;
    /** «Documento | Resumen»: first among the actions; on its own line where the name would be cut. */
    viewSwitch?: ReactNode;
}) {
    const t = useTranslations();
    const format = useFormatter();
    const isFile =
        document.type === "docx" ||
        document.type === "pdf" ||
        document.type === "spreadsheet" ||
        document.type === "markdown" ||
        document.type === "image" ||
        document.type === "audio";
    const versionNumber = document.version_number;
    // LiTT training: a pasante's unapproved draft is viewed here, never
    // downloaded; the download below reads /file, which stays open.
    const training = useTrainingVersionStatus(
        document.document_id,
        document.version_id ?? null,
        isFile,
    );
    useEffect(() => {
        onTrainingReleaseChange?.(training.release);
    }, [onTrainingReleaseChange, training.release]);

    const linkLabel = document.legal_source?.official_link
        ? t("legalSources.officialLink")
        : t("shared.documentTitleRow.openLink");

    return (
        <div className="@container shrink-0 px-3 py-2" data-cramped={cramped || undefined}>
            {/* Centred against the actions: they are taller than the title,
                so top-aligning left the title floating above them. */}
            <div className={cn("flex items-center gap-3", viewSwitch && "flex-wrap gap-y-1.5")}>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0">
                        {legalSourceIconKind(document.type) ? (
                            <LegalSourceIcon kind={legalSourceIconKind(document.type)!} />
                        ) : (
                            <FileTypeIcon
                                fileType={document.title}
                                className="h-3.5 w-3.5"
                            />
                        )}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <h2
                            className="min-w-0 max-w-full truncate text-xs font-normal text-foreground"
                            title={document.title}
                        >
                            {document.title}
                        </h2>
                        {isFile && onVersionChange ? (
                            <DocumentVersionPicker
                                key={document.document_id}
                                documentId={document.document_id}
                                versionId={document.version_id}
                                versionNumber={versionNumber}
                                onSelect={onVersionChange}
                                active={active}
                                disabled={
                                    isReloading ||
                                    !!saveState?.dirty ||
                                    saveState?.status === "saving"
                                }
                            />
                        ) : (
                            <VersionChip n={versionNumber} />
                        )}
                    </div>
                </div>
                {viewSwitch && (
                    // 536px of row content is a 560px viewer.
                    <div className="-mr-1 shrink-0 @max-[536px]:order-last @max-[536px]:mr-0 @max-[536px]:basis-full">
                        {viewSwitch}
                    </div>
                )}
                <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-2">
                    {document.type === "docx" && saveState?.ready && (
                        <DocxSaveStatus state={saveState} cramped={cramped} />
                    )}
                    {document.type === "docx" &&
                        saveState?.ready &&
                        saveState.editable &&
                        saveState.save && (
                            <PillButtonUI
                                tone="black"
                                size="sm"
                                onClick={() => void saveState.save?.()}
                                disabled={!saveState.dirty}
                                loading={saveState.status === "saving"}
                            >
                                {saveState.status === "saving"
                                    ? t("markdownDocument.saving")
                                    : t("markdownDocument.save")}
                            </PillButtonUI>
                        )}
                    {document.type === "docx" && (
                        <DocxSaveErrorPopup error={saveState?.error ?? null} />
                    )}
                    {onToggleToolbar && (
                        <TextButtonUI
                            size="icon-xs"
                            aria-label={t("shared.documentTitleRow.edit")}
                            aria-expanded={toolbarVisible}
                            aria-pressed={toolbarVisible}
                            className={toolbarVisible ? "text-foreground" : undefined}
                            title={
                                toolbarVisible
                                    ? t("shared.documentTitleRow.stopEditing")
                                    : t("shared.documentTitleRow.enableEditing")
                            }
                            onClick={onToggleToolbar}
                        >
                            <SquarePen aria-hidden="true" className="h-3.5 w-3.5" />
                        </TextButtonUI>
                    )}
                    {isFile && (
                        <ReviewFoundationsButton
                            documentId={document.document_id}
                            compact={compactActions}
                        />
                    )}
                    {isFile && training.release === "released" && (
                        <DownloadButton
                            documentId={document.document_id}
                            versionId={document.version_id ?? null}
                            filename={document.title}
                            isReloading={isReloading}
                            onDownload={onDownload}
                        />
                    )}
                    {(document.actions ?? []).map((action, index) =>
                        action.type === "download" ? (
                            <UrlDownloadButton
                                key={`${action.type}:${action.url}:${index}`}
                                href={action.url}
                            />
                        ) : (
                            <ExternalSourceLinkButton
                                key={`${action.type}:${action.url}:${index}`}
                                link={{
                                    href: action.url,
                                    // A legal source's link carries no label: it is
                                    // called official only when the source gave the
                                    // official publication.
                                    label: action.label ?? linkLabel,
                                    title: action.title ?? action.label ?? linkLabel,
                                }}
                                compact={compactActions}
                            />
                        ),
                    )}
                </div>
            </div>
            {isFile && (
                <TrainingVersionStatus
                    className="mt-1"
                    documentId={document.document_id}
                    versionId={training.versionId}
                    held={training.release === "held"}
                    canApprove={training.canApprove}
                    onApproved={training.refresh}
                />
            )}
            {isFile && training.authorship && (
                <DocumentAuthorshipPanel
                    className="mt-1"
                    documentId={document.document_id}
                    versionId={training.versionId}
                />
            )}
            {document.metadata.length > 0 && (
                <div className="mt-1 flex w-full flex-wrap items-center gap-x-3 gap-y-1 font-sans text-sm text-gray-600">
                    {document.metadata.map((item, index) => (
                        <span key={`${item.label}:${item.value}:${index}`}>
                            {item.label}: {formatMetadataValue(format, item)}
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}

/** How long "Saved" confirms a completed save before clearing. */
const SAVED_VISIBLE_MS = 1000;

/**
 * Save status: "Unsaved changes" while edits wait for the Save button,
 * "Saving…" while uploading, then "Saved" briefly, then nothing. Each save produces a new state object, so a
 * later save shows "Saved" again. The live region stays mounted while empty
 * so status changes are still announced.
 */
function DocxSaveStatus({ state, cramped }: { state: DocxSaveState; cramped: boolean }) {
    const t = useTranslations();
    const [expired, setExpired] = useState<DocxSaveState | null>(null);
    const saved = !state.error && !state.dirty && state.status === "saved";
    useEffect(() => {
        if (!saved) return;
        const timer = setTimeout(() => setExpired(state), SAVED_VISIBLE_MS);
        return () => clearTimeout(timer);
    }, [saved, state]);
    const label = state.error
        ? t("shared.documentTitleRow.notSaved")
        : state.status === "saving"
          ? t("shared.documentTitleRow.saving")
          : state.dirty
            ? t("shared.documentTitleRow.unsaved")
            : saved && expired !== state
            ? t("shared.documentTitleRow.saved")
            : null;
    if (cramped && label) {
        // The words move to the hover title and to a screen reader; the eye
        // gets a dot, so the name keeps the room.
        return (
            <span role="status" aria-live="polite" title={label} className="mr-1 inline-flex items-center">
                <span
                    data-save-dot
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${state.error ? "bg-destructive" : "bg-warning-fill"}`}
                />
                <span className="sr-only">{label}</span>
            </span>
        );
    }
    return (
        <span
            role="status"
            aria-live="polite"
            className={label ? "mr-2 text-xs text-muted-foreground" : "sr-only"}
        >
            {label}
        </span>
    );
}

// ---------------------------------------------------------------------------
// Source actions
// ---------------------------------------------------------------------------

function formatMetadataValue(
    format: DateFormatter,
    item: PanelDocument["metadata"][number],
): string {
    if (item.format !== "date") return item.value;
    const value = item.value;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(`${value}T00:00:00Z`)
        : new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    // A calendar date with no time: the same day for everyone.
    return format.dateTime(date, {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
    });
}

function UrlDownloadButton({
    href,
}: {
    href: string;
}) {
    const t = useTranslations();
    return (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            download
            aria-label={t("shared.documentTitleRow.download")}
            title={t("shared.documentTitleRow.download")}
            className={textButtonUIClassName({
                size: "icon-xs",
            })}
        >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
        </a>
    );
}

function ExternalSourceLinkButton({
    link,
    compact,
}: {
    link: ExternalSourceLink;
    compact: boolean;
}) {
    return (
        <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={link.title}
            title={link.title}
            className={textButtonUIClassName({
                size: compact ? "icon-xs" : "sm",
            })}
        >
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            <span className={compact ? "sr-only" : undefined}>
                {link.label}
            </span>
        </a>
    );
}

function DownloadButton({
    documentId,
    versionId,
    filename,
    isReloading,
    onDownload,
}: {
    documentId: string;
    versionId: string | null;
    filename: string;
    isReloading?: boolean;
    onDownload?: () => Promise<void> | undefined;
}) {
    const t = useTranslations();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleClick = async () => {
        if (busy || isReloading) return;
        setBusy(true);
        setError(null);
        try {
            const localDownload = onDownload?.();
            if (localDownload) {
                await localDownload;
                return;
            }
            await downloadDocumentFile(documentId, versionId, filename);
        } catch (cause) {
            setError(
                userFacingApiError(
                    cause,
                    t("shared.documentTitleRow.thisFileCouldNotBeDownloaded"),
                ),
            );
        } finally {
            setBusy(false);
        }
    };

    const spinning = busy || isReloading;
    return (
        <>
            <WarningPopup
                open={!!error}
                title={t("shared.documentTitleRow.downloadFailed")}
                message={error}
                onClose={() => setError(null)}
            />
            <TextButtonUI
                size="icon-xs"
                aria-label={t("shared.documentTitleRow.download")}
                title={t("shared.documentTitleRow.download")}
                onClick={handleClick}
                loading={!!spinning}
            >
                <Download aria-hidden="true" className="h-3.5 w-3.5" />
            </TextButtonUI>
        </>
    );
}
