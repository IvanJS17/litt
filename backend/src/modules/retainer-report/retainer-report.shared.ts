/**
 * Vocabulary, period arithmetic and input parsing of the retainer report
 * (docs/retainer-report.md). Pure.
 *
 * The report counts requests, rounds and calendar days. Nothing here, or in
 * the report, measures or estimates time worked.
 */

import type { RetainerReportDays, RetainerReportLocale } from "@mike/contracts";

export const REPORT_TIME_ZONE = "America/Mexico_City";
export const REPORT_DAYS: readonly RetainerReportDays[] = [30, 60, 90];
export const DEFAULT_REPORT_DAYS: RetainerReportDays = 90;
export const REPORT_LOCALES: readonly RetainerReportLocale[] = ["es-MX", "en-US"];
export const DEFAULT_REPORT_LOCALE: RetainerReportLocale = "es-MX";
export const NOTE_MAX = 500;
/** The partner's free sentence for the Word file: at most this many characters. It is never stored. */
export const SENTENCE_MAX = 500;
/**
 * Fewer requests than this in a quarter are shown as a number, never compared
 * with another quarter, : too few to say a change is real. A starting value (docs/retainer-report.md).
 */
export const MIN_REQUESTS_FOR_COMPARISON = 5;
/** Most dated radar items and confirmed facts the report lists. */
export const MAX_LISTED = 200;
export const MAX_SENT_LISTED = 200;

export const NOT_A_RETAINER_CODE = "matter_not_retainer";
export const INVALID_REPORT_CODE = "invalid_report";
/** A person in training does not generate, download or mark the report as sent (403). */
export const REPORT_TRAINEE_CODE = "report_trainee";

const DAY_MS = 86_400_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The calendar date `now` falls on in America/Mexico_City (YYYY-MM-DD). */
export function todayInMexicoCity(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

const utcDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

/** `iso` moved by a whole number of calendar days. */
export function addDays(iso: string, days: number): string {
  return new Date(utcDay(iso) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcDay(to) - utcDay(from)) / DAY_MS);
}

export type ReportPeriod = {
  /** Length of the period in calendar days. */
  days: number;
  /** First day of the period. */
  start: string;
  /** Last day of the period: today. */
  end: string;
  /** The look-ahead window: today to `days` days after it. */
  horizonStart: string;
  horizonEnd: string;
};

/**
 * The last `days` calendar days ending today, both ends included (90 days:
 * today and the 89 before it), and the `days` days that follow today.
 */
export function periodFor(today: string, days: RetainerReportDays): ReportPeriod {
  return {
    days,
    start: addDays(today, -(days - 1)),
    end: today,
    horizonStart: today,
    horizonEnd: addDays(today, days),
  };
}

/** What a route asks for: the last N days, or a calendar quarter. */
export type ReportPeriodSpec =
  | { kind: "days"; days: RetainerReportDays }
  | { kind: "quarter"; which: "last" | "current" };

export type QuarterRef = { year: number; number: 1 | 2 | 3 | 4; start: string; end: string };

const pad2 = (n: number) => String(n).padStart(2, "0");

/** The calendar quarter holding `date` (YYYY-MM-DD). */
export function quarterOf(date: string): QuarterRef {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const number = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
  const first = (number - 1) * 3 + 1;
  const lastDay = new Date(Date.UTC(year, first + 2, 0)).getUTCDate();
  return { year, number, start: `${year}-${pad2(first)}-01`, end: `${year}-${pad2(first + 2)}-${pad2(lastDay)}` };
}

export function previousQuarter(quarter: QuarterRef): QuarterRef {
  return quarterOf(addDays(quarter.start, -1));
}

export type ResolvedPeriod = ReportPeriod & {
  kind: "days" | "quarter";
  quarter: { year: number; number: 1 | 2 | 3 | 4; in_progress: boolean } | null;
  /** The quarter before this one, for a quarterly report. */
  previous: QuarterRef | null;
};

