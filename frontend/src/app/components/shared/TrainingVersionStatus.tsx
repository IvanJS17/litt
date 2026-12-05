"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { approveTrainingVersion } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { PillButtonUI, TrainingHeldNoteUI } from "@mike/ui";

/**
 * LiTT training (docs/training.md): the mark of a pasante's draft and, for
 * whoever the server says may approve it, the button that approves the
 * version as it is now. Renders nothing for a version that may leave.
 */
export function TrainingVersionStatus({
    documentId,
    versionId,
    held,
    canApprove,
    onApproved,
    className,
}: {
    documentId: string;
    versionId: string | null;
    held: boolean;
    canApprove: boolean;
    onApproved: () => void;
    className?: string;
}) {
    const t = useTranslations();
    const [approving, setApproving] = useState(false);
    const hintId = useId();
    if (!held) return null;

    // The button is disabled while approving, so one click sends one request.
    const approve = async (id: string) => {
        setApproving(true);
        try {
            await approveTrainingVersion(documentId, id);
            onApproved();
        } catch (error) {
            notifyError(error, {
                action: t("shared.trainingVersionStatus.approveAction"),
                supportNote: `Document ${documentId}, version ${id}`,
            });
        } finally {
            setApproving(false);
        }
    };

    const approver = canApprove && versionId;
    return (
        <div className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 ${className ?? ""}`}>
            <TrainingHeldNoteUI />
            {/* One line on who decides: the pupil is told who to wait for, the
                mentor what the button covers. */}
            {approver ? (
                <>
                    <PillButtonUI
                        type="button"
                        tone="white"
                        size="xs"
                        aria-describedby={hintId}
                        loading={approving}
                        onClick={() => void approve(versionId)}
                    >
                        {t("training.review.approve")}
                    </PillButtonUI>
                    <span id={hintId} className="min-w-0 basis-full break-words text-xs text-muted-foreground">
                        {t("shared.trainingVersionStatus.approveHint")}
                    </span>
                </>
            ) : (
                <span className="min-w-0 basis-full break-words text-xs text-muted-foreground">
                    {t("shared.trainingVersionStatus.whoApproves")}
                </span>
            )}
        </div>
    );
}
