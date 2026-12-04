"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertCircle, Expand } from "lucide-react";
import type { ColumnConfig, TabularCell as TCell } from "../shared/types";
import { preprocessCitations, type ParsedCitation } from "./citation-utils";
import { getPillClass } from "./pillUtils";
import { SkeletonLine } from "../shared/TablePrimitive";
import { TRExpandedCellSurface } from "./TRExpandedCellSurface";
import { CitationPillUI, withSafeMarkdownImages } from "@mike/ui";
import { CitationReviewHint, needsCitationReview } from "@/app/components/assistant/message/CitationReviewHint";
import { useTranslations } from "next-intl";

interface Props {
    cell: TCell;
    column?: ColumnConfig;
    closeSignal?: number;
    /** Citation numbers the automatic check put in the low band («Revisar esta cita»). */
    reviewRefs?: readonly number[];
    onExpand: () => void;
    onCitationClick?: (
        page: number | undefined,
        quote: string,
        citationRef: number,
        sheet?: string,
        cell?: string,
        documentId?: string,
    ) => void;
}

const FLAG_STYLES = {
    green: "bg-green-500",
    grey: "bg-gray-400",
    yellow: "bg-orange-400",
    red: "bg-red-500",
} as const;

function TabularCellSkeleton() {
    return (
        <div className="flex h-full items-center px-2">
            <SkeletonLine className="h-3.5 w-full" />
        </div>
    );
}

// Replace citations and pills with inline-code tokens so ReactMarkdown passes
// them through its `code` component, where we render the final UI.
function preprocessCellMarkdown(text: string): {
    processed: string;
    citations: ParsedCitation[];
    pills: string[];
} {
    const { processed: withCits, citations } = preprocessCitations(text);
    const pills: string[] = [];
    let out = withCits.replace(/\[\[([^\]]+)\]\]/g, (_, content) => {
        const idx = pills.length;
        pills.push(content);
        return `\`§p${idx}§\`\u200B`;
    });
    out = out.replace(/§(\d+)§/g, (_, idx) => `\`§c${idx}§\`\u200B`);
    return { processed: out, citations, pills };
}

function CellMarkdown({
    text,
    citations,
    pills,
    column,
    onCitationClick,
    onExpand,
    inline,
    reviewRefs,
}: {
    reviewRefs?: readonly number[];
    text: string;
    citations: ParsedCitation[];
    pills: string[];
    column?: ColumnConfig;
    onCitationClick?: (
        page: number | undefined,
        quote: string,
        citationRef: number,
        sheet?: string,
        cell?: string,
        documentId?: string,
    ) => void;
    onExpand: () => void;
    inline?: boolean;
}) {
    return (
        <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={withSafeMarkdownImages<Components>({
                p: ({ node, ...props }) =>
                    inline ? (
                        <span {...props} />
                    ) : (
                        <p className="mb-1 last:mb-0 leading-relaxed" {...props} />
                    ),
                ul: ({ node, ...props }) => (
                    <ul className="list-disc pl-4 space-y-0.5" {...props} />
                ),
                ol: ({ node, ...props }) => (
                    <ol className="list-decimal pl-4 space-y-0.5" {...props} />
                ),
                li: ({ node, ...props }) => <li {...props} />,
                strong: ({ node, ...props }) => (
                    <strong className="font-semibold" {...props} />
                ),
                em: ({ node, ...props }) => <em className="italic" {...props} />,
                a: ({ node, href, children, ...props }) => (
                    <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-interactive hover:text-interactive-hover underline"
                        {...props}
                    >
                        {children}
                    </a>
                ),
                code: ({ node, children, ...props }) => {
                    const t = String(children);
                    const citMatch = t.match(/^§c(\d+)§$/);
                    if (citMatch) {
                        const idx = parseInt(citMatch[1]);
                        const citation = citations[idx];
                        if (citation) {
                            return (
                                <>
                                <CitationPillUI
                                    title={`${formatCitationLocation(citation)}: "${citation.quote}"`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (onCitationClick) {
                                            onCitationClick(
                                                citation.page,
                                                citation.quote,
                                                idx + 1,
                                                citation.sheet,
                                                citation.cell,
                                                citation.documentId,
                                            );
                                        } else {
                                            onExpand();
                                        }
                                    }}
                                    className="mx-0.5 align-super"
                                >
                                    {idx + 1}
                                </CitationPillUI>
                                {needsCitationReview(reviewRefs, idx + 1) && (
                                    <CitationReviewHint citationRef={idx + 1} />
                                )}
                                </>
                            );
                        }
                    }
                    const pillMatch = t.match(/^§p(\d+)§$/);
                    if (pillMatch) {
                        const content = pills[parseInt(pillMatch[1])];
                        if (content !== undefined) {
                            return (
                                <span
                                    className={`inline-block rounded-full px-1.5 py-0.5 text-3xs font-medium leading-none ${getPillClass(content, column)}`}
                                >
                                    {content}
                                </span>
                            );
                        }
                    }
                    return (
                        <code
                            className="bg-gray-100 px-1 py-0.5 rounded text-2xs font-mono"
                            {...props}
                        >
                            {children}
                        </code>
                    );
                },
            })}
        >
            {text}
        </ReactMarkdown>
    );
}

