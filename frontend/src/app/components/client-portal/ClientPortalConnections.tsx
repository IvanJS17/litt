"use client";

import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { PillButtonUI } from "@mike/ui";
import type { ClientConnection } from "@mike/contracts";
import { ConnectedAppIcon } from "@/app/components/settings/ConnectedAppIcon";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { MikeApiError, getClientConnections, revokeClientConnection } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { clientAccessEnd, type OnClientAccessEnd } from "./clientSessionEnd";

type State =
    | { status: "loading" }
    | { status: "failed" }
    // The server does not offer connections (404): the section is not shown at all.
    | { status: "off" }
    | { status: "ready"; items: ClientConnection[]; serverUrl: string };

const SCOPE_KEYS = { "litt.client.read": "read", "litt.client.send": "send" } as const;

/**
 * «Apps conectadas» (docs/client-accounts.md, C7-6): the AI apps (Claude, ChatGPT…) the person connected to their own matter, what each may
 * do and when it was last used, and a way to remove its access: the app's next request is refused. Signing out of the portal does not end a
 * connection, and the section says so. The server decides which connections are theirs; this lists and asks to revoke.
 */
export function ClientPortalConnections({ onAccessEnd }: { onAccessEnd: OnClientAccessEnd }) {
    const t = useTranslations("clientAccess.portal.connections");
    const format = useFormatter();
    const [state, setState] = useState<State>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);
    const [confirming, setConfirming] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        getClientConnections(controller.signal).then(
            (loaded) => {
                if (!controller.signal.aborted) setState({ status: "ready", items: loaded.connections, serverUrl: loaded.server_url });
            },
            (error: unknown) => {
                if (controller.signal.aborted) return;
                const end = clientAccessEnd(error);
                if (end) return onAccessEnd(end);
                if (error instanceof MikeApiError && error.status === 404) return setState({ status: "off" });
                notifyError(error, { action: t("couldNotLoad") });
                setState({ status: "failed" });
            },
        );
        return () => controller.abort();
    }, [attempt, onAccessEnd, t]);

    const revoke = useCallback(
        async (id: string) => {
            setBusy(id);
            try {
                await revokeClientConnection(id);
                setConfirming(null);
                setState((current) => (current.status === "ready" ? { ...current, items: current.items.filter((one) => one.id !== id) } : current));
            } catch (error) {
                const end = clientAccessEnd(error);
                if (end) onAccessEnd(end);
                // Already gone (removed from another tab): the list is the server's, so read it again.
                else if (error instanceof MikeApiError && error.status === 404) {
                    setConfirming(null);
                    setAttempt((count) => count + 1);
                } else notifyError(error, { action: t("revokeAction"), onRetry: () => void revoke(id) });
            } finally {
                setBusy(null);
            }
        },
        [onAccessEnd, t],
    );

    if (state.status === "off") return null;
    const day = (value: string) => format.dateTime(new Date(value), { dateStyle: "long" });

    return (
        <section aria-labelledby="client-portal-connections-title" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
            <h2 id="client-portal-connections-title" className="font-serif text-xl font-medium text-gray-950">
                {t("title")}
            </h2>
            <p className="text-sm text-gray-600">{t("subtitle")}</p>
            <p className="text-sm text-gray-600">{t("signOutNote")}</p>
            {state.status === "loading" ? (
                <div role="status" className="flex items-center gap-2 text-sm text-gray-600">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t("loading")}
                </div>
            ) : state.status === "failed" ? (
                <div role="alert" className="space-y-2">
                    <p className="text-sm text-gray-900">{t("couldNotLoad")}</p>
                    <PillButtonUI type="button" tone="white" size="sm" onClick={() => { setState({ status: "loading" }); setAttempt((count) => count + 1); }}>
                        {t("retry")}
                    </PillButtonUI>
                </div>
            ) : (
                <>
                    {state.items.length === 0 ? (
                        <p className="text-sm text-gray-600">{t("empty")}</p>
                    ) : (
                        <ul className="divide-y divide-gray-100">
                            {state.items.map((one) => (
                                <li key={one.id} className="flex items-start gap-3 py-3" data-testid="portal-connection">
                                    <ConnectedAppIcon app={one.app} />
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                        <p className="break-words text-sm font-medium text-gray-900">{one.client_name}</p>
                                        <ul className="text-xs text-gray-600">
                                            {one.scopes
                                                .filter((scope): scope is keyof typeof SCOPE_KEYS => scope in SCOPE_KEYS)
                                                .map((scope) => (
                                                    <li key={scope}>{t(`scopes.${SCOPE_KEYS[scope]}`)}</li>
                                                ))}
                                        </ul>
                                        <p className="text-xs text-gray-500">{t("connectedOn", { date: day(one.created_at) })}</p>
                                        <p className="text-xs text-gray-500">{one.last_used_at ? t("lastUsed", { date: day(one.last_used_at) }) : t("neverUsed")}</p>
                                        <p className="text-xs text-gray-500">{t("expiresOn", { date: day(one.expires_at) })}</p>
                                        {confirming === one.id ? (
                                            <div role="group" aria-label={t("confirm", { client: one.client_name })} className="space-y-2 pt-2">
                                                <p className="text-sm text-gray-900">{t("confirm", { client: one.client_name })}</p>
                                                <div className="flex flex-wrap gap-2">
                                                    <PillButtonUI type="button" tone="black" size="sm" disabled={busy === one.id} onClick={() => void revoke(one.id)}>
                                                        {busy === one.id ? t("revoking") : t("confirmYes")}
                                                    </PillButtonUI>
                                                    <PillButtonUI type="button" tone="white" size="sm" disabled={busy === one.id} onClick={() => setConfirming(null)}>
                                                        {t("confirmNo")}
                                                    </PillButtonUI>
                                                </div>
                                            </div>
                                        ) : (
                                            <PillButtonUI type="button" tone="white" size="sm" className="mt-2" onClick={() => setConfirming(one.id)}>
                                                {t("revoke")}
                                            </PillButtonUI>
                                        )}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                    <p className="text-sm text-gray-600">{t("serverUrl")}</p>
                    <p className="select-all break-all rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-800" data-testid="portal-connections-url">
                        {state.serverUrl}
                    </p>
                    <p className="text-xs text-gray-500">{t("providerNote")}</p>
                </>
            )}
        </section>
    );
}
