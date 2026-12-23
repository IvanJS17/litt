"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, ChevronDown, ChevronUp, KeyRound, Lock, ScanText, type LucideIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { CitationPillUI, LittStatusMarkUI, MeterUI, PillButtonUI, TOUCH_TARGET_CLASS, TextButtonUI, noticeActionClassName } from "@mike/ui";
import type { AppTranslate } from "@/i18n/Translate";
import type { SummaryCitationIndex } from "@/app/lib/documentSummaryCitations";
import type { DocumentSummaryState, SummaryBlocked, SummaryCitation, SummaryContent, SummaryRecord } from "@/app/lib/mikeApi";
import { formatShortDateTime } from "@/app/lib/dateText";
import { LIQUID_GLASS_FLAT_CLASS } from "@/app/components/ui/liquid-surface";
import { cn } from "@/app/lib/utils";

/** A square bullet on each main point (not list-style: with a section title first, the marker would land on the title). */
const POINT_CLASS = "relative pl-4 before:absolute before:left-1 before:top-2.5 before:h-1 before:w-1 before:bg-gray-400 before:content-['']";

/** Points shown before «Mostrar más» when the document has no sections. */
const POINTS_FOLDED = 5;

type Props = {
    state: DocumentSummaryState | null;
    loadFailed: boolean;
    busy: boolean;
    /** The version shown is the document's current one: its summary starts by itself, an older one's does not. */
    isCurrentVersion: boolean;
    index: SummaryCitationIndex | null;
    activeCitation: number | null;
    onSelectCitation: (index: number) => void;
    onGenerate: () => void;
    onReload: () => void;
};

/**
 * The «Resumen» tab of the document panel (docs/document-summary.md): the summary of one version with its key data and
 * main points, every fact tied to a page, or the state it is in (being written, waiting for a scan, no key, no right,
 * failed). Every state keeps the same column; the person decides nothing from translated text, only from the server's
 * `status` and `blocked`.
 */
export function DocumentSummaryPanel({
    state,
    loadFailed,
    busy,
    isCurrentVersion,
    index,
    activeCitation,
    onSelectCitation,
    onGenerate,
    onReload,
}: Props) {
    const t = useTranslations();
    if (loadFailed)
        return (
            <Notice
                icon={AlertCircle}
                title={t("shared.documentSidePanel.summary.loadFailed")}
                action={
                    <PillButtonUI tone="black" size="sm" className={TOUCH_TARGET_CLASS} onClick={onReload}>
                        {t("shared.documentSidePanel.summary.error.retry")}
                    </PillButtonUI>
                }
            />
        );
    if (!state) return <Skeleton label={t("shared.documentSidePanel.summary.loading")} />;

    if (state.blocked && !state.summary) return <Blocked state={state} blocked={state.blocked} busy={busy} onGenerate={onGenerate} />;

    if (state.status === "ready" && state.summary && index)
        return <Ready record={state.summary} index={index} activeCitation={activeCitation} onSelectCitation={onSelectCitation} />;

    if (state.status === "waiting_scan")
        return (
            <Notice icon={ScanText} title={t("shared.documentSidePanel.summary.scanReading.title")} body={t("shared.documentSidePanel.summary.scanReading.body")}>
                {state.scan_progress ? (
                    <>
                        <MeterUI className="mt-3" label={t("shared.documentSidePanel.summary.scanReading.progress")} value={state.scan_progress} valueText={`${state.scan_progress}%`} />
                        <p className="mt-1.5 text-xs text-gray-600">
                            {t("shared.documentSidePanel.summary.scanReading.progressLine", { progress: state.scan_progress })}
                        </p>
                    </>
                ) : null}
            </Notice>
        );

    if (state.status === "failed")
        return (
            <Notice
                icon={AlertCircle}
                title={t("shared.documentSidePanel.summary.error.title")}
                body={errorSentence(t, state.error_kind)}
                role="alert"
                action={
                    state.can_generate ? (
                        <PillButtonUI tone="black" size="sm" className={TOUCH_TARGET_CLASS} onClick={onGenerate} disabled={busy} loading={busy}>
                            {t("shared.documentSidePanel.summary.error.retry")}
                        </PillButtonUI>
                    ) : undefined
                }
            />
        );

    if (state.status === "generating" || (state.status === "none" && isCurrentVersion))
        return <Generating state={state} />;

    // An older version nobody summarized: nothing starts by itself for it.
    return (
        <Notice
            title={t("shared.documentSidePanel.summary.notStarted.title")}
            action={
                state.can_generate ? (
                    <PillButtonUI tone="black" size="sm" className={TOUCH_TARGET_CLASS} onClick={onGenerate} disabled={busy} loading={busy}>
                        {t("shared.documentSidePanel.summary.notStarted.action")}
                    </PillButtonUI>
                ) : undefined
            }
        />
    );
}