/** The days to look ahead from today in a quarterly report. */
export const QUARTER_LOOKAHEAD_DAYS = 90;

/**
 * The period a report covers. A quarter is the last full calendar quarter or
 * the one in progress (up to today); its look-ahead is 90 days from today.
 */
export function reportPeriodFor(today: string, spec: ReportPeriodSpec): ResolvedPeriod {
  if (spec.kind === "days") return { ...periodFor(today, spec.days), kind: "days", quarter: null, previous: null };
  const current = quarterOf(today);
  const chosen = spec.which === "current" ? current : previousQuarter(current);
  const end = spec.which === "current" ? today : chosen.end;
  return {
    kind: "quarter",
    days: daysBetween(chosen.start, end) + 1,
    start: chosen.start,
    end,
    horizonStart: today,
    horizonEnd: addDays(today, QUARTER_LOOKAHEAD_DAYS),
    quarter: { year: chosen.year, number: chosen.number, in_progress: spec.which === "current" },
    previous: previousQuarter(chosen),
  };
}

export const inRange = (date: string, from: string, to: string): boolean => date >= from && date <= to;

/** `90d` (also 30d, 60d) to its number of days, or null. */
export function parsePeriod(value: unknown): RetainerReportDays | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{2})d$/.exec(value);
  const days = match ? Number(match[1]) : NaN;
  return (REPORT_DAYS as readonly number[]).includes(days) ? (days as RetainerReportDays) : null;
}

/** `90d` (also 30d, 60d), `quarter` (the last full one) or `current-quarter`; anything else is null (a 404). */
export function parseReportPeriod(value: unknown): ReportPeriodSpec | null {
  if (value === "quarter") return { kind: "quarter", which: "last" };
  if (value === "current-quarter") return { kind: "quarter", which: "current" };
  const days = parsePeriod(value);
  return days ? { kind: "days", days } : null;
}

/**
 * The quarter a panel is about: absent is the last full one, `current` the one in
 * progress, `2026-Q3` a past or current quarter; anything else (a future quarter,
 * another shape) is null (a 400).
 */
export function parsePanelQuarter(
  value: unknown,
  today: string,
): { kind: "last" } | { kind: "current" } | { kind: "quarter"; year: number; number: 1 | 2 | 3 | 4 } | null {
  if (value === undefined) return { kind: "last" };
  if (value === "current") return { kind: "current" };
  const match = typeof value === "string" ? /^(\d{4})-Q([1-4])$/.exec(value) : null;
  if (!match) return null;
  const year = Number(match[1]);
  const number = Number(match[2]) as 1 | 2 | 3 | 4;
  if (year < 2000 || `${year}-${pad2((number - 1) * 3 + 1)}-01` > today) return null;
  return { kind: "quarter", year, number };
}

/** An absent locale is the default; an unknown one is null (a 400). */
export function parseLocale(value: unknown): RetainerReportLocale | null {
  if (value === undefined) return DEFAULT_REPORT_LOCALE;
  return typeof value === "string" && (REPORT_LOCALES as readonly string[]).includes(value)
    ? (value as RetainerReportLocale)
    : null;
}

/** An optional note: trimmed, at most NOTE_MAX characters (code points); empty is none. */
export function parseNote(value: unknown): { ok: true; note: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, note: null };
  if (typeof value !== "string") return { ok: false };
  const text = value.trim();
  if ([...text].length > NOTE_MAX) return { ok: false };
  return { ok: true, note: text || null };
}

/**
 * The partner's own sentence for the report: trimmed, one paragraph, at most
 * SENTENCE_MAX characters (code points); empty is none. It goes into the Word
 * file and nowhere else.
 */
export function parseSentence(value: unknown): { ok: true; sentence: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, sentence: null };
  if (typeof value !== "string") return { ok: false };
  const text = value.replace(/\s+/g, " ").trim();
  if ([...text].length > SENTENCE_MAX) return { ok: false };
  return { ok: true, sentence: text || null };
}
