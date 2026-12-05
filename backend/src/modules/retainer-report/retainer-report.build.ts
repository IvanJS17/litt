/**
 * Pure: the report of a retainer matter for a period, from what the other
 * modules already read (requests, confirmed profile facts, radar items). No
 * database, no clock (today is an argument), no model. Only confirmed data
 * enters: a radar item exists only for a confirmed, not stale fact, and the
 * profile numbers count the same facts.
 */

import type {
  MatterRequest,
  MatterRequestStatus,
  MatterRequestType,
  ProfileFact,
  ProfileFactKind,
  RadarItem,
  RetainerReport,
  RetainerReportComparison,
  RetainerReportDays,
  RetainerReportFact,
  RetainerReportLocale,
  RetainerReportRadarItem,
  RetainerReportRequest,
  RetainerReportTypeCount,
} from "@mike/contracts";
import { openAt, periodFigures, closedIn, inPeriod, toReportFigures } from "./retainer-report.figures";
import { labelsFor } from "./retainer-report.labels";
import {
  daysBetween,
  inRange,
  MAX_LISTED,
  MIN_REQUESTS_FOR_COMPARISON,
  REPORT_TIME_ZONE,
  reportPeriodFor,
  todayInMexicoCity,
} from "./retainer-report.shared";

export type ReportInput = {
  /** Today in America/Mexico_City (YYYY-MM-DD). */
  today: string;
  /** The length of a rolling period; ignored when `quarter` is set. */
  days: RetainerReportDays;
  /** The last full calendar quarter, or the one in progress, instead of the last `days` days. */
  quarter?: "last" | "current";
  locale: RetainerReportLocale;
  matterName: string | null;
  requests: readonly MatterRequest[];
  types: readonly MatterRequestType[];
  facts: readonly ProfileFact[];
  radarItems: readonly RadarItem[];
};

const STATUSES: readonly MatterRequestStatus[] = [
  "received",
  "in_review",
  "with_client",
  "with_counterparty",
  "closed",
  "cancelled",
];
/** The first day the retainer has anything recorded: its earliest request, received or created. */
export function firstRecordedDay(requests: readonly MatterRequest[]): string | null {
  const days = requests.flatMap((request) => [request.received_on, todayInMexicoCity(new Date(request.created_at))]);
  return days.length ? days.reduce((a, b) => (a < b ? a : b)) : null;
}

const KINDS: readonly ProfileFactKind[] = ["contract", "date", "power_of_attorney", "obligation", "other"];

function zero<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

/** A confirmed fact whose cited text is unchanged: the only kind the report counts. */
const isConfirmed = (fact: Pick<ProfileFact, "status" | "stale_reason">) =>
  fact.status === "confirmed" && fact.stale_reason === null;

