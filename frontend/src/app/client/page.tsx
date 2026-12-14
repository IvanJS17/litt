"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import type { ClientSelf } from "@mike/contracts";
import { PillButtonUI, authGlassCardUIClassName } from "@mike/ui";
import { AuthPageShell } from "@/app/components/auth/AuthPageShell";
import { useDocumentTitle } from "@/app/hooks/useDocumentTitle";
import { MikeApiError, acceptClientTerms, getClientSelf, signOutClient } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ClientPortal } from "@/app/components/client-portal/ClientPortal";
import type { ClientAccessEnd } from "@/app/components/client-portal/clientSessionEnd";

type View =
    | { status: "loading" }
    | { status: "failed" }
    | { status: "terms"; version: string }
    | { status: "ready"; self: ClientSelf };

/**
 * The portal of a signed-in client (docs/client-accounts.md): the greeting, a box to ask Donna, their own questions and the pieces she
 * answers from (C7-5), and a way out. Without a session the person is sent to sign in; when the client terms moved they accept the new
 * version here before anything else, also when it moves while they are using the portal.
 */
export default function ClientLandingPage() {
    const t = useTranslations("clientAccess.landing");
    useDocumentTitle(t("tabTitle"));
    const router = useRouter();
    const [view, setView] = useState<View>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        getClientSelf(controller.signal).then(
            (self) => {
                if (!controller.signal.aborted) setView({ status: "ready", self });
            },
            (error: unknown) => {
                if (controller.signal.aborted) return;
                if (error instanceof MikeApiError && error.status === 401) return router.replace("/client/sign-in");
                if (error instanceof MikeApiError && error.code === "client_terms_acceptance_required") {
                    const version = error.params?.terms_version;
                    return setView({ status: "terms", version: typeof version === "string" ? version : "" });
                }
                notifyError(error, { action: t("couldNotLoad") });
                setView({ status: "failed" });
            },
        );
        return () => controller.abort();
    }, [attempt, router, t]);

    const retry = useCallback(() => {
        setView({ status: "loading" });
        setAttempt((count) => count + 1);
    }, []);

    // A part of the portal found the access changed (signed out by the server, or the terms moved): the page decides what that looks like.
    const onAccessEnd = useCallback(
        (end: ClientAccessEnd) => {
            if (end.kind === "signed_out") router.replace("/client/sign-in");
            else setView({ status: "terms", version: end.version });
        },
        [router],
    );

    async function signOut() {
        setBusy(true);
        try {
            await signOutClient();
            router.replace("/client/sign-in");
        } catch (error) {
            // A session that is already gone is signed out.
            if (error instanceof MikeApiError && error.status === 401) router.replace("/client/sign-in");
            else notifyError(error, { action: t("couldNotSignOut"), onRetry: () => void signOut() });
        } finally {
            setBusy(false);
        }
    }

    async function accept(version: string) {
        setBusy(true);
        try {
            await acceptClientTerms(version);
            retry();
        } catch (error) {
            notifyError(error, { action: t("couldNotAccept"), onRetry: () => void accept(version) });
        } finally {
            setBusy(false);
        }
    }

    if (view.status === "ready")
        return (
            <AuthPageShell>
                <ClientPortal self={view.self} busy={busy} onSignOut={() => void signOut()} onAccessEnd={onAccessEnd} />
            </AuthPageShell>
        );

    return (
        <AuthPageShell>
            <div className="w-full max-w-md">
                <div className={authGlassCardUIClassName} aria-live="polite" aria-busy={view.status === "loading"}>
                    {view.status === "loading" ? (
                        <div role="status">
                            <Loader2 className="h-6 w-6 animate-spin text-gray-500" aria-hidden="true" />
                            <h1 className="mt-4 font-serif text-2xl font-medium text-gray-950">{t("loading")}</h1>
                        </div>
                    ) : view.status === "failed" ? (
                        <div role="alert">
                            <h1 className="font-serif text-2xl font-medium text-gray-950">{t("couldNotLoad")}</h1>
                            <PillButtonUI type="button" tone="white" size="sm" className="mt-4" onClick={retry}>
                                {t("retry")}
                            </PillButtonUI>
                        </div>
                    ) : view.status === "terms" ? (
                        <div>
                            <h1 className="font-serif text-2xl font-medium text-gray-950">{t("termsTitle")}</h1>
                            <p className="mt-3 break-words text-sm leading-relaxed text-gray-600">{t("termsBody", { version: view.version })}</p>
                            <div className="mt-5 flex flex-wrap gap-2">
                                <PillButtonUI type="button" tone="black" size="normal" disabled={busy || !view.version} onClick={() => void accept(view.version)}>
                                    {busy ? t("termsAccepting") : t("termsAccept")}
                                </PillButtonUI>
                                <PillButtonUI type="button" tone="white" size="normal" disabled={busy} onClick={() => void signOut()}>
                                    {t("signOut")}
                                </PillButtonUI>
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>
        </AuthPageShell>
    );
}
