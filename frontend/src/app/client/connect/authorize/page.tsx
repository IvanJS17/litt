"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ClientConnectConsent } from "@mike/contracts";
import { PillButtonUI, authGlassCardUIClassName } from "@mike/ui";
import { AuthPageShell } from "@/app/components/auth/AuthPageShell";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { clientAccessEnd } from "@/app/components/client-portal/clientSessionEnd";
import { MikeApiError, decideClientConnect, getClientConnectRequest } from "@/app/lib/mikeApi";
import { reportFault, type UserFacingError } from "@/app/lib/userFacingError";

const SCOPES = ["litt.client.read", "litt.client.send"] as const;
type Scope = (typeof SCOPES)[number];
const scopeKey = (scope: Scope) => (scope === "litt.client.read" ? "read" : "send");

/**
 * Where the client's own AI app (Claude, ChatGPT…) asks to use their portal (docs/client-accounts.md, C7-6). The request id in the
 * address was minted by the backend's /oauth/authorize; the CLIENT's own session (the portal's: password and second factor were checked when
 * it started) decides here what the app may do. Without a session the person signs in first and comes back. The server is who decides
 * everything; this page shows the app, where it sends the person back to and the permissions it asks for, with the fixed notice that
 * the app belongs to its provider and that what it reads is sent to it.
 */
function ClientConnectAuthorizeContent() {
    const t = useTranslations("clientAccess.connect");
    const router = useRouter();
    const searchParams = useSearchParams();
    const requestId = searchParams.get("request") ?? "";
    const [consent, setConsent] = useState<ClientConnectConsent | null>(null);
    const [expired, setExpired] = useState(requestId === "");
    const [loading, setLoading] = useState(requestId !== "");
    const [error, setError] = useState<UserFacingError | null>(null);
    const [deciding, setDeciding] = useState(false);
    const [scopes, setScopes] = useState<string[]>([]);

    const here = `/client/connect/authorize?request=${encodeURIComponent(requestId)}`;

    useEffect(() => {
        if (!requestId) return;
        const controller = new AbortController();
        getClientConnectRequest(requestId, controller.signal).then(
            (loaded) => {
                if (controller.signal.aborted) return;
                setConsent(loaded);
                // Only what the app asked for; reading is the base and starts chosen, sending is the person's to add.
                setScopes(loaded.scopes.filter((scope) => scope === "litt.client.read"));
                setLoading(false);
            },
            (caught: unknown) => {
                if (controller.signal.aborted) return;
                const end = clientAccessEnd(caught);
                if (end?.kind === "signed_out") return router.replace(`/client/sign-in?next=${encodeURIComponent(here)}`);
                if (end?.kind === "terms") return router.replace("/client");
                if (caught instanceof MikeApiError && caught.code === "mcp_request_expired") setExpired(true);
                else setError(reportFault(caught, { action: t("loadAction"), operation: "client.connect" }));
                setLoading(false);
            },
        );
        return () => controller.abort();
        // `t` is stable per locale; reloading on it would refetch for nothing.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestId]);

    async function decide(approve: boolean) {
        if (deciding || !consent) return;
        setDeciding(true);
        setError(null);
        try {
            const result = await decideClientConnect(requestId, approve ? { decision: "approve", scopes } : { decision: "deny" });
            // Back to the app (claude.ai, or a loopback port on this machine).
            window.location.assign(result.redirect_url);
        } catch (caught) {
            const end = clientAccessEnd(caught);
            if (end?.kind === "signed_out") return router.replace(`/client/sign-in?next=${encodeURIComponent(here)}`);
            if (caught instanceof MikeApiError && caught.code === "mcp_request_expired") setExpired(true);
            else setError(reportFault(caught, { action: t("allowAction"), operation: "client.connect" }));
            setDeciding(false);
        }
    }

    const toggle = (scope: Scope) => setScopes((list) => (list.includes(scope) ? list.filter((one) => one !== scope) : [...list, scope]));
    // Reading is what every connection does; the server refuses a grant without it.
    const canAllow = !deciding && scopes.includes("litt.client.read");

    return (
        <AuthPageShell>
            <div className={`w-full max-w-md ${authGlassCardUIClassName}`}>
                {loading ? (
                    <div role="status" className="flex h-13 items-center justify-center text-sm text-gray-500">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                        {t("loading")}
                    </div>
                ) : expired ? (
                    <p role="alert" className="text-sm text-gray-700">
                        {t("expired")}
                    </p>
                ) : consent ? (
                    <div className="space-y-6">
                        <div className="space-y-2">
                            <h1 className="break-words font-serif text-2xl font-medium text-gray-950">{t("heading", { client: consent.client.name })}</h1>
                            <p className="text-sm text-gray-500">{t("intro", { client: consent.client.name })}</p>
                            <p className="break-all text-sm text-gray-600">{t("returnTo", { host: consent.client.redirect_host })}</p>
                            {consent.client.loopback_only && (
                                <p role="note" className="text-sm text-amber-700">
                                    {t("localApp")}
                                </p>
                            )}
                        </div>

                        <fieldset className="space-y-2">
                            <legend className="mb-1 text-sm font-medium text-gray-950">{t("scopes.title")}</legend>
                            {SCOPES.filter((scope) => consent.scopes.includes(scope)).map((scope) => (
                                <div key={scope}>
                                    <label className="flex items-start gap-2 text-sm text-gray-700">
                                        <input
                                            type="checkbox"
                                            className={TABLE_CHECKBOX_CLASS}
                                            checked={scopes.includes(scope)}
                                            // Reading is not optional: without it the app has nothing to do.
                                            disabled={deciding || scope === "litt.client.read"}
                                            onChange={() => toggle(scope)}
                                            aria-describedby={scope === "litt.client.send" ? "client-connect-send-note" : undefined}
                                        />
                                        <span className="break-words">{t(`scopes.${scopeKey(scope)}`)}</span>
                                    </label>
                                    {scope === "litt.client.send" && (
                                        <p id="client-connect-send-note" className="pl-6 text-xs text-gray-500">
                                            {t("scopes.sendNote")}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </fieldset>

                        <p role="note" className="text-sm text-gray-700">
                            {t("providerNotice", { client: consent.client.name })}
                        </p>

                        {error && (
                            <p role="alert" className="text-sm text-red-600">
                                {error.message}
                            </p>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => void decide(false)}
                                disabled={deciding}
                                className="px-3 py-1.5 text-sm font-medium text-gray-600 transition-colors hover:text-gray-950 disabled:cursor-not-allowed disabled:text-gray-400"
                            >
                                {t("deny")}
                            </button>
                            <PillButtonUI tone="black" size="normal" type="button" onClick={() => void decide(true)} disabled={!canAllow} loading={deciding}>
                                {t("allow")}
                            </PillButtonUI>
                        </div>
                    </div>
                ) : (
                    error && (
                        <p role="alert" className="text-sm text-red-600">
                            {error.message}
                        </p>
                    )
                )}
            </div>
        </AuthPageShell>
    );
}

export default function ClientConnectAuthorizePage() {
    return (
        <Suspense fallback={null}>
            <ClientConnectAuthorizeContent />
        </Suspense>
    );
}
