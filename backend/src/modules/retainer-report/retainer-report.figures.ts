/**
 * Pure: the figures of one period of a retainer's requests, shared by the
 * quarterly report and the partner's panel. Requests, rounds and calendar
 * days only (the client's report shows results: `toReportFigures` leaves the
 * effort figures out of it); nothing here measures or estimates time worked. A request is
 * judged by its dates, so a past quarter says what was open on its last day,
 * not what is open today.
 */

import type { MatterRequest, MatterRequestComplexity, RetainerReportFigures } from "@mike/contracts";
import { daysBetween, inRange } from "./retainer-report.shared";

const COMPLEXITIES: readonly MatterRequestComplexity[] = ["routine", "standard", "complex"];

/** Median of calendar days to one decimal, as `matter_request_counts` computes it; null without data. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(median * 10) / 10;
}

/** Received on or before `end`, and not closed before `start`. */
export const inPeriod = (request: MatterRequest, start: string, end: string): boolean =>
  request.received_on <= end && (request.closed_on === null || request.closed_on >= start);

/** Not closed or cancelled as of `end`. */
export const openAt = (request: MatterRequest, end: string): boolean =>
  request.received_on <= end && (request.closed_on === null || request.closed_on > end);

/** A request closed (not cancelled) within the period. */
export const closedIn = (request: MatterRequest, start: string, end: string): boolean =>
  request.status === "closed" && request.closed_on !== null && inRange(request.closed_on, start, end);

/** The figures of a period, with the effort ones (rounds, complexity) the partner's panel reads. */
export type PeriodFigures = RetainerReportFigures & {
  /** Distinct negotiation rounds of the requests closed in the period. */
  rounds_total: number;
  by_complexity: Record<MatterRequestComplexity, number>;
};

/** What the client's report carries: results and service level, never effort. */
export function toReportFigures(figures: PeriodFigures): RetainerReportFigures {
  const { total, received, closed, open_at_end, average_calendar_days, median_calendar_days } = figures;
  return { total, received, closed, open_at_end, average_calendar_days, median_calendar_days };
}

export function periodFigures(requests: readonly MatterRequest[], start: string, end: string): PeriodFigures {
  const within = requests.filter((request) => inPeriod(request, start, end));
  const closed = within.filter((request) => closedIn(request, start, end));
  const days = closed.map((request) => daysBetween(request.received_on, request.closed_on as string));
  const by_complexity = Object.fromEntries(COMPLEXITIES.map((key) => [key, 0])) as Record<MatterRequestComplexity, number>;
  for (const request of within) by_complexity[request.complexity] += 1;
  return {
    total: within.length,
    received: within.filter((request) => inRange(request.received_on, start, end)).length,
    closed: closed.length,
    open_at_end: within.filter((request) => openAt(request, end)).length,
    rounds_total: closed.reduce((sum, request) => sum + request.round_count, 0),
    average_calendar_days: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null,
    median_calendar_days: medianOf(days),
    by_complexity,
  };
}
