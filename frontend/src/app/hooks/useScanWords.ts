"use client";

import { useEffect, useState } from "react";
import { getScanReading, getScanWords, startScanReading, type ScanWord } from "@/app/lib/mikeApi";

const POLL_MS = 4000;

export type ScanWords = {
    /** The words of each scanned page with their boxes, by page number; null until there are some. */
    words: Map<number, ScanWord[]> | null;
    /** Set while a reading of this document runs: what the viewer says ("Leyendo escaneado…"), with the service's progress when it gives one. */
    reading: { progress: number | null } | null;
};

/**
 * What the viewer needs of a scan reading: the words with their boxes (for the
 * invisible, selectable text layer) and whether a reading is running. Opening
 * the document starts the reading when it was never made (the server decides
 * and never starts two), polls while it runs, and loads the words when it is
 * done. Everything here is a convenience: a failed lookup leaves the viewer as
 * it was, and a document that is not a scan answers "not applicable" at once.
 */
export function useScanWords(
    documentId: string | null | undefined,
    versionId: string | null | undefined,
): ScanWords {
    const [loaded, setLoaded] = useState<{ key: string; words: Map<number, ScanWord[]> | null } | null>(null);
    const [running, setRunning] = useState<{ key: string; progress: number | null } | null>(null);
    const key = `${documentId ?? ""}|${versionId ?? ""}`;

    useEffect(() => {
        if (!documentId) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const run = async () => {
            try {
                let state = await getScanReading(documentId, controller.signal);
                if (controller.signal.aborted || !state.applicable) return;
                // A version other than the current one is only shown; its reading is never started from here.
                const current = !versionId || state.version_id === versionId;
                if (current && state.auto_start) state = await startScanReading(documentId, { auto: true });
                if (controller.signal.aborted) return;
                if (current && state.status === "processing") {
                    setRunning({ key, progress: state.progress });
                    timer = setTimeout(() => void run(), POLL_MS);
                    return;
                }
                setRunning(null);
                if (state.has_words || !current) {
                    const read = await getScanWords(documentId, versionId, controller.signal);
                    if (controller.signal.aborted || !Array.isArray(read.pages)) return;
                    setLoaded({ key, words: new Map(read.pages.map((entry) => [entry.page, entry.words])) });
                }
            } catch {
                // The viewer works without it.
            }
        };
        void run();
        return () => {
            controller.abort();
            if (timer) clearTimeout(timer);
        };
    }, [documentId, versionId, key]);

    return {
        words: loaded?.key === key ? loaded.words : null,
        reading: running?.key === key ? { progress: running.progress } : null,
    };
}
