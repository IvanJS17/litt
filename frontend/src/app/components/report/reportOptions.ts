import type { RetainerReportDays } from "@mike/contracts";

/** The lengths a rolling report can have, in calendar days. */
export const REPORT_DAYS: readonly RetainerReportDays[] = [30, 60, 90];
export const DEFAULT_REPORT_DAYS: RetainerReportDays = 90;
export const NOTE_MAX = 500;
/** The partner's own sentence for the Word file: never stored by LiTT. */
export const SENTENCE_MAX = 500;

/** What the period selector offers: the last N days, the last full quarter, or the one in progress. */
export type ReportPeriodChoice = RetainerReportDays | "quarter" | "current-quarter";
export const REPORT_PERIOD_CHOICES: readonly ReportPeriodChoice[] = [...REPORT_DAYS, "quarter", "current-quarter"];

export function isReportDays(value: unknown): value is RetainerReportDays {
  return typeof value === "number" && (REPORT_DAYS as readonly number[]).includes(value);
}

/** An option's value (`"30"`, `"quarter"`) to its choice, or null. */
export function parsePeriodChoice(value: string): ReportPeriodChoice | null {
  if (value === "quarter" || value === "current-quarter") return value;
  const days = Number(value);
  return isReportDays(days) ? days : null;
}

export const isQuarterChoice = (choice: ReportPeriodChoice): boolean => typeof choice === "string";
