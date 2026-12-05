"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { TrainingFindingsView } from "@mike/client";
import { TrainingFindingsUI, trainingFindingsLabels, type TrainingTranslate } from "@mike/ui";
import { useWebTrainingFindings } from "@/app/hooks/useWebTrainingFindings";

/**
 * Under a review task's answer: the card of findings LiTT closed with, in the
 * web app. The host has split the block from the answer; the card never shows
 * it. `persisted` is false for a message the server does not keep (the card
 * then lets the person decide and says nothing is saved).
 */
export function FindingsSlot({
    view,
    messageId,
    persisted,
    isStreaming,
    className,
}: {
    view: TrainingFindingsView;
    messageId: string | undefined;
    persisted: boolean;
    isStreaming: boolean;
    className?: string;
}) {
    const t = useTranslations();
    const labels = useMemo(() => trainingFindingsLabels(t as unknown as TrainingTranslate), [t]);
    const { decisions, onDecide } = useWebTrainingFindings({
        messageId,
        persisted,
        enabled: view.state === "ready",
        isStreaming,
    });
    if (view.state === "none") return null;
    return (
        <TrainingFindingsUI
            state={view.state}
            findings={view.findings}
            decisions={decisions}
            persisted={persisted}
            labels={labels}
            onDecide={onDecide}
            className={className}
        />
    );
}
