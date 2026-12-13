"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { PillButtonUI, authGlassCardUIClassName } from "@mike/ui";
import type { ClientInvitationCheck } from "@mike/contracts";
import { AuthPageShell } from "@/app/components/auth/AuthPageShell";
import { ClientSetupForm } from "@/app/components/client/ClientSetupForm";
import { getClientInvitationCheck } from "@/app/lib/mikeApi";
import { describeError, notifyError } from "@/app/lib/userFacingError";

type View =
    | { status: "loading" }
    | { status: "not_found" }
    | { status: "failed" }
    | { status: "ready"; check: ClientInvitationCheck };

/**
 * What a client's invitation link shows (docs/client-accounts.md): the state of the invitation (valid, expired, used or closed)
 * and the firm's name; when it is valid, the form that sets up the access (password, second factor, client terms). Reading the
 * state does not use the invitation up; completing the form does. A link that names nothing, or whose firm has the feature
 * off, reads the same way: not found.
 */
export default function ClientInvitationPage() {
    const t = useTranslations("clientInvitation");
    const params = useParams<{ token: string }>();
    const token = typeof params?.token === "string" ? params.token : "";
    const [view, setView] = useState<View>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        getClientInvitationCheck(token, controller.signal).then(
            (check) => {
                if (!controller.signal.aborted) setView({ status: "ready", check });
            },
            (error: unknown) => {
                if (controller.signal.aborted) return;
                if (describeError(error, { action: t("couldNotCheck") }).kind === "not_found") {
                    setView({ status: "not_found" });
                    return;
                }
                notifyError(error, { action: t("couldNotCheck") });
                setView({ status: "failed" });
            },
        );
        return () => controller.abort();
    }, [token, attempt, t]);

    const retry = useCallback(() => {
        setView({ status: "loading" });
        setAttempt((count) => count + 1);
    }, []);

    return (
        <AuthPageShell>
            <div className="w-full max-w-md">
                <div className={authGlassCardUIClassName} aria-live="polite" aria-busy={view.status === "loading"}>
                    {view.status === "loading" ? (
                        <div>
                            <Loader2 className="h-6 w-6 animate-spin text-gray-500" aria-hidden="true" />
                            <h1 className="mt-4 font-serif text-2xl font-medium text-gray-950">{t("loading")}</h1>
                        </div>
                    ) : view.status === "failed" ? (
                        <div role="alert">
                            <h1 className="font-serif text-2xl font-medium text-gray-950">{t("couldNotCheck")}</h1>
                            <PillButtonUI type="button" tone="white" size="sm" className="mt-4" onClick={retry}>
                                {t("retry")}
                            </PillButtonUI>
                        </div>
                    ) : view.status === "not_found" ? (
                        <div>
                            <h1 className="font-serif text-2xl font-medium text-gray-950">{t("notFound.title")}</h1>
                            <p className="mt-3 break-words text-sm leading-relaxed text-gray-600">{t("notFound.body")}</p>
                        </div>
                    ) : view.check.state === "valid" ? (
                        <ClientSetupForm token={token} firmName={view.check.firm_name} />
                    ) : (
                        <div>
                            <h1 className="font-serif text-2xl font-medium text-gray-950">{t(`${view.check.state}.title`)}</h1>
                            <p className="mt-3 break-words text-sm leading-relaxed text-gray-600">
                                {t(`${view.check.state}.body`, { firm: view.check.firm_name })}
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </AuthPageShell>
    );
}
