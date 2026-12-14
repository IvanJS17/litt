"use client";

import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { authGlassCardUIClassName } from "@mike/ui";
import { AuthPageShell } from "@/app/components/auth/AuthPageShell";

/**
 * The client terms (docs/client-accounts.md). Legal has not written the text, so there is none here: the page shows its title and
 * says the text is pending, in builds that are not production. In production the path does not exist: the firm's switch cannot be
 * turned on while the terms are pending, so no client can reach this page.
 */
export default function ClientTermsPage() {
    const t = useTranslations("clientAccess.terms");
    if (process.env.NODE_ENV === "production") notFound();
    return (
        <AuthPageShell>
            <div className="w-full max-w-md">
                <div className={authGlassCardUIClassName}>
                    <h1 className="font-serif text-2xl font-medium text-gray-950">{t("title")}</h1>
                    <p className="mt-3 break-words text-sm leading-relaxed text-gray-600">{t("pending")}</p>
                </div>
            </div>
        </AuthPageShell>
    );
}
