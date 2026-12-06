"use client";

import { useEffect, useState } from "react";
import { getReviewAudit } from "@/app/lib/mikeApi";

export type ReviewAuditEntry = {
    /** The caller audits this review, as a pasante or as a junior. */
    applies: boolean;
    stage: "pasante" | "junior" | null;
    /** How many cells a new sample would hold: the offer's number. Null when nothing can be offered. */
    sampleSize: number | null;
};

const NONE: ReviewAuditEntry = { applies: false, stage: null, sampleSize: null };

/**
 * Whether the caller audits this tabular review (a pasante or a junior,
 * docs/training.md), so its page offers the audit in the menu and, to a
 * pasante, a one-line offer. Only decides what to show: the server applies the
 * same rule to every audit route. Unknown, or if it cannot be read, the review
 * page looks exactly as it did. `refreshKey` asks again when it changes (the
 * review finished generating, so the sample counts the finished cells).
 */
export function useReviewAuditEntry(reviewId: string, enabled = true, refreshKey?: unknown): ReviewAuditEntry {
    const [result, setResult] = useState<{ reviewId: string; entry: ReviewAuditEntry } | null>(null);
    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        void (async () => {
            try {
                const state = await getReviewAudit(reviewId);
                if (cancelled) return;
                setResult({
                    reviewId,
                    entry: state.applies
                        ? { applies: true, stage: state.stage ?? null, sampleSize: state.sample_size ?? null }
                        : NONE,
                });
            } catch {
                if (!cancelled) setResult({ reviewId, entry: NONE });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [reviewId, enabled, refreshKey]);
    return enabled && result?.reviewId === reviewId ? result.entry : NONE;
}
