"use client";

import { useEffect, useState } from "react";
import { useAuthProviderHint } from "@/app/contexts/AuthProviderHintContext";
import { getAuthProviders } from "@/app/lib/authApi";

/** `inviteOnly` is null until the server answers, so the footer is not worded twice. */
type Shown = { showSso: boolean; showGoogle: boolean; inviteOnly: boolean | null };

const PENDING: Shown = { showSso: false, showGoogle: false, inviteOnly: null };
// The read failed: keep the sign-in routes, but say nothing about sign-up. A
// "Sign up" link offered on a closed beta leads to a form that cannot finish.
const UNKNOWN: Shown = { showSso: true, showGoogle: true, inviteOnly: null };

/** The server's own read, drawn before the browser has asked: routes only. */
function fromHint(hint: { sso: boolean; google: boolean | null } | null): Shown {
    if (!hint) return PENDING;
    return { showSso: hint.sso !== false, showGoogle: hint.google !== false, inviteOnly: null };
}

/**
 * Which optional sign-in routes to offer. Nothing is drawn until the server
 * answers, so a route that is off never flashes in and out on load. Once it
 * answers, a route is hidden only if the server says it is off (`false`);
 * `true`, `null` (the server can't tell) or a failed read keep the button,
 * because hiding a sign-in route that may well work is worse than one that
 * answers "not enabled". A failed read leaves `inviteOnly` null: the footer
 * that offers or refuses sign-up is not drawn until the server has said.
 * When the page was rendered with the server's hint (login/layout.tsx), the
 * routes it names are drawn from the first paint, so the card does not grow
 * once the browser has asked; the browser's answer still wins.
 */
export function useAuthProviders(): Shown {
    const hint = useAuthProviderHint();
    const [shown, setShown] = useState<Shown>(() => fromHint(hint));
    useEffect(() => {
        let cancelled = false;
        getAuthProviders().then(
            (providers) => {
                if (cancelled) return;
                setShown({
                    showSso: providers?.sso !== false,
                    showGoogle: providers?.google !== false,
                    inviteOnly: providers?.inviteOnly === true,
                });
            },
            () => {
                if (!cancelled) setShown(UNKNOWN);
            },
        );
        return () => {
            cancelled = true;
        };
    }, []);
    return shown;
}
