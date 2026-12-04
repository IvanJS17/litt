"use client";

import { useCallback, useEffect, useState } from "react";
import {
    getLegalSourceSettings,
    setLegalSourcesEnabled,
    type LegalSourceSettings,
} from "@/app/lib/mikeApi";

/**
 * The legal sources a workspace may use and its switch. `settings` is null
 * until the first answer, and stays null when the server cannot say: nothing
 * is offered on a guess.
 */
export function useLegalSources(workspace: string | undefined) {
    const [settings, setSettings] = useState<LegalSourceSettings | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void getLegalSourceSettings(workspace)
            .then((loaded) => {
                if (!cancelled) setSettings(loaded);
            })
            .catch(() => {
                if (!cancelled) setSettings(null);
            });
        return () => {
            cancelled = true;
        };
    }, [workspace]);

    const setEnabled = useCallback(
        async (enabled: boolean) => {
            setSaving(true);
            try {
                await setLegalSourcesEnabled(workspace, enabled);
                setSettings((current) => (current ? { ...current, enabled } : current));
            } finally {
                setSaving(false);
            }
        },
        [workspace],
    );

    return { settings, saving, setEnabled };
}
