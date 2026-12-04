"use client";

import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { PanelDocument } from "./types";

type Info = NonNullable<PanelDocument["legal_source"]>;

/** A calendar date with no time: the same day for everyone. */
function useCalendarDate() {
    const format = useFormatter();
    return (value: string): string => {
        const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
            ? new Date(`${value}T00:00:00Z`)
            : new Date(value);
        if (Number.isNaN(date.getTime())) return value;
        return format.dateTime(date, {
            month: "long",
            day: "numeric",
            year: "numeric",
            timeZone: "UTC",
        });
    };
}

const CHECK_KEYS = {
    valid: "legalSources.check.valid",
    repealed: "legalSources.check.repealed",
    without_text: "legalSources.check.withoutText",
    not_found: "legalSources.check.notFound",
    unchecked: "legalSources.check.unchecked",
} as const;

/**
 * What a citation of a legal source records besides its reference: what was
 * searched, when it was asked, whether the source accredits when the text took
 * effect, and what the check at the end of the turn found. Never the text.
 */
export function LegalSourceInfo({ info }: { info: Info }) {
    const t = useTranslations();
    const format = useFormatter();
    const date = useCalendarDate();
    const problem = info.check === "repealed" || info.check === "without_text" || info.check === "not_found";
    return (
        <ul
            aria-label={t("legalSources.infoLabel")}
            className="mt-1 flex w-full flex-col gap-1 px-3 font-sans text-sm text-gray-600"
        >
            {info.searched ? (
                <li>{t("legalSources.searched", { query: info.searched })}</li>
            ) : null}
            <li className="flex items-center gap-1.5">
                <Clock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {t("legalSources.consultedOn", {
                    date: format.dateTime(new Date(info.consulted_at), {
                        dateStyle: "long",
                        timeStyle: "short",
                    }),
                })}
            </li>
            {info.kind === "provision" ? (
                <li>
                    {info.validity_unaccredited || !info.effective_from
                        ? t("legalSources.validityUnaccredited")
                        : t("legalSources.inForceSince", { date: date(info.effective_from) })}
                    {info.effective_to
                        ? ` · ${t("legalSources.until", { date: date(info.effective_to) })}`
                        : ""}
                </li>
            ) : null}
            {info.check ? (
                <li
                    className={
                        problem || info.check === "unchecked"
                            ? "flex items-center gap-1.5 text-amber-700"
                            : "flex items-center gap-1.5"
                    }
                >
                    {info.check === "valid" ? (
                        <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                        <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {t(CHECK_KEYS[info.check])}
                </li>
            ) : null}
        </ul>
    );
}
