/**
 * Pure: the partner's panel of one retainer (docs/retainer-panel.md), from the
 * requests of that one matter. No database, no clock (today is an argument), no
 * model; the same input always gives the same panel.
 *
 * It is the firm's own reading of the retainer, an input to pricing it by the
 * value it gives. It is not a performance review: it holds no name and no
 * title, and the level appears only as a bare count of the quarter shown.
 * Nothing here crosses level or person with days, rounds or any measure of
 * speed or effort, and no observation is about a level or a person.
 */

import type {
  MatterRequest,
  MatterRequestComplexity,
  MatterRequestType,
  RetainerPanel,
  RetainerPanelObservation,
  RetainerPanelQuarter,
  RetainerReportQuarterRef,
} from "@mike/contracts";
import { firstRecordedDay } from "./retainer-report.build";
import { closedIn, inPeriod, periodFigures, toReportFigures } from "./retainer-report.figures";
import { MIN_REQUESTS_FOR_COMPARISON, previousQuarter, quarterOf, REPORT_TIME_ZONE } from "./retainer-report.shared";

/** A change of at least this share, from a quarter with enough requests, is worth a sentence. */
export const OBSERVATION_MIN_CHANGE = 0.4;
/** A routine type with at least this many requests in the quarter repeats enough to be a candidate for self-service. */
export const REPEATED_TYPE_MIN = 5;
/** Quarters in the series. */
export const SERIES_QUARTERS = 4;

const COMPLEXITIES: readonly MatterRequestComplexity[] = ["routine", "standard", "complex"];

export type PanelSelection = { kind: "last" } | { kind: "current" } | { kind: "quarter"; year: number; number: 1 | 2 | 3 | 4 };

