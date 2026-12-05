"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useDismissedHint } from "@/app/components/guides/useDismissedHint";

// LiTT training, bulk review designer (docs/training.md): the one-line offer
// a pasante sees on a tabular review once its table has finished. It says what
// is asked (a sample of cells), why (to learn to verify what the AI extracted)
// and that it is optional; one link takes them to the audit and «Ahora no»
// closes it for good on this device, per review. Nothing here blocks anything,
// and it starts nothing: the audit page is where the sample is drawn.

export function ReviewAuditOffer({ reviewId, sampleSize }: { reviewId: string; sampleSize: number }) {
    const t = useTranslations("training.criterion.audit.offer");
    const { ready, dismissed, dismiss } = useDismissedHint(`review-audit:${reviewId}`);
    if (!ready || dismissed) return null;
    return (
        <div
            role="note"
            data-review-audit-offer
            className="mx-3 mb-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-l-2 border-[var(--litt-note-rule)] py-0.5 pl-3 md:mx-6.5"
        >
            <p className="min-w-0 flex-1 text-sm text-gray-700">{t("text", { count: sampleSize })}</p>
            <div className="flex shrink-0 items-center gap-3">
                <Link
                    href={`/tabular-reviews/${encodeURIComponent(reviewId)}/audit`}
                    className="inline-flex min-h-8 items-center rounded-sm text-sm font-medium text-gray-900 underline decoration-gray-400 underline-offset-4 hover:decoration-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:min-h-11"
                >
                    {t("start")}
                </Link>
                <button
                    type="button"
                    onClick={dismiss}
                    className="inline-flex min-h-8 items-center rounded-sm text-sm text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:min-h-11"
                >
                    {t("dismiss")}
                </button>
            </div>
        </div>
    );
}
