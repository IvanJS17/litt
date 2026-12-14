"use client";

import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import type { ClientTotpSetup } from "@mike/contracts";
import { InputUI, PasswordInputUI, PillButtonUI, authInputUIClassName } from "@mike/ui";
import { AuthFormError } from "@/app/components/auth/AuthFormError";
import { FieldLabel } from "@/app/components/ui/form-field";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { MikeApiError, completeClientInvitation, getClientTotpSetup } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

type Prepared =
    | { status: "loading" }
    | { status: "ready"; setup: ClientTotpSetup }
    | { status: "terms_pending" }
    | { status: "not_open" }
    | { status: "failed" };

const codeOf = (error: unknown): string | null => (error instanceof MikeApiError ? error.code : null);

/**
 * The form a client's invitation opens (docs/client-accounts.md, C7-4): a password, the QR code of the second factor with the
 * code it shows, and the acceptance of the client terms (the version is the server's). Completing it uses the invitation up and
 * signs the person in. Wrong fields are told next to the field; nothing the server says in prose is shown.
 */
export function ClientSetupForm({ token, firmName }: { token: string; firmName: string }) {
    const t = useTranslations("clientAccess.setup");
    const router = useRouter();
    const ids = useId();
    const [prepared, setPrepared] = useState<Prepared>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const [accepted, setAccepted] = useState(false);
    const [saving, setSaving] = useState(false);
    const [passwordError, setPasswordError] = useState<string | null>(null);
    const [codeError, setCodeError] = useState<string | null>(null);
    const [termsError, setTermsError] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        getClientTotpSetup(token, controller.signal).then(
            (setup) => {
                if (!controller.signal.aborted) setPrepared({ status: "ready", setup });
            },
            (error: unknown) => {
                if (controller.signal.aborted) return;
                const code = codeOf(error);
                if (code === "client_terms_pending") return setPrepared({ status: "terms_pending" });
                if (code === "client_invitation_not_open" || (error instanceof MikeApiError && error.status === 404)) return setPrepared({ status: "not_open" });
                notifyError(error, { action: t("couldNotPrepare") });
                setPrepared({ status: "failed" });
            },
        );
        return () => controller.abort();
    }, [token, attempt, t]);

    const retry = useCallback(() => {
        setPrepared({ status: "loading" });
        setAttempt((count) => count + 1);
    }, []);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (prepared.status !== "ready" || saving) return;
        setPasswordError(null);
        setCodeError(null);
        setTermsError(null);
        setFormError(null);
        if (!accepted) return setTermsError(t("errors.termsRequired"));
        setSaving(true);
        try {
            await completeClientInvitation(token, {
                password,
                totp_code: code.replace(/\s+/g, ""),
                accepted_terms_version: prepared.setup.terms_version,
            });
            router.replace("/client");
        } catch (error) {
            const failed = codeOf(error);
            if (failed === "client_password_invalid") {
                const reason = error instanceof MikeApiError ? error.params?.reason : undefined;
                setPasswordError(t(`errors.${reason === "too_long" || reason === "same_as_email" || reason === "not_text" ? reason : "too_short"}`));
            } else if (failed === "client_totp_code_invalid") setCodeError(t("errors.code"));
            else if (failed === "client_invitation_not_open") setFormError(t("errors.notOpen", { firm: firmName }));
            else if (failed === "client_terms_version_mismatch") setFormError(t("errors.termsChanged"));
            else notifyError(error, { action: t("couldNotComplete") });
        } finally {
            setSaving(false);
        }
    }

    if (prepared.status === "loading")
        return (
            <div aria-busy="true" role="status">
                <Loader2 className="h-6 w-6 animate-spin text-gray-500" aria-hidden="true" />
                <p className="mt-4 text-sm text-gray-600">{t("preparing")}</p>
            </div>
        );
    if (prepared.status === "failed")
        return (
            <div role="alert">
                <h1 className="font-serif text-2xl font-medium text-gray-950">{t("couldNotPrepare")}</h1>
                <PillButtonUI type="button" tone="white" size="sm" className="mt-4" onClick={retry}>
                    {t("retry")}
                </PillButtonUI>
            </div>
        );
    if (prepared.status === "terms_pending")
        return (
            <div>
                <h1 className="font-serif text-2xl font-medium text-gray-950">{t("termsPending.title")}</h1>
                <p className="mt-3 break-words text-sm leading-relaxed text-gray-600">{t("termsPending.body", { firm: firmName })}</p>
            </div>
        );
    if (prepared.status === "not_open")
        return (
            <div role="alert">
                <h1 className="font-serif text-2xl font-medium text-gray-950">{t("errors.notOpen", { firm: firmName })}</h1>
            </div>
        );

    const { setup } = prepared;
    const passwordId = `${ids}-password`;
    const codeId = `${ids}-code`;
    const termsId = `${ids}-terms`;
    return (
        <form onSubmit={submit} noValidate className="space-y-5" aria-busy={saving}>
            <div>
                <h1 className="font-serif text-2xl font-medium text-gray-950">{t("title")}</h1>
                <p className="mt-3 break-words text-sm leading-relaxed text-gray-600">{t("intro", { firm: setup.firm_name })}</p>
            </div>

            <div>
                <FieldLabel htmlFor={passwordId}>{t("passwordLabel")}</FieldLabel>
                <PasswordInputUI
                    id={passwordId}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    aria-invalid={passwordError ? true : undefined}
                    aria-describedby={`${passwordId}-help${passwordError ? ` ${passwordId}-error` : ""}`}
                    className={`w-full ${authInputUIClassName}`}
                />
                <p id={`${passwordId}-help`} className="mt-1.5 text-xs text-gray-500">{t("passwordHelp")}</p>
                {passwordError && (
                    <p id={`${passwordId}-error`} role="alert" className="mt-1.5 text-xs font-medium text-red-700">{passwordError}</p>
                )}
            </div>

            <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-gray-700">{t("twoStepTitle")}</legend>
                <p className="text-sm leading-relaxed text-gray-600">{t("twoStepHelp")}</p>
                {/* The QR code is drawn by the server as an image; nothing here reads the secret out of it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={setup.qr_code} alt={t("qrAlt")} width={192} height={192} className="h-48 w-48 rounded-lg bg-surface-document p-2" />
                <p className="text-xs text-gray-500">{t("manualLabel")}</p>
                <code className="block break-all rounded-lg bg-gray-50 px-3 py-2 text-sm tracking-wider text-gray-800 select-all">{setup.secret}</code>
                <div>
                    <FieldLabel htmlFor={codeId}>{t("codeLabel")}</FieldLabel>
                    <InputUI
                        id={codeId}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={7}
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                        required
                        aria-invalid={codeError ? true : undefined}
                        aria-describedby={codeError ? `${codeId}-error` : undefined}
                        className={`w-full ${authInputUIClassName}`}
                    />
                    {codeError && <p id={`${codeId}-error`} role="alert" className="mt-1.5 text-xs font-medium text-red-700">{codeError}</p>}
                </div>
            </fieldset>

            <div>
                <div className="flex items-start">
                    <input
                        id={termsId}
                        type="checkbox"
                        checked={accepted}
                        onChange={(event) => setAccepted(event.target.checked)}
                        aria-describedby={termsError ? `${termsId}-error` : undefined}
                        className={`${TABLE_CHECKBOX_CLASS} mt-[5px]`}
                    />
                    <label htmlFor={termsId} className="min-w-0 break-words text-sm text-gray-700">
                        {t("termsLabel", { version: setup.terms_version })}{" "}
                        <Link href="/client/terms" target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
                            {t("termsLink")}
                        </Link>
                    </label>
                </div>
                {termsError && <p id={`${termsId}-error`} role="alert" className="mt-1.5 text-xs font-medium text-red-700">{termsError}</p>}
            </div>

            {formError && <AuthFormError message={formError} onDismiss={() => setFormError(null)} />}

            <PillButtonUI type="submit" tone="black" size="normal" disabled={saving} className="w-full">
                {saving ? t("submitting") : t("submit")}
            </PillButtonUI>
        </form>
    );
}