export type PanelInput = {
  /** Today in America/Mexico_City (YYYY-MM-DD). */
  today: string;
  matterName: string | null;
  requests: readonly MatterRequest[];
  types: readonly MatterRequestType[];
  /** Confirmed, not stale facts of the profile today. */
  confirmedFacts: number;
  /** Radar items with a date in the next 90 days that are open or acknowledged. */
  upcoming: number;
  /** The quarter the detail is about; the last full one by default. */
  select?: PanelSelection;
  /** The retainer's cap of requests per quarter in force, if it has one. */
  cap?: number | null;
  /** The reader is the matter owner, who may change the cap. */
  canSetCap?: boolean;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

function selectedQuarter(today: string, select: PanelSelection): RetainerReportQuarterRef {
  const current = quarterOf(today);
  if (select.kind === "current") return current;
  if (select.kind === "quarter") return quarterOf(`${select.year}-${pad2((select.number - 1) * 3 + 1)}-01`);
  return previousQuarter(current);
}

/** Percentage change from `from` to `to` is at least the minimum, from a base that is not zero. */
const changed = (from: number, to: number) => from > 0 && Math.abs(to - from) / from >= OBSERVATION_MIN_CHANGE;

export function buildPanel(input: PanelInput): RetainerPanel {
  const { today, requests } = input;
  const typeById = new Map(input.types.map((type) => [type.id, type]));
  const firstDay = firstRecordedDay(requests);
  const current = quarterOf(today);
  const chosen = selectedQuarter(today, input.select ?? { kind: "last" });

  const describe = (ref: RetainerReportQuarterRef): RetainerPanelQuarter => ({
    ...ref,
    in_progress: ref.start === current.start,
    has_data: firstDay !== null && ref.end >= firstDay,
  });
  /** The last day counted: today for the quarter in progress. */
  const lastDay = (quarter: RetainerPanelQuarter) => (quarter.in_progress ? today : quarter.end);

  let ref = chosen;
  const refs: RetainerReportQuarterRef[] = [ref];
  for (let n = 1; n < SERIES_QUARTERS; n++) refs.unshift((ref = previousQuarter(ref)));

  const series = refs.map((entry) => {
    const quarter = describe(entry);
    return {
      quarter,
      figures: quarter.has_data ? toReportFigures(periodFigures(requests, quarter.start, lastDay(quarter))) : null,
    };
  });

  const quarter = describe(chosen);
  const start = quarter.start;
  const end = lastDay(quarter);
  const within = requests.filter((request) => inPeriod(request, start, end));
  const closed = within.filter((request) => closedIn(request, start, end));
  const full = quarter.has_data ? periodFigures(requests, start, end) : null;
  const enough = full !== null && full.total >= MIN_REQUESTS_FOR_COMPARISON;

  const named = (type_id: string) => {
    const type = typeById.get(type_id);
    return { type_id, seed_key: type?.seed_key ?? null, name: type?.name ?? null };
  };
  const byOrder = <T extends { type_id: string }>(a: T, b: T) =>
    (typeById.get(a.type_id)?.sort_order ?? 0) - (typeById.get(b.type_id)?.sort_order ?? 0) || a.type_id.localeCompare(b.type_id);
  const tally = (list: readonly MatterRequest[], weight: (request: MatterRequest) => number = () => 1) => {
    const map = new Map<string, number>();
    for (const request of list) map.set(request.type_id, (map.get(request.type_id) ?? 0) + weight(request));
    return map;
  };

  const byType = full ? [...tally(within)].map(([type_id, count]) => ({ ...named(type_id), count })).sort(byOrder) : [];
  const roundsByType = full
    ? [...tally(closed, (request) => request.round_count)].map(([type_id, rounds]) => ({ ...named(type_id), rounds })).sort(byOrder)
    : [];
  const routineByType = tally(within.filter((request) => request.complexity === "routine"));
  const repeated = [...routineByType]
    .filter(([, count]) => count >= REPEATED_TYPE_MIN)
    .map(([type_id, count]) => ({ ...named(type_id), count }))
    .sort(byOrder);

  let by_level: RetainerPanel["selected"]["by_level"] = null;
  if (enough) {
    by_level = { apprentice: 0, junior: 0, senior: 0, partner: 0, unassigned: 0 };
    for (const request of within) by_level[request.assignee_level ?? "unassigned"] += 1;
  }

  // Observations compare the quarter shown with the one before it, only from the
  // retainer's totals, by type and by complexity, and only between full quarters
  // that each hold enough requests.
  const observations: RetainerPanelObservation[] = [];
  const before = describe(previousQuarter(chosen));
  const prior = before.has_data ? periodFigures(requests, before.start, before.end) : null;
  if (!quarter.in_progress && full && prior && enough && prior.total >= MIN_REQUESTS_FOR_COMPARISON) {
    const direction = (from: number, to: number) => (to > from ? ("up" as const) : ("down" as const));
    if (changed(prior.received, full.received))
      observations.push({ kind: "received", direction: direction(prior.received, full.received), from: prior.received, to: full.received });
    const [was, now] = [prior.median_calendar_days, full.median_calendar_days];
    if (was !== null && now !== null && changed(was, now))
      observations.push({ kind: "median_days", direction: direction(was, now), from: was, to: now });
    const beforeByType = tally(requests.filter((request) => inPeriod(request, before.start, before.end)));
    const nowByType = tally(within);
    const typeIds = [...new Set([...beforeByType.keys(), ...nowByType.keys()])]
      .map((type_id) => ({ type_id }))
      .sort(byOrder)
      .map((entry) => entry.type_id);
    for (const type_id of typeIds) {
      const [from, to] = [beforeByType.get(type_id) ?? 0, nowByType.get(type_id) ?? 0];
      if (from >= MIN_REQUESTS_FOR_COMPARISON && changed(from, to))
        observations.push({ kind: "type", direction: direction(from, to), from, to, ...named(type_id) });
    }
    for (const complexity of COMPLEXITIES) {
      const [from, to] = [prior.by_complexity[complexity], full.by_complexity[complexity]];
      if (from >= MIN_REQUESTS_FOR_COMPARISON && changed(from, to))
        observations.push({ kind: "complexity", direction: direction(from, to), from, to, complexity });
    }
  }

  return {
    matter_name: input.matterName,
    time_zone: REPORT_TIME_ZONE,
    series,
    selected: {
      quarter,
      figures: full ? toReportFigures(full) : null,
      by_type: byType,
      by_complexity: full ? full.by_complexity : null,
      rounds_total: full ? full.rounds_total : null,
      rounds_by_type: roundsByType,
      by_level,
      repeated_routine_types: full ? repeated : [],
    },
    watch: { confirmed_facts: input.confirmedFacts, upcoming_90_days: input.upcoming },
    cap: { included_requests: input.cap ?? null, used_requests: full ? full.received : null, can_set: input.canSetCap ?? false },
    observations,
    min_requests: MIN_REQUESTS_FOR_COMPARISON,
  };
}
