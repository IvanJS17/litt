"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useDocumentHead } from "@/app/lib/documentState";
import { listDocumentVersions, type DocumentVersion } from "@/app/lib/mikeApi";
import {
    Dropdown,
    DropdownContent,
    DropdownRadioGroup,
    DropdownRadioItem,
    DropdownTrigger,
    TextButtonUI,
} from "@mike/ui";
import { VersionChip } from "./VersionChip";
import { onVersionHistoryRequest, takeVersionHistoryRequest } from "@/app/lib/versionHistoryRequest";
import { useTranslations } from "next-intl";

export function DocumentVersionPicker({
    documentId,
    versionId,
    versionNumber,
    disabled,
    active = true,
    onSelect,
}: {
    documentId: string;
    versionId?: string | null;
    versionNumber?: number | null;
    disabled?: boolean;
    /** False for a tab that is mounted but hidden: it never answers a request for the history. */
    active?: boolean;
    onSelect: (version: DocumentVersion) => void;
}) {
    const t = useTranslations();
    const [open, setOpen] = useState(false);
    const [result, setResult] = useState<Awaited<
        ReturnType<typeof listDocumentVersions>
    > | null>(null);
    const [error, setError] = useState(false);
    const [retry, setRetry] = useState(0);
    // The list is read again on ANY version change of this document (a save, a «Volver», a decision,
    // another window's), so the new version is listed and «Actual» is the real one.
    const head = useDocumentHead(documentId);
    useEffect(() => {
        let cancelled = false;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- load the version count for the displayed document
        setResult(null);
        setError(false);
        void listDocumentVersions(documentId)
            .then((value) => {
                if (!cancelled) setResult(value);
            })
            .catch(() => {
                if (!cancelled) setError(true);
            });
        return () => {
            cancelled = true;
        };
    }, [documentId, versionId, head, retry]);
    // A hidden tab keeps no menu open (adjusted while rendering, not in an effect).
    if (!active && open) setOpen(false);
    // «Abrir historial de versiones» in a chat card opens this picker (now, or as soon as it mounts).
    useEffect(() => {
        if (!active) return;
        const asked = () => {
            if (disabled) return false;
            setOpen(true);
            return true;
        };
        if (takeVersionHistoryRequest(documentId)) asked();
        return onVersionHistoryRequest((id) => id === documentId && asked());
    }, [documentId, disabled, active]);
    const selectedId = versionId ?? result?.current_version_id ?? "";
    const versions = result?.versions
        .filter((version) => !version.deleted_at)
        .sort((a, b) => (b.version_number ?? 0) - (a.version_number ?? 0));
    const displayedNumber =
        versionNumber ??
        versions?.find((version) => version.id === selectedId)?.version_number;
    const label = displayedNumber ? (
        <VersionChip n={displayedNumber} />
    ) : (
        <span className="text-3xs">{t("shared.documentVersionPicker.version")}</span>
    );
    if (error)
        return (
            <TextButtonUI
                size="xs"
                className="h-auto p-0.5"
                aria-label={t("shared.documentVersionPicker.retryLoadingDocumentVersions")}
                title={t("shared.documentVersionPicker.couldNotLoadVersionsClickTo")}
                onClick={() => setRetry((value) => value + 1)}
            >
                {label}
            </TextButtonUI>
        );
    // Avoid showing a nonfunctional chevron while the count is loading or
    // when there is only one available version (deleted versions do not count).
    if (!versions || versions.length <= 1) return label;
    return (
        <Dropdown
            open={open}
            onOpenChange={(nextOpen) => {
                if (!disabled || !nextOpen) setOpen(nextOpen);
            }}
        >
            <DropdownTrigger asChild disabled={disabled}>
                <TextButtonUI
                    size="xs"
                    disabled={disabled}
                    className="h-auto gap-0.5 p-0.5"
                    aria-label={
                        displayedNumber
                            ? t("shared.documentVersionPicker.chooseDocumentVersionCurrentlyVdisplayednumber", { displayedNumber })
                            : t("shared.documentVersionPicker.chooseDocumentVersion")
                    }
                    title={
                        disabled
                            ? t("shared.documentVersionPicker.saveChangesBeforeSwitchingVersions")
                            : t("shared.documentVersionPicker.chooseDocumentVersion")
                    }
                >
                    {label}
                    <ChevronDown aria-hidden="true" className="h-3 w-3" />
                </TextButtonUI>
            </DropdownTrigger>
            <DropdownContent align="start">
                <DropdownRadioGroup
                    value={selectedId}
                    onValueChange={(id) => {
                        const version = versions.find((item) => item.id === id);
                        if (version && id !== selectedId && !disabled)
                            onSelect(version);
                    }}
                >
                    {versions.map((version) => (
                        <DropdownRadioItem
                            key={version.id}
                            value={version.id}
                            disabled={disabled}
                        >
                            {version.version_number
                                ? `V${version.version_number}`
                                : t("shared.documentVersionPicker.version")}
                            {version.filename && (
                                <span className="max-w-48 truncate">
                                    {version.filename}
                                </span>
                            )}
                            {version.id === result?.current_version_id && (
                                <span className="text-muted-foreground">
                                    {t("shared.documentVersionPicker.current")}
                                </span>
                            )}
                        </DropdownRadioItem>
                    ))}
                </DropdownRadioGroup>
            </DropdownContent>
        </Dropdown>
    );
}
