"use client";

import { useEffect, useState } from "react";
import { getOrgModelDefaults, type OrgModelDefaults } from "@/app/lib/mikeApi";

/**
 * What a firm sets for its workspace: the models for titles, tabular reviews,
 * memory and subagents, and its web search. `null` until the first answer and
 * when the server cannot say (or when there is no firm): nothing is claimed
 * about the firm on a guess.
 */
export function useFirmModelDefaults(orgId: string | null) {
    const [loaded, setLoaded] = useState<{ orgId: string; settings: OrgModelDefaults } | null>(null);

    useEffect(() => {
        if (!orgId) return;
        const controller = new AbortController();
        getOrgModelDefaults(orgId, controller.signal)
            .then((settings) => {
                if (!controller.signal.aborted) setLoaded({ orgId, settings });
            })
            .catch(() => {
                if (!controller.signal.aborted) setLoaded(null);
            });
        return () => controller.abort();
    }, [orgId]);

    const settings = orgId && loaded?.orgId === orgId ? loaded.settings : null;
    return {
        settings,
        setSettings: (next: OrgModelDefaults) => {
            if (orgId) setLoaded({ orgId, settings: next });
        },
    };
}