function formatCitationLocation(citation: ParsedCitation): string {
    if (citation.sheet && citation.cell) {
        return `${citation.sheet}!${citation.cell}`;
    }
    return `Page ${citation.page ?? 1}`;
}

export function TabularCell({
    cell,
    column,
    closeSignal,
    reviewRefs,
    onExpand,
    onCitationClick,
}: Props) {
    const t = useTranslations();
    const [inlineExpanded, setInlineExpanded] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (closeSignal === undefined) return;
        const timeout = window.setTimeout(() => setInlineExpanded(false), 0);
        return () => window.clearTimeout(timeout);
    }, [closeSignal]);

    useEffect(() => {
        if (!inlineExpanded) return;
        function handleClickOutside(e: MouseEvent) {
            if (
                containerRef.current &&
                !containerRef.current.contains(e.target as Node)
            ) {
                setInlineExpanded(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () =>
            document.removeEventListener("mousedown", handleClickOutside);
    }, [inlineExpanded]);

    if (cell.status === "generating") {
        return <TabularCellSkeleton />;
    }

    if (cell.status === "error") {
        return (
            <div className="h-full flex items-center justify-center text-gray-300">
                <AlertCircle className="h-4 w-4 text-red-300" />
            </div>
        );
    }

    if (!cell.content?.summary) {
        return <div className="h-full" />;
    }

    const { processed, citations, pills } = preprocessCellMarkdown(
        cell.content.summary,
    );

    const firstLine = processed.split("\n").find((l) => l.trim()) ?? processed;
    const collapsedDisplay = firstLine.replace(/^[-*•]\s+/, "");

    // The first listed citation that this cell really has (refs are 1-based).
    const collapsedReviewRef = reviewRefs?.find(
        (ref) => ref >= 1 && ref <= citations.length,
    );

    function handleCitationClickInOverlay(
        page: number | undefined,
        quote: string,
        citationRef: number,
        sheet?: string,
        citationCell?: string,
        documentId?: string,
    ) {
        setInlineExpanded(false);
        onCitationClick?.(
            page,
            quote,
            citationRef,
            sheet,
            citationCell,
            documentId,
        );
    }

    function handleSeeDetails() {
        setInlineExpanded(false);
        onExpand();
    }

    return (
        <div ref={containerRef} className="relative h-full">
            {/* Normal cell row — always visible, preserves table layout */}
            <div
                className="group relative h-full px-2 flex items-center text-xs text-gray-800 leading-relaxed cursor-pointer hover:bg-interactive-soft transition-colors"
                onClick={() => setInlineExpanded((v) => !v)}
            >
                {cell.content.flag && (
                    <span
                        className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${FLAG_STYLES[cell.content.flag]}`}
                        title={cell.content.flag}
                    />
                )}
                <div className="line-clamp-1 min-w-0 flex-1">
                    <CellMarkdown
                        text={collapsedDisplay}
                        citations={citations}
                        pills={pills}
                        column={column}
                        onCitationClick={onCitationClick}
                        onExpand={onExpand}
                        inline
                    />
                </div>
                {/* Outside the clamped block, so a long first line can never
                    cut it off: one hint for the cell, the expanded view says
                    which citation. */}
                {collapsedReviewRef !== undefined && (
                    <CitationReviewHint
                        citationRef={collapsedReviewRef}
                        className={`ml-1 shrink-0 ${cell.content.flag ? "mr-3" : "mr-0"}`}
                    />
                )}
            </div>

            {/* Inline expanded overlay — absolutely positioned so it overlays without disrupting table layout */}
            {inlineExpanded && (
                <TRExpandedCellSurface>
                    <div className="relative p-2 pr-4 text-xs text-gray-800 leading-relaxed">
                        {cell.content.flag && (
                            <span
                                className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${FLAG_STYLES[cell.content.flag]}`}
                                title={cell.content.flag}
                            />
                        )}
                        <CellMarkdown
                            text={processed}
                            citations={citations}
                            pills={pills}
                            column={column}
                            onCitationClick={handleCitationClickInOverlay}
                            onExpand={handleSeeDetails}
                            reviewRefs={reviewRefs}
                        />
                    </div>
                    <div className="px-2 py-1.5 flex items-center justify-end">
                        <button
                            onClick={handleSeeDetails}
                            className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-700 transition-colors"
                        >
                            <Expand className="h-3 w-3" />
                            {t("tabular.seeDetails")}
                        </button>
                    </div>
                </TRExpandedCellSurface>
            )}
        </div>
    );
}
