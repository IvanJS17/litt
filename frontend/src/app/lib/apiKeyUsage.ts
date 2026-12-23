import type {
    ApiKeyUsage as ApiKeyUsageWire,
    ApiKeyUsageRow as ApiKeyUsageRowWire,
} from "@mike/contracts";

// The use of AI keys as «Mis llaves de IA» and «Llaves del despacho» show it:
// the server's answer (GET /usage) in the app's own shape, and the helpers the
// section needs. Text and numbers are formatted by the section, through the
// catalog and the formatter, so this module holds no words.

export type ApiKeyUsageRow = {
    key: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    /** LandingAI's credits; 0 for a model. */
    credits: number;
    /** Micro-dollars at list price; null when nothing in it has a price. */
    costMicros: number | null;
    /** The amount leaves out usage on models with no known price. */
    costPartial: boolean;
};

export type ApiKeyUsageMemberRow = ApiKeyUsageRow & {
    userId: string;
    name: string | null;
    email: string | null;
};

export type ApiKeyUsage = {
    orgId: string | null;
    scope: "own" | "firm_keys";
    from: string;
    to: string;
    totals: ApiKeyUsageRow;
    byDay: ApiKeyUsageRow[];
    byModel: ApiKeyUsageRow[];
    byProvider: ApiKeyUsageRow[];
    byKeySource: ApiKeyUsageRow[];
    byFeature: ApiKeyUsageRow[];
    byMember: ApiKeyUsageMemberRow[];
};

const count = (value: unknown): number => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
};

function toRow(row: ApiKeyUsageRowWire): ApiKeyUsageRow {
    return {
        key: String(row.key ?? ""),
        requests: count(row.requests),
        inputTokens: count(row.input_tokens),
        outputTokens: count(row.output_tokens),
        cacheReadTokens: count(row.cache_read_tokens),
        cacheWriteTokens: count(row.cache_write_tokens),
        credits: count(row.credits),
        costMicros:
            row.cost_micros === null || row.cost_micros === undefined
                ? null
                : count(row.cost_micros),
        costPartial: row.cost_partial === true,
    };
}

const rows = (value: ApiKeyUsageRowWire[] | undefined) =>
    Array.isArray(value) ? value.map(toRow) : [];

/** The answer in the app's shape, or null for one that is not a usage read. */
export function toApiKeyUsage(wire: ApiKeyUsageWire | unknown): ApiKeyUsage | null {
    const candidate = wire as Partial<ApiKeyUsageWire> | null;
    if (
        !candidate ||
        typeof candidate !== "object" ||
        Array.isArray(candidate) ||
        !candidate.totals ||
        typeof candidate.from !== "string" ||
        typeof candidate.to !== "string"
    )
        return null;
    return {
        orgId: candidate.org_id ?? null,
        scope: candidate.scope === "firm_keys" ? "firm_keys" : "own",
        from: candidate.from,
        to: candidate.to,
        totals: toRow(candidate.totals),
        byDay: rows(candidate.by_day),
        byModel: rows(candidate.by_model),
        byProvider: rows(candidate.by_provider),
        byKeySource: rows(candidate.by_key_source),
        byFeature: rows(candidate.by_feature),
        byMember: Array.isArray(candidate.by_member)
            ? candidate.by_member.map((row) => ({
                  ...toRow(row),
                  userId: String(row.user_id ?? row.key ?? ""),
                  name: row.name ?? null,
                  email: row.email ?? null,
              }))
            : [],
    };
}

export function totalTokens(
    row: Pick<
        ApiKeyUsageRow,
        "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"
    >,
): number {
    return (
        row.inputTokens +
        row.outputTokens +
        row.cacheReadTokens +
        row.cacheWriteTokens
    );
}

/** Less than one cent: an amount that is written as nothing, or as a bound. */
export const ONE_CENT_MICROS = 10_000;

/** A whole percentage from 0 to 100; 0 when there is nothing to divide by. */
export function percentOf(part: number, whole: number): number {
    if (!(whole > 0)) return 0;
    return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** The most days drawn as one column each. */
const MAX_COLUMNS = 92;

/**
 * Every UTC day of the usage's range, days without usage (and days still to
 * come) included, so the chart keeps its gaps. A range too long to draw a
 * column per day keeps only the days with usage.
 */
export function everyDay(usage: ApiKeyUsage): ApiKeyUsageRow[] {
    const from = Date.parse(usage.from);
    const to = Date.parse(usage.to);
    if (Number.isNaN(from) || Number.isNaN(to)) return usage.byDay;
    const first = Date.parse(`${new Date(from).toISOString().slice(0, 10)}T00:00:00Z`);
    const columns = Math.floor((to - 1 - first) / DAY_MS) + 1;
    if (columns < 1 || columns > MAX_COLUMNS) return usage.byDay;
    const known = new Map(usage.byDay.map((row) => [row.key.slice(0, 10), row]));
    return Array.from({ length: columns }, (_, index) => {
        const key = new Date(first + index * DAY_MS).toISOString().slice(0, 10);
        return (
            known.get(key) ?? {
                key,
                requests: 0,
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                credits: 0,
                costMicros: null,
                costPartial: false,
            }
        );
    });
}

/** What the page shows: this calendar month, or recent days. */
export type UsagePeriod = "month" | "7" | "30" | "90";

export const USAGE_PERIODS: readonly UsagePeriod[] = ["month", "7", "30", "90"];

/**
 * The range to ask for: none for this period (the server's calendar month),
 * otherwise the last `days` UTC days, today included, the end exclusive.
 */
export function usagePeriodRange(
    period: UsagePeriod,
    now: Date = new Date(),
): { from?: string; to?: string } {
    if (period === "month") return {};
    const to = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) + DAY_MS;
    return {
        from: new Date(to - Number(period) * DAY_MS).toISOString(),
        to: new Date(to).toISOString(),
    };
}
