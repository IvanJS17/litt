"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { TabPillButtonUI } from "@mike/ui";
import { useDocumentSummary } from "@/app/hooks/useDocumentSummary";
import { indexSummaryCitations } from "@/app/lib/documentSummaryCitations";
import { DocumentSummaryMenu } from "./DocumentSummaryMenu";
import { DocumentSummaryPanel } from "./DocumentSummaryPanel";

/** What a tab of the IDE's viewer shows of its document. */
export type DocumentView = "document" | "summary";

/** «Documento | Resumen», in the viewer's title row. */
export function DocumentViewSwitch({
    view,
    onChange,
}: {
    view: DocumentView;
    onChange: (view: DocumentView) => void;
}) {
    const t = useTranslations();
    return (
        <div role="group" aria-label={t("shared.documentTitleRow.viewGroup")} className="flex items-center gap-1">
            {(["document", "summary"] as const).map((option) => (
                <TabPillButtonUI key={option} surface="plain" active={view === option} onClick={() => onChange(option)}>
                    {t(`projects.workspace.view.${option}`)}
                </TabPillButtonUI>
            ))}
        </div>
    );
}

/**
 * The summary of the document on a viewer tab. Nothing is asked of the server until the person picks «Resumen»
 * (opening tabs must not spend their key); from then on the answer is kept while the tab is open. A version that
 * changes while the summary is not `shown` (the page, another tab or another panel is) waits until it is again.
 */
export function useViewerSummary({
    documentId,
    versionId,
    isCurrent,
    shown,
}: {
    documentId: string;
    versionId: string | null;
    isCurrent: boolean;
    shown: boolean;
}) {
    const [asked, setAsked] = useState<{ documentId: string; versionId: string | null; isCurrent: boolean } | null>(null);
    if (
        shown &&
        (asked?.documentId !== documentId || asked.versionId !== versionId || asked.isCurrent !== isCurrent)
    )
        setAsked({ documentId, versionId, isCurrent });
    const summary = useDocumentSummary({
        documentId: asked?.documentId ?? documentId,
        versionId: asked?.versionId ?? null,
        isCurrent: asked?.isCurrent ?? false,
        enabled: asked !== null,
    });
    const record = summary.state?.summary ?? null;
    const index = useMemo(() => (record ? indexSummaryCitations(record.content) : null), [record]);
    // A citation belongs to one summary of one version: another one starts with none chosen.
    const stamp = `${versionId}|${record?.generated_at}`;
    const [chosen, setChosen] = useState<{ stamp: string; position: number } | null>(null);
    const activeCitation = chosen?.stamp === stamp ? chosen.position : null;
    const activeQuote = activeCitation === null ? null : (index?.list[activeCitation] ?? null);
    const quotes = useMemo(
        () => (activeQuote ? [{ page: activeQuote.page ?? undefined, quote: activeQuote.quote }] : undefined),
        [activeQuote],
    );

    return {
        ...summary,
        /** «Resumen» has been picked at least once on this tab. */
        opened: asked !== null,
        isCurrentAsked: asked?.isCurrent ?? isCurrent,
        record,
        index,
        activeCitation,
        /** What the viewer marks while a citation of the summary is chosen. */
        quotes,
        selectCitation: (position: number | null) =>
            setChosen(position === null ? null : { stamp, position }),
    };
}

/** The «Resumen» view of a viewer tab: the approved summary, in a readable column in place of the page. */
export function DocumentSummaryPane({
    documentId,
    summary,
    onSelectCitation,
}: {
    documentId: string;
    summary: ReturnType<typeof useViewerSummary>;
    onSelectCitation: (position: number) => void;
}) {
    const t = useTranslations();
    const { record } = summary;
    return (
        <>
            {/* Without a summary the line would hold a lone «···». */}
            {record ? (
                <div className="mx-auto flex w-full max-w-[36rem] shrink-0 items-center justify-between gap-2 pl-5 pr-4 pt-1">
                    <p className="text-xs text-gray-500">
                        {t("shared.documentSidePanel.summary.mobileLabel", { version: record.version_number ?? "—" })}
                    </p>
                    <div className="ml-auto">
                        <DocumentSummaryMenu
                            documentId={documentId}
                            record={record}
                            canGenerate={summary.state?.can_generate === true}
                            busy={summary.busy}
                            onRegenerate={() => void summary.generate()}
                        />
                    </div>
                </div>
            ) : (
                <div className="h-3 shrink-0" />
            )}
            <div data-summary-scroll className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
                <div className="mx-auto max-w-[36rem] pb-7 pl-5 pr-4 pt-1">
                    <DocumentSummaryPanel
                        state={summary.state}
                        loadFailed={summary.loadFailed}
                        busy={summary.busy}
                        isCurrentVersion={summary.isCurrentAsked}
                        index={summary.index}
                        activeCitation={summary.activeCitation}
                        onSelectCitation={onSelectCitation}
                        onGenerate={() => void summary.generate()}
                        onReload={summary.reload}
                    />
                </div>
            </div>
        </>
    );
}
