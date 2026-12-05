"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import type { TrainingFindingDecision } from "@mike/ui";
import { useTrainingFindings } from "@mike/ui";
import { decideVerificationFinding, getVerificationFindings } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * LiTT training, «Tu postura»: the pupil's decisions on the findings under a
 * review task's answer. The web chats are all kept on the server, so the
 * decisions are read and saved there; a message that is not saved yet (it has
 * no id) or a host that keeps nothing passes `persisted: false`.
 */
export function useWebTrainingFindings({
    messageId,
    persisted,
    enabled,
    isStreaming,
}: {
    messageId: string | undefined;
    persisted: boolean;
    enabled: boolean;
    isStreaming: boolean;
}) {
    const t = useTranslations("training.criterion.review");
    const findings = useTrainingFindings({
        messageId,
        enabled,
        persisted,
        isStreaming,
        load: getVerificationFindings,
        save: decideVerificationFinding,
    });
    const { decide } = findings;
    const onDecide = useCallback(
        async (ordinal: number, change: TrainingFindingDecision) => {
            try {
                await decide(ordinal, change);
            } catch (error) {
                notifyError(error, { action: t("actionsSave"), operation: "training.read" });
            }
        },
        [decide, t],
    );
    return { decisions: findings.decisions, onDecide };
}
