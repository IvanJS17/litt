/**
 * Display names for the values the skill catalog stores in English: the four
 * starter skills, and the practice and jurisdiction of a skill. The stored
 * value never changes; only what is shown is looked up in the i18n catalog
 * (`skills.display.*`). A value that is not in the fixed lists below (a
 * user-created skill, a catalog title, a typed-in practice) is shown as saved.
 *
 * The helpers take the caller's `t` (web `useTranslations()`, Word add-in
 * `useT()`), so they render the locale of the screen, also on the server.
 */

const STARTER_KEYS = {
    "proofread": "skills.display.starter.proofread",
    "compare-documents": "skills.display.starter.compareDocuments",
    "extract-key-terms": "skills.display.starter.extractKeyTerms",
    "draft-from-template": "skills.display.starter.draftFromTemplate",
} as const;
const PRACTICE_KEYS = {
    "General Transactions": "skills.display.practice.generalTransactions",
    "Corporate": "skills.display.practice.corporate",
    "Finance": "skills.display.practice.finance",
    "Litigation": "skills.display.practice.litigation",
    "Real Estate": "skills.display.practice.realEstate",
    "Tax": "skills.display.practice.tax",
    "Employment": "skills.display.practice.employment",
    "IP": "skills.display.practice.ip",
    "Competition": "skills.display.practice.competition",
    "Tech Transactions": "skills.display.practice.techTransactions",
    "Project Finance": "skills.display.practice.projectFinance",
    "EC/VC": "skills.display.practice.ecVc",
    "Private Equity": "skills.display.practice.privateEquity",
    "Private Credit": "skills.display.practice.privateCredit",
    "ECM": "skills.display.practice.ecm",
    "DCM": "skills.display.practice.dcm",
    "Lev Fin": "skills.display.practice.levFin",
    "Arbitration": "skills.display.practice.arbitration",
    "Other": "skills.display.practice.other",
} as const;
const JURISDICTION_KEYS = {
    "General": "skills.display.jurisdiction.general",
    "United States": "skills.display.jurisdiction.unitedStates",
    "England and Wales": "skills.display.jurisdiction.englandAndWales",
    "European Union": "skills.display.jurisdiction.europeanUnion",
    "Singapore": "skills.display.jurisdiction.singapore",
    "Hong Kong": "skills.display.jurisdiction.hongKong",
    "Australia": "skills.display.jurisdiction.australia",
    "Canada": "skills.display.jurisdiction.canada",
    "India": "skills.display.jurisdiction.india",
    "Malaysia": "skills.display.jurisdiction.malaysia",
    "Indonesia": "skills.display.jurisdiction.indonesia",
    "Philippines": "skills.display.jurisdiction.philippines",
    "Thailand": "skills.display.jurisdiction.thailand",
    "Vietnam": "skills.display.jurisdiction.vietnam",
    "Japan": "skills.display.jurisdiction.japan",
    "South Korea": "skills.display.jurisdiction.southKorea",
    "China": "skills.display.jurisdiction.china",
    "Taiwan": "skills.display.jurisdiction.taiwan",
    "Germany": "skills.display.jurisdiction.germany",
    "France": "skills.display.jurisdiction.france",
    "Netherlands": "skills.display.jurisdiction.netherlands",
    "Ireland": "skills.display.jurisdiction.ireland",
    "Scotland": "skills.display.jurisdiction.scotland",
    "Luxembourg": "skills.display.jurisdiction.luxembourg",
    "Switzerland": "skills.display.jurisdiction.switzerland",
    "Cayman Islands": "skills.display.jurisdiction.caymanIslands",
    "British Virgin Islands": "skills.display.jurisdiction.britishVirginIslands",
    "United Arab Emirates": "skills.display.jurisdiction.unitedArabEmirates",
    "Saudi Arabia": "skills.display.jurisdiction.saudiArabia",
    "Brazil": "skills.display.jurisdiction.brazil",
    "Mexico": "skills.display.jurisdiction.mexico",
    "Other": "skills.display.jurisdiction.other",
} as const;

export type SkillDisplayKey =
    | (typeof STARTER_KEYS)[keyof typeof STARTER_KEYS]
    | (typeof PRACTICE_KEYS)[keyof typeof PRACTICE_KEYS]
    | (typeof JURISDICTION_KEYS)[keyof typeof JURISDICTION_KEYS];

export type SkillDisplayTranslate = (key: SkillDisplayKey) => string;

function lookup<K extends string>(
    table: Readonly<Record<string, K>>,
    value: string,
): K | undefined {
    return Object.prototype.hasOwnProperty.call(table, value)
        ? table[value]
        : undefined;
}

/** English titles the starter skills are installed with, by stable key. */
const STARTER_TITLE_TO_KEY: Readonly<Record<string, keyof typeof STARTER_KEYS>> = {
    Proofread: "proofread",
    "Compare Documents": "compare-documents",
    "Extract Key Terms": "extract-key-terms",
    "Draft from Template": "draft-from-template",
};

/**
 * Title of a skill. `defaultKey` is the stable key of an installed starter
 * skill (`default_key`); only then, and only while the title is still the
 * English one it was installed with, is it translated: a skill a user created
 * with the same words, or a starter the user renamed, keeps its saved name.
 */
export function skillTitleLabel(
    title: string,
    defaultKey: string | null | undefined,
    t: SkillDisplayTranslate,
): string {
    const key = defaultKey ? lookup(STARTER_KEYS, defaultKey) : undefined;
    // A renamed starter shows the name the user saved.
    return key && lookup(STARTER_TITLE_TO_KEY, title) === defaultKey ? t(key) : title;
}

/**
 * Name of a quick action. The quick-action payload carries no starter key,
 * so only an action still named exactly like its starter skill (the name it
 * is installed with) is translated; a renamed action or another skill shows
 * as saved.
 */
export function quickActionNameLabel(
    action: { name?: string | null; skill: { title: string } },
    t: SkillDisplayTranslate,
): string {
    const name = action.name?.trim() || action.skill.title;
    const starter = Object.prototype.hasOwnProperty.call(STARTER_TITLE_TO_KEY, name)
        ? STARTER_TITLE_TO_KEY[name]
        : undefined;
    return starter && action.skill.title === name ? t(STARTER_KEYS[starter]) : name;
}

export function skillPracticeLabel(value: string, t: SkillDisplayTranslate): string {
    const key = lookup(PRACTICE_KEYS, value);
    return key ? t(key) : value;
}

/** One jurisdiction or a list of them, joined as the screens do. */
export function skillJurisdictionsLabel(
    values: readonly string[] | null | undefined,
    t: SkillDisplayTranslate,
): string {
    return (values ?? [])
        .map((value) => {
            const key = lookup(JURISDICTION_KEYS, value);
            return key ? t(key) : value;
        })
        .join(", ");
}
