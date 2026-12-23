"use client";

import { useState } from "react";
import { Copy, Download, Loader2, RotateCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger, TOUCH_TARGET_CLASS } from "@mike/ui";
import type { AppTranslate } from "@/i18n/Translate";
import { downloadDocumentSummaryPdf, type SummaryRecord } from "@/app/lib/mikeApi";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { notifyError } from "@/app/lib/userFacingError";
import { LIQUID_GLASS_HOVER_CLASS } from "@/app/components/ui/liquid-surface";
import { showToast } from "@/app/components/ui/toast";
import { cn } from "@/app/lib/utils";

type Translate = AppTranslate;

const pagesOf = (t: Translate, citations: { page: number | null }[]) => {
    const pages = [...new Set(citations.map((citation) => citation.page).filter((page): page is number => !!page))];
    return pages.length ? ` (${pages.map((page) => t("shared.documentSidePanel.summary.page", { page })).join(", ")})` : "";
};

/** The summary as plain text for the clipboard: what the tab shows, with the page of every fact. */
export function summaryPlainText(record: SummaryRecord, t: Translate): string {
    const s = "shared.documentSidePanel.summary";
    const { content } = record;
    const lines: string[] = [];
    if (content.about.length)
        lines.push(content.about.map((sentence) => `${sentence.text}${pagesOf(t, sentence.citations)}`).join(" "), "");
    const found = content.key_data.filter((datum) => datum.status !== "unconfirmed");
    if (found.length) {
        lines.push(t(`${s}.keyData`));
        for (const datum of found)
            lines.push(
                `- ${datum.label ?? t(`${s}.field.${datum.field}`)}: ${
                    datum.status === "found" ? `${datum.value}${pagesOf(t, datum.citation ? [datum.citation] : [])}` : t(`${s}.absent`)
                }`,
            );
        lines.push("");
    }
    if (content.points.length) {
        lines.push(t(`${s}.points`));
        for (const point of content.points)
            lines.push(`- ${point.title ? `${point.title}: ` : ""}${point.text}${pagesOf(t, point.citations)}`);
        lines.push("");
    }
    lines.push(t(`${s}.verify`));
    return lines.join("\n");
}

/** The ··· menu of the «Resumen» tab: copy it, download it as its own PDF, or generate it again (which spends the person's key again and replaces it). */
export function DocumentSummaryMenu({
    documentId,
    record,
    canGenerate,
    busy,
    onRegenerate,
}: {
    documentId: string;
    record: SummaryRecord | null;
    canGenerate: boolean;
    busy: boolean;
    onRegenerate: () => void;
}) {
    const t = useTranslations();
    const locale = useLocale();
    const [open, setOpen] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const s = "shared.documentSidePanel.summary.menu";
    if (!record && !canGenerate) return null;

    const copy = async () => {
        if (!record) return;
        try {
            await navigator.clipboard.writeText(summaryPlainText(record, t));
            showToast({ tone: "success", title: t(`${s}.copied`) });
        } catch {
            // The browser refused the clipboard: nothing was copied, and nothing claims it was.
        }
    };

    const download = async () => {
        if (!record || downloading) return;
        setDownloading(true);
        try {
            const file = await downloadDocumentSummaryPdf(documentId, record.version_id, locale);
            downloadBlob(file.blob, file.filename || "summary.pdf");
        } catch (error) {
            notifyError(error, { action: t("errors.action.downloadTheSummaryPdf") });
        } finally {
            setDownloading(false);
        }
    };

    return (
        <Dropdown open={open} onOpenChange={setOpen}>
            <DropdownTrigger asChild>
                <button
                    type="button"
                    aria-label={t(`${s}.open`)}
                    aria-busy={downloading}
                    className={cn(
                        TOUCH_TARGET_CLASS,
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full leading-none text-gray-700 transition-colors hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                        LIQUID_GLASS_HOVER_CLASS,
                    )}
                >
                    {downloading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                        <span aria-hidden className="text-xs tracking-widest">···</span>
                    )}
                </button>
            </DropdownTrigger>
            <DropdownContent align="end" className="w-64">
                {record && (
                    <DropdownItem onSelect={() => void copy()}>
                        <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                        {t(`${s}.copy`)}
                    </DropdownItem>
                )}
                {record && (
                    <DropdownItem disabled={downloading} onSelect={() => void download()}>
                        <Download aria-hidden="true" className="h-3.5 w-3.5" />
                        {downloading ? t(`${s}.downloadingPdf`) : t(`${s}.downloadPdf`)}
                    </DropdownItem>
                )}
                {canGenerate && (
                    <DropdownItem disabled={busy} onSelect={onRegenerate} className="flex-col items-start gap-0.5">
                        <span className="flex items-center gap-2">
                            <RotateCw aria-hidden="true" className="h-3.5 w-3.5" />
                            {t(`${s}.regenerate`)}
                        </span>
                        <span className="text-2xs font-normal text-gray-500">{t(`${s}.regenerateNote`)}</span>
                    </DropdownItem>
                )}
            </DropdownContent>
        </Dropdown>
    );
}