function errorSentence(t: AppTranslate, kind: string | null): string {
    const known = [
        "summary_model_failed",
        "summary_unverified",
        "summary_no_text",
        "summary_unreadable",
        "summary_forbidden",
        "summary_training_held",
        "summary_unavailable",
    ] as const;
    const match = known.find((name) => name === kind);
    return match
        ? t(`shared.documentSidePanel.summary.error.kind.${match}`)
        : t("shared.documentSidePanel.summary.error.kind.other");
}

function Notice({
    icon: Icon,
    title,
    body,
    action,
    children,
    role,
}: {
    icon?: LucideIcon;
    title: string;
    body?: string;
    action?: ReactNode;
    children?: ReactNode;
    role?: "alert";
}) {
    return (
        <div role={role} className={cn("space-y-1.5 rounded-xl p-3", LIQUID_GLASS_FLAT_CLASS)}>
            <div className="flex items-start gap-2">
                {Icon && <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" />}
                <p className="text-sm font-medium text-gray-900">{title}</p>
            </div>
            {body && <p className="text-xs leading-5 text-gray-600">{body}</p>}
            {children}
            {action && <div className="pt-1.5">{action}</div>}
        </div>
    );
}

function Skeleton({ label }: { label: string }) {
    return (
        <div role="status" aria-label={label} className="animate-pulse space-y-3 py-1 motion-reduce:animate-none">
            <div className="h-4 w-full rounded-full bg-gray-200" />
            <div className="h-4 w-11/12 rounded-full bg-gray-200" />
            <div className="h-4 w-2/3 rounded-full bg-gray-200" />
            <div className={cn("mt-4 h-28 rounded-xl", LIQUID_GLASS_FLAT_CLASS)} />
            <div className="h-3 w-full rounded-full bg-gray-200" />
            <div className="h-3 w-5/6 rounded-full bg-gray-200" />
        </div>
    );
}

function Generating({ state }: { state: DocumentSummaryState }) {
    const t = useTranslations();
    const previous = state.previous;
    return (
        <div className="space-y-3">
            <div role="status" className="flex items-start gap-2.5">
                <LittStatusMarkUI state="working" size={22} className="mt-0.5 shrink-0" />
                <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900">{t("shared.documentSidePanel.summary.generating")}</p>
                    <p className="text-xs leading-5 text-gray-600">
                        {state.page_count
                            ? t("shared.documentSidePanel.summary.generatingPages", { count: state.page_count })
                            : t("shared.documentSidePanel.summary.generatingKeepWorking")}
                    </p>
                </div>
            </div>
            {previous ? <PreviousSummary record={previous} /> : <Skeleton label={t("shared.documentSidePanel.summary.generating")} />}
        </div>
    );
}

/** The summary of an earlier version, dimmed and named, until this version has its own: it is never shown as the current one. */
function PreviousSummary({ record }: { record: SummaryRecord }) {
    const t = useTranslations();
    const version = record.version_number ?? 0;
    const about = record.content.about.map((sentence) => sentence.text).join(" ");
    const points = record.content.points.slice(0, 3);
    return (
        <div className="space-y-3 opacity-60">
            <p className="text-xs font-medium text-gray-700">{t("shared.documentSidePanel.summary.previous.label", { version })}</p>
            <p className="text-xs leading-5 text-gray-600">{t("shared.documentSidePanel.summary.previous.note", { version })}</p>
            {about && <p className="font-serif text-base leading-6 text-gray-900">{about}</p>}
            {record.content.key_data.length > 0 && <KeyData content={record.content} index={null} activeCitation={null} onSelect={() => undefined} />}
            {points.length > 0 && (
                <>
                    <h3 className="text-xs font-medium text-gray-900">{t("shared.documentSidePanel.summary.previous.points", { version })}</h3>
                    <ul className="space-y-1.5 font-serif text-sm leading-6 text-gray-900">
                        {points.map((point, position) => (
                            <li key={position} className={POINT_CLASS}>
                                {point.title && <strong>{point.title}: </strong>}
                                {point.text}
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
}

function Blocked({
    state,
    blocked,
    busy,
    onGenerate,
}: {
    state: DocumentSummaryState;
    blocked: SummaryBlocked;
    busy: boolean;
    onGenerate: () => void;
}) {
    const t = useTranslations();
    const s = "shared.documentSidePanel.summary";
    const link = (href: string, label: string) => (
        <Link href={href} className={noticeActionClassName("primary")}>
            {label}
        </Link>
    );
    switch (blocked) {
        case "key_required":
            return (
                <Notice icon={KeyRound} title={t(`${s}.needsKey.title`)} body={t(`${s}.needsKey.body`)} action={link("/settings/byok", t(`${s}.needsKey.action`))} />
            );
        case "model_required":
            return (
                <Notice icon={KeyRound} title={t(`${s}.needsModel.title`)} body={t(`${s}.needsModel.body`)} action={link("/settings/models", t(`${s}.needsModel.action`))} />
            );
        case "scan_key_required":
            return (
                <Notice icon={ScanText} title={t(`${s}.scanKey.title`)} body={t(`${s}.scanKey.body`)} action={link("/settings/scan-reading", t(`${s}.scanKey.action`))} />
            );
        case "scan_failed":
            return <Notice icon={ScanText} title={t(`${s}.scanFailed.title`)} body={t(`${s}.scanFailed.body`)} />;
        case "scan_too_large":
            return <Notice icon={ScanText} title={t(`${s}.scanTooLarge.title`)} body={t("errors.code.ocr_too_large")} />;
        case "scan_not_started":
            return (
                <Notice
                    icon={ScanText}
                    title={t(`${s}.scanNotStarted.title`)}
                    body={t(`${s}.scanNotStarted.body`)}
                    action={
                        state.can_generate ? (
                            <PillButtonUI tone="black" size="sm" className={TOUCH_TARGET_CLASS} onClick={onGenerate} disabled={busy} loading={busy}>
                                {t(`${s}.error.retry`)}
                            </PillButtonUI>
                        ) : undefined
                    }
                />
            );
        case "firm_limit":
            return <Notice icon={AlertCircle} role="alert" title={t(`${s}.firmLimit.title`)} body={t("errors.code.firm_key_monthly_limit")} />;
        case "training_held":
            return <Notice icon={Lock} title={t(`${s}.trainingHeld.title`)} body={t(`${s}.trainingHeld.body`)} />;
        case "not_supported":
            return <Notice icon={AlertCircle} title={t(`${s}.unsupported.title`)} body={t(`${s}.unsupported.body`)} />;
        case "no_permission":
            return <Notice icon={Lock} title={t(`${s}.noPermission.title`)} body={t(`${s}.noPermission.body`)} />;
        default:
            return state.can_generate ? (
                <Notice
                    title={t(`${s}.notStarted.title`)}
                    action={
                        <PillButtonUI tone="black" size="sm" className={TOUCH_TARGET_CLASS} onClick={onGenerate} disabled={busy} loading={busy}>
                            {t(`${s}.notStarted.action`)}
                        </PillButtonUI>
                    }
                />
            ) : null;
    }
}

function Pills({
    indexes,
    list,
    active,
    onSelect,
}: {
    indexes: number[];
    list: SummaryCitation[];
    active: number | null;
    onSelect: (index: number) => void;
}) {
    const t = useTranslations();
    return (
        <>
            {indexes.map((position) => (
                <span key={position}>
                    {" "}
                    <CitationPillUI
                        active={active === position}
                        aria-label={t("shared.documentSidePanel.summary.citation", { number: position + 1 })}
                        title={`${list[position].page ? t("shared.documentSidePanel.summary.page", { page: list[position].page ?? 0 }) + ": " : ""}“${list[position].quote}”`}
                        onClick={() => onSelect(position)}
                    >
                        {position + 1}
                    </CitationPillUI>
                </span>
            ))}
        </>
    );
}

function Ready({
    record,
    index,
    activeCitation,
    onSelectCitation,
}: {
    record: SummaryRecord;
    index: SummaryCitationIndex;
    activeCitation: number | null;
    onSelectCitation: (index: number) => void;
}) {
    const t = useTranslations();
    const format = useFormatter();
    const [expanded, setExpanded] = useState(false);
    const { content } = record;
    const s = "shared.documentSidePanel.summary";

    const sections = [...new Set(content.points.map((point) => point.section).filter((name): name is string => !!name))];
    const sectioned = sections.length >= 2;
    const visible = sectioned
        ? content.points.map((point, position) => ({ point, position })).filter(({ point }) => expanded || point.section === sections[0])
        : content.points.map((point, position) => ({ point, position })).slice(0, expanded ? undefined : POINTS_FOLDED);
    const foldedCount = sectioned
        ? content.points.filter((point) => point.section === sections[0]).length
        : Math.min(POINTS_FOLDED, content.points.length);
    const canFold = content.points.length > foldedCount;
    const hidden = content.points.length - visible.length;

    return (
        <div className="space-y-5">
            {content.about.length > 0 && (
                <p className="font-serif text-base leading-6 text-gray-900">
                    {content.about.map((sentence, position) => (
                        <span key={position}>
                            {position > 0 ? " " : ""}
                            {sentence.text}
                            <Pills list={index.list} indexes={index.about[position]} active={activeCitation} onSelect={onSelectCitation} />
                        </span>
                    ))}
                </p>
            )}

            {content.key_data.length > 0 && <KeyData content={content} index={index} activeCitation={activeCitation} onSelect={onSelectCitation} />}

            {content.points.length > 0 && (
                <section aria-labelledby="summary-points" className="space-y-2">
                    <h3 id="summary-points" className="text-xs font-medium text-gray-900">
                        {t(`${s}.points`)}
                    </h3>
                    <ul className="space-y-2.5">
                        {visible.map(({ point, position }, shown) => {
                            const heading = sectioned && point.section && point.section !== visible[shown - 1]?.point.section;
                            const isActive = index.points[position].includes(activeCitation ?? -1);
                            return (
                                <li key={position} className="list-none">
                                    {heading && <p className="mb-1 mt-2 text-xs font-medium text-gray-600">{point.section}</p>}
                                    <p className={cn("rounded-md font-serif text-sm leading-6 text-gray-900", POINT_CLASS, isActive && "bg-interactive-soft")}>
                                        {point.title && <strong className="font-semibold">{point.title}: </strong>}
                                        {point.text}
                                        <Pills list={index.list} indexes={index.points[position]} active={activeCitation} onSelect={onSelectCitation} />
                                    </p>
                                </li>
                            );
                        })}
                    </ul>
                    {sectioned && !expanded && sections.length > 1 && (
                        <p className="text-xs text-gray-500">{t(`${s}.otherSections`, { names: sections.slice(1).join(" · ") })}</p>
                    )}
                    {canFold && (
                        <TextButtonUI size="sm" aria-expanded={expanded} onClick={() => setExpanded((open) => !open)}>
                            {expanded
                                ? t(`${s}.showLess`)
                                : sectioned
                                  ? t(`${s}.showMoreSections`, { count: hidden, sections: sections.length - 1 })
                                  : t(`${s}.showMore`, { count: hidden })}
                            {expanded ? <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" /> : <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />}
                        </TextButtonUI>
                    )}
                </section>
            )}

            <footer className="space-y-1 border-t border-gray-200 pt-3 text-2xs leading-4 text-gray-500">
                {content.truncated && (
                    <p>
                        {content.truncated.last_page
                            ? t(`${s}.truncatedAt`, { page: content.truncated.last_page })
                            : t(`${s}.truncated`)}
                    </p>
                )}
                {record.model && (
                    <p>
                        {t(`${s}.footer`, {
                            model: record.model,
                            source: record.key_source ?? "user",
                            version: record.version_number ?? "—",
                            date: record.generated_at ? formatShortDateTime(format, record.generated_at) : "—",
                        })}
                    </p>
                )}
                {content.extract && <p>{t(content.extract.status === "done" ? `${s}.extract.source` : `${s}.extract.failed`)}</p>}
                <p>{t(`${s}.verify`)}</p>
            </footer>
        </div>
    );
}

function KeyData({
    content,
    index,
    activeCitation,
    onSelect,
}: {
    content: SummaryContent;
    /** Null for the dimmed data of an earlier version: its pages may not match, so no row offers a page. */
    index: SummaryCitationIndex | null;
    activeCitation: number | null;
    onSelect: (index: number) => void;
}) {
    const t = useTranslations();
    const s = "shared.documentSidePanel.summary";
    return (
        <section aria-labelledby="summary-key-data" className={cn("rounded-xl p-3", LIQUID_GLASS_FLAT_CLASS)}>
            <h3 id="summary-key-data" className="mb-2 text-xs font-medium text-gray-900">
                {t(`${s}.keyData`)}
            </h3>
            <dl className="grid grid-cols-[fit-content(34%)_minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-xs">
                {content.key_data.map((datum, position) => {
                    const citation = index ? index.keyData[position] : null;
                    const isActive = citation !== null && citation === activeCitation;
                    return (
                        <div key={position} className={cn(
                                "col-span-3 grid grid-cols-subgrid items-start border-b border-gray-200/70 pb-2 last:border-b-0 last:pb-0",
                                isActive && "bg-interactive-soft",
                            )}>
                            <dt className="text-gray-500">{datum.label ?? t(`${s}.field.${datum.field}`)}</dt>
                            <dd className={cn("min-w-0 [overflow-wrap:anywhere]", datum.status === "found" ? "text-gray-900" : "text-gray-500")}>
                                {datum.status === "found" ? datum.value : datum.status === "absent" ? t(`${s}.absent`) : t(`${s}.unconfirmed`)}
                            </dd>
                            <dd>
                                {citation !== null && datum.citation && (
                                    <button
                                        type="button"
                                        aria-pressed={isActive}
                                        onClick={() => onSelect(citation)}
                                        className={cn(
                                            TOUCH_TARGET_CLASS,
                                            "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-2 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                                            isActive
                                                ? "bg-interactive-soft-strong text-interactive"
                                                : "bg-gray-200/80 text-gray-800 hover:bg-gray-200 hover:text-gray-950",
                                        )}
                                    >
                                        {datum.citation.page ? (
                                            <>
                                                {t(`${s}.page`, { page: datum.citation.page })}
                                                <span className="sr-only"> · {t(`${s}.seeInDocument`)}</span>
                                            </>
                                        ) : (
                                            t(`${s}.see`)
                                        )}
                                    </button>
                                )}
                            </dd>
                        </div>
                    );
                })}
            </dl>
        </section>
    );
}
