"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClientAuthorizedPeople, ClientAuthorizedPersonInput } from "@mike/contracts";
import {
    addClientAuthorizedPerson,
    getClientAuthorizedPeople,
    inviteClientAuthorizedPerson,
    reconfirmClientAuthorizedPerson,
    removeClientAuthorizedPerson,
} from "@/app/lib/mikeApi";
import { errorCode } from "@/app/lib/userFacingError";

export type ClientAuthorizedPeopleState =
    | { status: "loading" }
    /** The caller cannot use it here: not a retainer, or a person in training. */
    | { status: "hidden" }
    | { status: "failed"; error: unknown }
    | { status: "ready"; list: ClientAuthorizedPeople; projectId: string };

const HIDDEN = { status: "hidden" } as const;
const LOADING = { status: "loading" } as const;

/**
 * The client's people a lawyer of the matter authorized to ask the assistant (docs/client-library.md). The
 * server decides what the caller may do: a refusal for a person in training hides the section, it is not
 * shown as a failure. `add`, `remove`, `reconfirm` and `invite` reload the list and throw what the request
 * threw, for the caller to report once.
 */
export function useClientAuthorizedPeople(projectId: string, enabled: boolean) {
    const [loaded, setLoaded] = useState<{ projectId: string; state: Exclude<ClientAuthorizedPeopleState, { status: "loading" }> } | null>(null);
    const [reloads, setReloads] = useState(0);
    const state = useMemo<ClientAuthorizedPeopleState>(
        () => (!enabled ? HIDDEN : loaded && loaded.projectId === projectId ? loaded.state : LOADING),
        [enabled, loaded, projectId],
    );

    useEffect(() => {
        if (!enabled) return;
        let current = true;
        getClientAuthorizedPeople(projectId).then(
            (list) => {
                if (current) setLoaded({ projectId, state: list.retainer ? { status: "ready", list, projectId } : HIDDEN });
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
    const add = useCallback(
        async (input: ClientAuthorizedPersonInput) => {
            await addClientAuthorizedPerson(projectId, input);
            reload();
        },
        [projectId, reload],
    );
    const remove = useCallback(
        async (personId: string) => {
            await removeClientAuthorizedPerson(projectId, personId);
            reload();
        },
        [projectId, reload],
    );
    const reconfirm = useCallback(
        async (personId: string) => {
            await reconfirmClientAuthorizedPerson(projectId, personId);
            reload();
        },
        [projectId, reload],
    );
    const invite = useCallback(
        async (personId: string) => {
            const sent = await inviteClientAuthorizedPerson(projectId, personId);
            reload();
            return sent;
        },
        [projectId, reload],
    );
    return useMemo(() => ({ state, reload, add, remove, reconfirm, invite }), [state, reload, add, remove, reconfirm, invite]);
}