export function buildReport(input: ReportInput): RetainerReport {
  const period = reportPeriodFor(input.today, input.quarter ? { kind: "quarter", which: input.quarter } : { kind: "days", days: input.days });
  const labels = labelsFor(input.locale);
  const typeById = new Map(input.types.map((type) => [type.id, type]));

  // A request belongs to the period when it was received by its last day and
  // had not been closed or cancelled before its first.
  const within = input.requests.filter((request) => inPeriod(request, period.start, period.end));

  // A past period says what each request was on its last day: closed or
  // cancelled by then (its own state), or still open (never today's state, which
  // may be later). A period that ends today keeps the current state.
  const pastEnd = period.end < input.today;
  const stateAt = (request: MatterRequest): RetainerReportRequest["status"] =>
    pastEnd && openAt(request, period.end) ? "open_at_end" : request.status;

  const view = (request: MatterRequest): RetainerReportRequest => {
    const type = typeById.get(request.type_id);
    return {
      id: request.id,
      title: request.title,
      type_id: request.type_id,
      seed_key: type?.seed_key ?? null,
      type_name: type?.name ?? null,
      status: stateAt(request),
      received_on: request.received_on,
      closed_on: request.closed_on,
      calendar_days: daysBetween(request.received_on, pastEnd && openAt(request, period.end) ? period.end : (request.closed_on ?? period.end)),
    };
  };

  const byStatus: RetainerReport["requests"]["by_status"] = zero(STATUSES);
  if (pastEnd) byStatus.open_at_end = 0;
  const typeCounts = new Map<string, number>();
  for (const request of within) {
    const state = stateAt(request);
    byStatus[state] = (byStatus[state] ?? 0) + 1;
    typeCounts.set(request.type_id, (typeCounts.get(request.type_id) ?? 0) + 1);
  }
  const byType: RetainerReportTypeCount[] = [...typeCounts]
    .map(([type_id, count]) => {
      const type = typeById.get(type_id);
      return { type_id, seed_key: type?.seed_key ?? null, name: type?.name ?? null, count };
    })
    .sort(
      (a, b) =>
        (typeById.get(a.type_id)?.sort_order ?? 0) - (typeById.get(b.type_id)?.sort_order ?? 0) ||
        a.type_id.localeCompare(b.type_id),
    );

  const closed = within
    .filter((request) => closedIn(request, period.start, period.end))
    .map(view)
    .sort((a, b) => (b.closed_on ?? "").localeCompare(a.closed_on ?? "") || a.id.localeCompare(b.id));
  const open = within
    .filter((request) => openAt(request, period.end))
    .map(view)
    .sort((a, b) => a.received_on.localeCompare(b.received_on) || a.id.localeCompare(b.id));
  const closedDays = closed.reduce((sum, request) => sum + request.calendar_days, 0);

  const confirmed = input.facts.filter(isConfirmed);
  const byKind = zero(KINDS);
  for (const fact of confirmed) byKind[fact.kind] += 1;
  const changed: RetainerReportFact[] = confirmed
    .flatMap((fact) =>
      fact.decided_at
        ? [{ id: fact.id, kind: fact.kind, label: fact.label, confirmed_on: todayInMexicoCity(new Date(fact.decided_at)) }]
        : [],
    )
    .filter((fact) => inRange(fact.confirmed_on, period.start, period.end))
    .sort((a, b) => b.confirmed_on.localeCompare(a.confirmed_on) || a.id.localeCompare(b.id))
    .slice(0, MAX_LISTED);

  const upcoming: RetainerReportRadarItem[] = input.radarItems
    .flatMap((item) =>
      item.due_on !== null &&
      item.days_left !== null &&
      (item.state === "open" || item.state === "acknowledged") &&
      inRange(item.due_on, period.horizonStart, period.horizonEnd)
        ? [{ key: item.key, type: item.type, label: item.label, due_on: item.due_on, days_left: item.days_left, state: item.state }]
        : [],
    )
    .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.key.localeCompare(b.key))
    .slice(0, MAX_LISTED);

  const figures = toReportFigures(periodFigures(input.requests, period.start, period.end));
  const firstDay = firstRecordedDay(input.requests);
  const hasData = period.kind === "days" || (firstDay !== null && period.end >= firstDay);
  const comparison = period.previous
    ? compareWithPrevious(input, { start: period.start, end: period.end }, period.previous, figures, typeById, hasData, firstDay)
    : null;

  return {
    locale: input.locale,
    matter_name: input.matterName,
    period: {
      kind: period.kind,
      days: period.days,
      start: period.start,
      end: period.end,
      time_zone: REPORT_TIME_ZONE,
      has_data: hasData,
      quarter: period.quarter,
    },
    horizon: { start: period.horizonStart, end: period.horizonEnd },
    requests: {
      total: within.length,
      by_type: byType,
      by_status: byStatus,
      closed,
      open,
      closed_average_calendar_days: closed.length ? Math.round((closedDays / closed.length) * 10) / 10 : null,
    },
    profile: { confirmed_total: confirmed.length, by_kind: byKind, confirmed_in_period: changed },
    radar: { upcoming },
    figures,
    comparison,
    disclaimer: labels.disclaimer,
    scope_note: labels.scopeNote,
  };
}

/**
 * The quarter against the one before it, with plain numbers. Nothing is
 * compared when either quarter has fewer requests than the minimum or ended
 * before the retainer's first recorded request (no data is not zero). Only
 * results are compared, never effort.
 */
function compareWithPrevious(
  input: ReportInput,
  span: { start: string; end: string },
  previousQuarter: { year: number; number: 1 | 2 | 3 | 4; start: string; end: string },
  current: RetainerReport["figures"],
  typeById: Map<string, MatterRequestType>,
  hasData: boolean,
  firstDay: string | null,
): RetainerReportComparison {
  const previous = toReportFigures(periodFigures(input.requests, previousQuarter.start, previousQuarter.end));
  const previousHasData = firstDay !== null && previousQuarter.end >= firstDay;
  const compared =
    hasData && previousHasData && current.total >= MIN_REQUESTS_FOR_COMPARISON && previous.total >= MIN_REQUESTS_FOR_COMPARISON;
  const counts = (start: string, end: string) => {
    const map = new Map<string, number>();
    for (const request of input.requests)
      if (inPeriod(request, start, end)) map.set(request.type_id, (map.get(request.type_id) ?? 0) + 1);
    return map;
  };
  const now = counts(span.start, span.end);
  const before = counts(previousQuarter.start, previousQuarter.end);
  return {
    previous_period: previousQuarter,
    compared,
    previous_has_data: previousHasData,
    previous: compared ? previous : null,
    by_type: compared
      ? [...new Set([...now.keys(), ...before.keys()])]
          .map((type_id) => {
            const type = typeById.get(type_id);
            return {
              type_id,
              seed_key: type?.seed_key ?? null,
              name: type?.name ?? null,
              current: now.get(type_id) ?? 0,
              previous: before.get(type_id) ?? 0,
            };
          })
          .sort(
            (a, b) =>
              (typeById.get(a.type_id)?.sort_order ?? 0) - (typeById.get(b.type_id)?.sort_order ?? 0) ||
              a.type_id.localeCompare(b.type_id),
          )
      : [],
  };
}
