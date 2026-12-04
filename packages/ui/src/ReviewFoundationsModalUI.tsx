"use client";

import { useState, type ReactElement } from "react";
import { Loader2, ScanSearch, UserRoundCheck } from "lucide-react";
import { useTranslations } from "use-intl";
import type { ReviewFoundationsResult, ReviewedFoundation } from "@mike/contracts";
import { ModalUI } from "./ModalUI";
import { PillButtonUI } from "./PillButtonUI";
import { TextButtonUI } from "./TextButtonUI";

/** The most characters ContextLex MX reviews; the server refuses more. Shown in the refusal. */
const REVIEW_LIMIT = 250_000;

type Phase = { kind: "confirm"; error: string | null } | { kind: "running" } | { kind: "done"; result: ReviewFoundationsResult };

export type ReviewFoundationsModalUIProps = {
    open: boolean;
    onClose: () => void;
    /**
     * Sends the document for review. Called only after the person pressed the
     * confirmation that says the whole text goes to ContextLex MX; a host must
     * never call it any other way.
     */
    onReview: () => Promise<ReviewFoundationsResult>;
    /** Opens one citation's article in the host's document panel (the web app only). */
    onOpenProvision?: (item: ReviewedFoundation) => void;
    size?: "sm" | "md" | "lg" | "xl";
    sheet?: boolean;
};

/**
 * «Revisar fundamentos»: the notice that the whole document goes to ContextLex
 * MX, and after the person confirms it, one row per citation with its status,
 * the law and article, whether the article supports the clause, and a
 * «revisión humana» mark. Support for review, not legal advice. Plain text, no
 * pills. Mount it while it is open so every opening starts from the notice.
 * Shared by the web app and the Word add-in.
 */
export function ReviewFoundationsModalUI({
    open,
    onClose,
    onReview,
    onOpenProvision,
    size = "lg",
    sheet,
}: ReviewFoundationsModalUIProps): ReactElement {
    const t = useTranslations();
    const [phase, setPhase] = useState<Phase>({ kind: "confirm", error: null });
    const running = phase.kind === "running";

    async function send() {
        setPhase({ kind: "running" });
        try {
            setPhase({ kind: "done", result: await onReview() });
        } catch (reason) {
            // A sentence for what went wrong; a raw error is never shown.
            const code = (reason as { code?: unknown } | null)?.code;
            setPhase({
                kind: "confirm",
                error:
                    code === "review_text_too_large"
                        ? t("legalSources.review.tooLarge", { limit: REVIEW_LIMIT })
                        : code === "review_too_many_citations"
                          ? t("legalSources.review.tooManyCitations")
                          : code === "review_text_unavailable"
                            ? t("legalSources.review.textUnavailable")
                            : t("legalSources.review.failed"),
            });
        }
    }

    const confirming = phase.kind === "confirm";
    return (
        <ModalUI
            open={open}
            onClose={() => {
                if (!running) onClose();
            }}
            size={size}
            sheet={sheet}
            ariaLabel={t("legalSources.review.action")}
            breadcrumbs={[t("legalSources.review.action")]}
            cancelAction={
                <PillButtonUI tone="white" size="sm" onClick={onClose} disabled={running}>
                    {confirming ? t("legalSources.review.cancel") : t("legalSources.review.close")}
                </PillButtonUI>
            }
            primaryAction={
                confirming ? (
                    <PillButtonUI tone="black" size="sm" onClick={() => void send()}>
                        {t("legalSources.review.confirm")}
                    </PillButtonUI>
                ) : undefined
            }
        >
            <div className="space-y-3 text-sm text-gray-700">
                {phase.kind === "confirm" && (
                    <>
                        <p className="[overflow-wrap:anywhere]">{t("legalSources.review.confirmBody")}</p>
                        {phase.error && (
                            <p role="alert" className="text-xs text-warning [overflow-wrap:anywhere]">
                                {phase.error}
                            </p>
                        )}
                    </>
                )}
                {phase.kind === "running" && (
                    <p role="status" className="flex items-center gap-2 text-xs text-gray-500">
                        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                        {t("legalSources.review.running")}
                    </p>
                )}
                {phase.kind === "done" && (
                    <ReviewOutcome result={phase.result} onOpenProvision={onOpenProvision} />
                )}
            </div>
        </ModalUI>
    );
}

function ReviewOutcome({
    result,
    onOpenProvision,
}: {
    result: ReviewFoundationsResult;
    onOpenProvision?: (item: ReviewedFoundation) => void;
}) {
    const t = useTranslations();
    if (result.status === "unavailable") {
        // The label comes from the server's own record of the failed call.
        return (
            <p role="alert" className="text-xs text-warning">
                {result.failure === "not_connected"
                    ? t("legalSources.failure.notConnected")
                    : result.failure === "quota"
                      ? t("legalSources.failure.quota")
                      : t("legalSources.failure.unverified")}
            </p>
        );
    }
    return (
        <>
            <p className="text-xs text-gray-500">{t("legalSources.review.disclaimer")}</p>
            {result.citations.length === 0 ? (
                <p>{t("legalSources.review.noCitations")}</p>
            ) : (
                <>
                    <p role="status" className="text-xs font-medium text-gray-900">
                        {t("legalSources.review.summary", {
                            total: result.citations.length,
                            needs: result.needs_review,
                        })}
                    </p>
                    {result.partial && <p className="text-xs text-warning">{t("legalSources.review.partial")}</p>}
                    <ol className="space-y-3">
                        {result.citations.map((item) => (
                            <FoundationRow key={item.id} item={item} onOpenProvision={onOpenProvision} />
                        ))}
                    </ol>
                </>
            )}
        </>
    );
}

function FoundationRow({
    item,
    onOpenProvision,
}: {
    item: ReviewedFoundation;
    onOpenProvision?: (item: ReviewedFoundation) => void;
}) {
    const t = useTranslations();
    const where = [
        item.article ? t("legalSources.review.article", { article: item.article }) : null,
        item.law,
    ].filter(Boolean);
    return (
        <li className="space-y-0.5 text-xs" data-review-status={item.status}>
            <p className="font-medium text-gray-900 [overflow-wrap:anywhere]">{item.citation}</p>
            <p>{t(`legalSources.review.status.${item.status}`)}</p>
            {where.length > 0 && <p className="[overflow-wrap:anywhere]">{where.join(" · ")}</p>}
            <p>
                {t(`legalSources.review.verdict.${item.verdict}`)}
                {item.confidence !== null &&
                    ` · ${t("legalSources.review.confidence", { percent: Math.round(item.confidence * 100) })}`}
            </p>
            {item.version && (
                <p className="text-gray-500">
                    {[
                        item.version.effective_from
                            ? t("legalSources.inForceSince", { date: item.version.effective_from })
                            : t("legalSources.validityUnaccredited"),
                        item.version.differs_from_current ? t("legalSources.review.differsFromCurrent") : null,
                    ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3">
                {item.review && (
                    <span className="inline-flex items-center gap-1 text-warning">
                        <UserRoundCheck aria-hidden="true" className="h-3.5 w-3.5" />
                        {t("legalSources.review.humanReview")}
                    </span>
                )}
                {onOpenProvision && item.document_id && (
                    <TextButtonUI size="sm" onClick={() => onOpenProvision(item)}>
                        <ScanSearch aria-hidden="true" className="h-3.5 w-3.5" />
                        {t("legalSources.review.open")}
                    </TextButtonUI>
                )}
            </div>
        </li>
    );
}
