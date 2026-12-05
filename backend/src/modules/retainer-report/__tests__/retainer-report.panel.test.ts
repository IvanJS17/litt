import { describe, expect, it } from "vitest";
import type { MatterRequest, MatterRequestType } from "@mike/contracts";
import { buildPanel, type PanelInput } from "../retainer-report.panel";
import { MIN_REQUESTS_FOR_COMPARISON } from "../retainer-report.shared";

const TODAY = "2026-11-17"; // the last full quarter is the third of 2026
const types: MatterRequestType[] = [
  { id: "t1", seed_key: "contracts_clients", name: null, sort_order: 10, archived: false, formative: false },
  { id: "t2", seed_key: null, name: "Poderes", sort_order: 20, archived: false, formative: false },
];
let counter = 0;
const request = (fields: Partial<MatterRequest> = {}): MatterRequest => {
  counter += 1;
  const received_on = fields.received_on ?? "2026-08-01";
  return {
    id: `r${String(counter).padStart(4, "0")}`,
    matter_id: "m",
    type_id: "t1",
    title: `Titulo privado ${counter}`,
    complexity: "routine",
    status: "received",
    assignee_user_id: null,
    assignee_level: null,
    received_on,
    closed_on: null,
    version: 1,
    created_at: `${received_on}T12:00:00Z`,
    updated_at: `${received_on}T12:00:00Z`,
    round_count: 0,
    ...fields,
  };
};
const many = (count: number, fields: Partial<MatterRequest> = {}) => Array.from({ length: count }, () => request(fields));
/** `count` requests received in a quarter, each closed `days` days later. */
const closedIn = (count: number, received_on: string, days: number, fields: Partial<MatterRequest> = {}) =>
  many(count, { received_on, status: "closed", closed_on: new Date(Date.parse(`${received_on}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10), ...fields });

const panel = (fields: Partial<PanelInput> = {}) =>
  buildPanel({ today: TODAY, matterName: "Iguala", requests: [], types, confirmedFacts: 3, upcoming: 2, ...fields });

const keys = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keys)
    : value && typeof value === "object"
      ? Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)])
      : [];

describe("series", () => {
  it("is the four quarters that end at the selected one, oldest first, with this retainer's figures", () => {
    const requests = [...closedIn(6, "2026-04-05", 3), ...closedIn(5, "2026-07-05", 9), ...closedIn(1, "2026-01-10", 2)];
    const result = panel({ requests });
    expect(result.series.map((entry) => [entry.quarter.year, entry.quarter.number])).toEqual([[2025, 4], [2026, 1], [2026, 2], [2026, 3]]);
    expect(result.selected.quarter).toMatchObject({ year: 2026, number: 3, in_progress: false });
    expect(result.series.map((entry) => entry.figures?.received)).toEqual([undefined, 1, 6, 5]);
    expect(result.series[3].figures).toMatchObject({ total: 5, closed: 5, median_calendar_days: 9, average_calendar_days: 9 });
  });

  it("says no data, never zero, for a quarter before the first request recorded", () => {
    const result = panel({ requests: closedIn(6, "2026-04-05", 3) });
    expect(result.series[0]).toMatchObject({ quarter: { year: 2025, number: 4, has_data: false }, figures: null });
    expect(result.series[1]).toMatchObject({ quarter: { year: 2026, number: 1, has_data: false }, figures: null });
    expect(result.series[2].quarter.has_data).toBe(true);
    // A quarter with data and no requests is a real zero.
    expect(result.series[3].figures).toMatchObject({ total: 0, closed: 0, median_calendar_days: null });
    expect(panel().selected).toMatchObject({ figures: null, by_complexity: null, rounds_total: null, by_level: null });
    expect(panel().selected.quarter.has_data).toBe(false);
  });

  it("gives the same medians as the firm's counts: calendar days from received to closed, the middle one, to one decimal", () => {
    const requests = [
      request({ received_on: "2026-07-01", status: "closed", closed_on: "2026-07-02" }),
      request({ received_on: "2026-07-01", status: "closed", closed_on: "2026-07-03" }),
      request({ received_on: "2026-07-01", status: "closed", closed_on: "2026-07-10" }),
      request({ received_on: "2026-07-01", status: "closed", closed_on: "2026-07-20" }),
      request({ received_on: "2026-07-01", status: "cancelled", closed_on: "2026-07-05" }),
    ];
    expect(panel({ requests }).selected.figures).toMatchObject({ closed: 4, median_calendar_days: 5.5, average_calendar_days: 7.8 });
  });
});

describe("the selected quarter", () => {
  const requests = [
    ...closedIn(4, "2026-07-05", 2, { complexity: "routine", round_count: 1 }),
    ...closedIn(2, "2026-07-06", 3, { complexity: "complex", type_id: "t2", round_count: 3, assignee_level: "senior", assignee_user_id: "u1" }),
    ...many(1, { received_on: "2026-09-01", complexity: "standard", assignee_level: "junior", assignee_user_id: "u2" }),
  ];

  it("counts by type and by complexity and sums the rounds of the closed, by type", () => {
    const { selected } = panel({ requests });
    expect(selected.by_type.map((entry) => [entry.type_id, entry.count])).toEqual([["t1", 5], ["t2", 2]]);
    expect(selected.by_complexity).toEqual({ routine: 4, standard: 1, complex: 2 });
    expect(selected.rounds_total).toBe(10);
    expect(selected.rounds_by_type.map((entry) => [entry.type_id, entry.rounds])).toEqual([["t1", 4], ["t2", 6]]);
  });

  it("shows the counts by level of the quarter only, apart from every day and round figure", () => {
    const { selected } = panel({ requests });
    expect(selected.by_level).toEqual({ apprentice: 0, junior: 1, senior: 2, partner: 0, unassigned: 4 });
    // Each level is a bare number: nothing about days, rounds, a person or a title sits next to it.
    expect(JSON.stringify(selected.by_level)).not.toMatch(/day|round|median|average|user|name|title/i);
  });

  it("lists routine types that repeat at least five times in the quarter", () => {
    expect(panel({ requests }).selected.repeated_routine_types).toEqual([]);
    const repeated = [...requests, ...many(1, { received_on: "2026-07-20" })];
    expect(panel({ requests: repeated }).selected.repeated_routine_types).toEqual([{ type_id: "t1", seed_key: "contracts_clients", name: null, count: 5 }]);
  });

  it("with fewer requests than the minimum shows the numbers, no levels and no comparison", () => {
    const few = [...closedIn(MIN_REQUESTS_FOR_COMPARISON - 1, "2026-07-05", 2, { assignee_level: "senior", assignee_user_id: "u1" }), ...closedIn(10, "2026-04-05", 20)];
    const result = panel({ requests: few });
    expect(result.selected.figures).toMatchObject({ total: 4, received: 4 });
    expect(result.selected.by_level).toBeNull();
    expect(result.selected.by_complexity).toEqual({ routine: 4, standard: 0, complex: 0 });
    expect(result.observations).toEqual([]);
    expect(result.min_requests).toBe(5);
  });

  it("counts the quarter in progress up to today, and never compares it", () => {
    const current = [...closedIn(6, "2026-10-05", 2), ...closedIn(10, "2026-07-05", 2)];
    const result = panel({ requests: current, select: { kind: "current" } });
    expect(result.selected.quarter).toMatchObject({ year: 2026, number: 4, in_progress: true });
    expect(result.selected.figures).toMatchObject({ total: 6 });
    expect(result.observations).toEqual([]);
    expect(result.series.at(-1)?.quarter.in_progress).toBe(true);
  });

  it("can be any past quarter", () => {
    const result = panel({ requests: closedIn(6, "2026-04-05", 3), select: { kind: "quarter", year: 2026, number: 2 } });
    expect(result.selected.quarter).toMatchObject({ year: 2026, number: 2 });
    expect(result.series.map((entry) => entry.quarter.number)).toEqual([3, 4, 1, 2]);
  });
});

describe("observations", () => {
  const previous = (count: number, days: number, fields: Partial<MatterRequest> = {}) => closedIn(count, "2026-04-05", days, fields);
  const current = (count: number, days: number, fields: Partial<MatterRequest> = {}) => closedIn(count, "2026-07-05", days, fields);

  it("states a change of at least 40 % in requests received and in median days to close, with the two numbers", () => {
    const result = panel({ requests: [...previous(14, 3), ...current(6, 9)] });
    expect(result.observations).toEqual([
      { kind: "received", direction: "down", from: 14, to: 6 },
      { kind: "median_days", direction: "up", from: 3, to: 9 },
      expect.objectContaining({ kind: "type", direction: "down", type_id: "t1", from: 14, to: 6 }),
      expect.objectContaining({ kind: "complexity", direction: "down", complexity: "routine", from: 14, to: 6 }),
    ]);
  });

  it("says nothing for a smaller change, or when the previous quarter holds fewer than five requests", () => {
    expect(panel({ requests: [...previous(10, 3), ...current(7, 3)] }).observations).toEqual([]);
    expect(panel({ requests: [...previous(4, 3), ...current(9, 3)] }).observations).toEqual([]);
    expect(panel({ requests: [...previous(10, 3), ...current(4, 3)] }).observations).toEqual([]);
  });

  it("never speaks of level or person, and keeps the figures of each type apart", () => {
    const requests = [
      ...previous(8, 3, { assignee_level: "junior", assignee_user_id: "u1" }),
      ...previous(5, 3, { type_id: "t2" }),
      ...current(4, 3, { assignee_level: "junior", assignee_user_id: "u1" }),
      ...current(5, 3, { type_id: "t2" }),
    ];
    const result = panel({ requests });
    const text = JSON.stringify(result.observations);
    expect(text).not.toMatch(/level|junior|senior|apprentice|partner|user|assignee|person/i);
    expect(result.observations.filter((entry) => entry.kind === "type").map((entry) => entry.type_id)).toEqual(["t1"]);
  });
});

describe("what the panel never carries", () => {
  const requests = [
    ...closedIn(6, "2026-04-05", 3, { assignee_level: "senior", assignee_user_id: "u1", round_count: 2 }),
    ...closedIn(6, "2026-07-05", 9, { assignee_level: "senior", assignee_user_id: "u2", round_count: 2 }),
  ];

  it("has no title, name, person, hours or estimate, and is the same for the same data in any order", () => {
    const result = panel({ requests });
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/Titulo privado|"u1"|"u2"|assignee|user_id/);
    for (const key of keys(result)) expect(key).not.toMatch(/hour|hora|minute|minuto|estimate|estimaci|duration|rate|tarifa|saving|ahorro|cost|money|person|people|name_of|user|title|rank/i);
    expect(panel({ requests: [...requests].reverse() })).toEqual(result);
  });

  it("puts no level next to a number of days, rounds or any speed, anywhere in the panel", () => {
    const result = panel({ requests });
    const walk = (value: unknown, path: string[]): void => {
      if (Array.isArray(value)) return value.forEach((inner, index) => walk(inner, [...path, String(index)]));
      if (!value || typeof value !== "object") return;
      const own = Object.keys(value);
      const levels = /^(apprentice|junior|senior|partner|unassigned)$/;
      if (own.some((key) => levels.test(key))) expect(own.every((key) => levels.test(key)), path.join(".")).toBe(true);
      for (const [key, inner] of Object.entries(value)) walk(inner, [...path, key]);
    };
    walk(result, []);
    expect(result.selected.by_level).not.toBeNull();
    expect(Object.keys(result.series[3])).toEqual(["quarter", "figures"]);
  });
});

describe("the cap of the retainer", () => {
  it("is absent and not settable by default, so a retainer without a cap compares only with its own history", () => {
    expect(panel({ requests: closedIn(6, "2026-08-05", 3) }).cap).toEqual({ included_requests: null, used_requests: 6, can_set: false });
  });

  it("passes the cap in force and counts the requests the quarter shown has received against it", () => {
    const requests = [...closedIn(6, "2026-08-05", 3), ...closedIn(4, "2026-04-05", 3)];
    expect(panel({ requests, cap: 40, canSetCap: true }).cap).toEqual({ included_requests: 40, used_requests: 6, can_set: true });
    expect(panel({ requests, cap: 40, select: { kind: "quarter", year: 2026, number: 2 } }).cap).toEqual({ included_requests: 40, used_requests: 4, can_set: false });
  });

  it("says no data, not zero, for a quarter before the first request, and adds nothing to the other figures", () => {
    const requests = closedIn(6, "2026-08-05", 3);
    expect(panel({ requests, cap: 40, select: { kind: "quarter", year: 2025, number: 4 } }).cap.used_requests).toBeNull();
    const { cap: _with, ...withCap } = panel({ requests, cap: 40, canSetCap: true });
    const { cap: _without, ...without } = panel({ requests });
    expect(withCap).toEqual(without);
  });
});
