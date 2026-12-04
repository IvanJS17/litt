"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getOrgModelDefaults, type OrgModelDefaults } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * What a firm sets for its workspace: the models for titles, tabular reviews
 * and memory, and its web search. `settings` is `null` until the first answer
 * and when the server cannot say (or when there is no firm): nothing is
 * claimed about the firm on a guess. A failed read says so with «Reintentar»
 * and sets `failed`.
 */
export function useFirmModelDefaults(orgId: string | null) {
    const t = useTranslations();
    const [loaded, setLoaded] = useState<{ orgId: string; settings: OrgModelDefaults } | null>(null);
    const [failedOrgId, setFailedOrgId] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        if (!orgId) return;
        const controller = new AbortController();
        getOrgModelDefaults(orgId, controller.signal)
            .then((settings) => {
                if (controller.signal.aborted) return;
                setLoaded({ orgId, settings });
                setFailedOrgId(null);
            })
            .catch((error) => {
                if (controller.signal.aborted) return;
                setLoaded(null);
                setFailedOrgId(orgId);
                notifyError(error, {
                    action: t("firmModels.loadAction"),
                    dedupeKey: "firm-model-defaults",
                    onRetry: () => setReloadKey((key) => key + 1),
                });
            });
        return () => controller.abort();
    }, [orgId, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const settings = orgId && loaded?.orgId === orgId ? loaded.settings : null;
    return {
        settings,
        failed: !!orgId && failedOrgId === orgId,
        setSettings: (next: OrgModelDefaults) => {
            if (orgId) setLoaded({ orgId, settings: next });
        },
    };
}
