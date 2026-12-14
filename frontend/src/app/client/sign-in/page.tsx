"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { InputUI, PasswordInputUI, PillButtonUI, authGlassCardUIClassName, authInputUIClassName } from "@mike/ui";
import { AuthFormError } from "@/app/components/auth/AuthFormError";
import { AuthPageShell } from "@/app/components/auth/AuthPageShell";
import { FieldLabel } from "@/app/components/ui/form-field";
import { MikeApiError, signInClient } from "@/app/lib/mikeApi";
import { describeError, supportMailtoFor, type UserFacingError } from "@/app/lib/userFacingError";
import { signInReturn } from "./returnTo";

/**
 * The sign-in of a client (docs/client-accounts.md): email, password and the code of the second factor. Whatever field is wrong,
 * the page says the same thing, so it never tells whether an email has an account. There is no «forgot my password»: a person who
 * lost their access asks the firm for a new invitation.
 */
export default function ClientSignInPage() {
    const t = useTranslations("clientAccess.signIn");
    const router = useRouter();
    const ids = useId();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<{ message: string; shown: UserFacingError | null } | null>(null);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (loading) return;
        setLoading(true);
        setError(null);
        try {
            await signInClient({ email, password, totp_code: code.replace(/\s+/g, "") });
            router.replace(signInReturn(window.location.search));
        } catch (caught) {
            if (caught instanceof MikeApiError && caught.code === "client_sign_in_failed") setError({ message: t("failed"), shown: null });
            else {
                const shown = describeError(caught, { action: t("couldNotSignIn") });
                setError({ message: shown.message, shown });
            }
        } finally {
            setLoading(false);
        }
    }

    return (
        <AuthPageShell>
            <div className="w-full max-w-md">
                <div className={authGlassCardUIClassName}>
                    <h1 className="mb-6 text-left font-serif text-2xl font-medium text-gray-950">{t("title")}</h1>
                    <form onSubmit={submit} className="space-y-4" aria-busy={loading}>
                        <div>
                            <FieldLabel htmlFor={`${ids}-email`}>{t("email")}</FieldLabel>
                            <InputUI
                                id={`${ids}-email`}
                                type="email"
                                autoComplete="username"
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                                required
                                className={`w-full ${authInputUIClassName}`}
                            />
                        </div>
                        <div>
                            <FieldLabel htmlFor={`${ids}-password`}>{t("password")}</FieldLabel>
                            <PasswordInputUI
                                id={`${ids}-password`}
                                autoComplete="current-password"
                                value={password}
                                onChange={(event) => setPassword(event.target.value)}
                                required
                                className={`w-full ${authInputUIClassName}`}
                            />
                        </div>
                        <div>
                            <FieldLabel htmlFor={`${ids}-code`}>{t("code")}</FieldLabel>
                            <InputUI
                                id={`${ids}-code`}
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={7}
                                value={code}
                                onChange={(event) => setCode(event.target.value)}
                                required
                                aria-describedby={`${ids}-code-help`}
                                className={`w-full ${authInputUIClassName}`}
                            />
                            <p id={`${ids}-code-help`} className="mt-1.5 text-xs text-gray-500">{t("codeHelp")}</p>
                        </div>
                        {error && (
                            <AuthFormError
                                message={error.message}
                                supportHref={error.shown?.supportable ? supportMailtoFor(error.shown, "Failed to sign in to the client portal.") : undefined}
                                onDismiss={() => setError(null)}
                            />
                        )}
                        <div className="pt-2">
                            <PillButtonUI type="submit" tone="black" size="normal" disabled={loading} className="w-full">
                                {loading ? t("submitting") : t("submit")}
                            </PillButtonUI>
                        </div>
                    </form>
                    <p className="mt-5 text-xs leading-relaxed text-gray-500">{t("recovery")}</p>
                </div>
            </div>
        </AuthPageShell>
    );
}
