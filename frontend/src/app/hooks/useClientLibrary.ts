"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClientLibrary } from "@mike/contracts";
import {
    getClientLibrary,
    markClientLibraryDocument,
    removeClientLibraryAnswer,
    unmarkClientLibraryDocument,
} from "@/app/lib/mikeApi";
import { errorCode } from "@/app/lib/userFacingError";

/** What the matter's library says of one document right now. */
export type ClientLibraryState =
    | { status: "loading" }
    /** The caller cannot use it here: not a retainer, or a person in training. */
    | { status: "hidden" }
    | { status: "failed"; error: unknown }
    | { status: "ready"; library: ClientLibrary; projectId: string };

const HIDDEN = { status: "hidden" } as const;
const LOADING = { status: "loading" } as const;

/**
 * The client library of a matter (docs/client-library.md) for the screens that
 * mark documents. `enabled` is false where the matter cannot have one (not a
 * retainer, no seat that writes): nothing is asked then. The server decides
 * what the caller may do: a refusal for a person in training hides the
 * library, it is not shown as a failure. `mark` and `unmark` reload the list
 * and throw what the request threw, for the caller to report once.
 */
export function useClientLibrary(projectId: string, enabled: boolean) {
    // What the last read said, and for which matter: a reload keeps showing it until the new list arrives.
    const [loaded, setLoaded] = useState<{ projectId: string; state: Exclude<ClientLibraryState, { status: "loading" }> } | null>(null);
    const [reloads, setReloads] = useState(0);
    const state = useMemo<ClientLibraryState>(
        () => (!enabled ? HIDDEN : loaded && loaded.projectId === projectId ? loaded.state : LOADING),
        [enabled, loaded, projectId],
    );

    useEffect(() => {
        if (!enabled) return;
        let current = true;
        getClientLibrary(projectId).then(
            (library) => {
                if (current) setLoaded({ projectId, state: library.retainer ? { status: "ready", library, projectId } : HIDDEN });
            },
            (error) => {
                if (current)
                    setLoaded({ projectId, state: errorCode(error) === "client_library_trainee" ? HIDDEN : { status: "failed", error } });
            },
        );
        return () => {
            current = false;
        };
    }, [projectId, enabled, reloads]);

    const reload = useCallback(() => setReloads((value) => value + 1), []);
    const mark = useCallback(
        async (documentId: string, versionId: string) => {
            await markClientLibraryDocument(projectId, documentId, versionId);
            reload();
        },
        [projectId, reload],
    );
    const unmark = useCallback(
        async (documentId: string) => {
            await unmarkClientLibraryDocument(projectId, documentId);
            reload();
        },
        [projectId, reload],
    );
    const removeAnswer = useCallback(
        async (answerId: string) => {
            await removeClientLibraryAnswer(projectId, answerId);
            reload();
        },
        [projectId, reload],
    );
    return useMemo(() => ({ state, reload, mark, unmark, removeAnswer }), [state, reload, mark, unmark, removeAnswer]);
}

export type ClientLibraryHandle = ReturnType<typeof useClientLibrary>;
