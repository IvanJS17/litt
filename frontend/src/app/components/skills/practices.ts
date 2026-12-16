import {
    skillJurisdictionsLabel,
    skillPracticeLabel,
    type SkillDisplayTranslate,
} from "@mike/client";
import {
    PRACTICE_AREA_OPTIONS,
    countryLabel,
    practiceAreaLabel,
} from "@/app/onboarding/options";
import type { AppTranslate } from "@/i18n/Translate";

export const PRACTICE_OPTIONS = [
    "General Transactions",
    ...PRACTICE_AREA_OPTIONS,
] as const;

export type Practice = (typeof PRACTICE_OPTIONS)[number];

/**
 * The label of a saved project practice in the interface language. The saved
 * value stays the English name; only what is shown is translated. A value
 * outside the list (typed by hand) is shown as saved.
 */
export function projectPracticeLabel(value: string, t: AppTranslate): string {
    if (value === "General Transactions") return t("training.generalTransactions");
    if (value === "Other") return t("settings.personalisationFields.areas.other");
    return practiceAreaLabel(value, t);
}

/**
 * A skill's practice as shown on any screen or picker: the skill catalog's
 * names first (the Word add-in's fixed list), then the project practice
 * list the web editor offers. Anything else is shown as saved.
 */
export function skillPracticeText(value: string, t: AppTranslate & SkillDisplayTranslate): string {
    const label = skillPracticeLabel(value, t);
    return label === value ? projectPracticeLabel(value, t) : label;
}

/** One saved jurisdiction in the interface language (catalog name, else country name). */
export function skillJurisdictionText(
    value: string,
    t: AppTranslate & SkillDisplayTranslate,
    locale: string,
): string {
    const label = skillJurisdictionsLabel([value], t);
    return label === value ? countryLabel(value, locale) : label;
}

/** A list of saved jurisdictions, joined as the screens do. */
export function skillJurisdictionsText(
    values: readonly string[] | null | undefined,
    t: AppTranslate & SkillDisplayTranslate,
    locale: string,
): string {
    return (values ?? []).map((v) => skillJurisdictionText(v, t, locale)).join(", ");
}
