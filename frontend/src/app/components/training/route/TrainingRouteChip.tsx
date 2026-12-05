"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { HeaderButtonUI } from "@mike/ui";
import type { TrainingMyProgress } from "@mike/contracts";
import { useWorkspaceOrgId } from "@/app/contexts/WorkspaceContext";
import { useTrainingStage } from "@/app/hooks/useTrainingStage";
import { getMySupervision, listMyGymAttempts } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { TrainingRouteSheet, type RouteState } from "./TrainingRouteSheet";

/**
 * The chat header's «Pasante · Nivel N»: a pasante opens «Tu ruta» with one
 * click. It is nothing for anybody else, and nothing outside an organization.
 * The route is read when the sheet opens (and again each time), never before:
 * it is the pupil's own data, one request, and not a poll.
 */
export function TrainingRouteChip({ projectId, chatId }: { projectId?: string | null; chatId?: string | null }) {
    const t = useTranslations("training.route");
    const orgId = useWorkspaceOrgId();
    const training = useTrainingStage({ orgId, projectId, chatId, enabled: !!orgId });
    const [open, setOpen] = useState(false);
    const [progress, setProgress] = useState<TrainingMyProgress | null>(null);
    const [state, setState] = useState<RouteState>("loading");
    const [gymHref, setGymHref] = useState<string | null>(null);

    const read = useCallback(async () => {
        if (!orgId) return;
        setState("loading");
        try {
            const supervision = await getMySupervision(orgId);
            setProgress(supervision.progress ?? null);
            setState("ready");
            // Assigned gym practice is an extra link: if reading it fails the
            // route still stands, and the practice stays in Ajustes → Mi formación.
            const attempts = await listMyGymAttempts(orgId).catch(() => []);
            setGymHref(
                attempts.some((attempt) => attempt.status !== "submitted")
                    ? `/settings/training#my-gym-${orgId}`
                    : null,
            );
        } catch (error) {
            setState("failed");
            notifyError(error, { action: t("actions.load"), operation: "training.read" });
        }
    }, [orgId, t]);

    if (!orgId || training.stage !== "pasante") return null;
    const label = training.level ? t("chip", { n: training.level }) : t("chipNoLevel");
    return (
        <>
            <HeaderButtonUI
                aria-haspopup="dialog"
                onClick={() => {
                    setOpen(true);
                    void read();
                }}
            >
                {label}
            </HeaderButtonUI>
            <TrainingRouteSheet
                open={open}
                onClose={() => setOpen(false)}
                level={training.level ?? null}
                progress={progress}
                state={state}
                onRetry={() => void read()}
                gymHref={gymHref}
            />
        </>
    );
}
