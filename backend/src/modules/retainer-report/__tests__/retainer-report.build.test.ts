import { describe, expect, it } from "vitest";
import type { MatterRequest, MatterRequestType, ProfileFact, RadarItem } from "@mike/contracts";
import { buildReport, type ReportInput } from "../retainer-report.build";
import { reportMarkdown } from "../retainer-report.docx";

const TODAY = "2026-11-17"; // period 2026-08-20 .. 2026-11-17, horizon .. 2027-02-15
const types: MatterRequestType[] = [
  { id: "t1", seed_key: "contracts_clients", name: null, sort_order: 10, archived: false, formative: false },
  { id: "t2", seed_key: null, name: "Poderes", sort_order: 20, archived: false, formative: false },
];
const request = (id: string, fields: Partial<MatterRequest> = {}): MatterRequest => ({
  id,
  matter_id: "m",
  type_id: "t1",
  title: `Solicitud ${id}`,
  complexity: "routine",
  status: "received",
  assignee_user_id: null,
  assignee_level: null,
  received_on: "2026-10-01",
  closed_on: null,
  version: 1,
  created_at: `${fields.received_on ?? "2026-10-01"}T12:00:00Z`,
  updated_at: "2026-10-01T00:00:00Z",
  round_count: 0,
  ...fields,
});
const fact = (id: string, fields: Partial<ProfileFact> = {}): ProfileFact =>
  ({
    id,
    matter_id: "m",
    kind: "date",
    label: `Dato ${id}`,
    data: {},
    status: "confirmed",
    stale_reason: null,
    effective_status: "confirmed",
    created_by: null,
    created_at: "2026-10-01T00:00:00Z",
    decided_by: null,
    decided_at: "2026-10-05T18:00:00Z",
    events: [],
    ...fields,
  }) as ProfileFact;
const item = (key: string, fields: Partial<RadarItem> = {}): RadarItem =>
  ({
    key,
    fact_id: "f",
    type: "expiry",
    label: `Item ${key}`,
    due_on: "2026-12-01",
    days_left: 14,
    bucket: "next_30",
    state: "open",
    ...fields,
  }) as RadarItem;
const keys = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keys)
    : value && typeof value === "object"
      ? Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)])
      : [];
const build = (fields: Partial<ReportInput> = {}) =>
  buildReport({ today: TODAY, days: 90, locale: "es-MX", matterName: "Iguala", requests: [], types, facts: [], radarItems: [], ...fields });

describe("requests of the report", () => {
  it("counts by type and state, and lists closed and open", () => {
    const report = build({
      requests: [
        request("a", { status: "closed", closed_on: "2026-10-11", round_count: 3, complexity: "complex", assignee_level: "senior", assignee_user_id: "u" }),
        request("b", { status: "closed", closed_on: "2026-10-04", round_count: 1, type_id: "t2" }),
        request("c", { status: "in_review", received_on: "2026-11-10" }),
        request("d", { status: "cancelled", closed_on: "2026-11-01" }),
      ],
    });
    expect(report.requests.total).toBe(4);
    expect(report.requests.by_type.map((t) => [t.type_id, t.count])).toEqual([["t1", 3], ["t2", 1]]);
    expect(report.requests.by_status).toMatchObject({ closed: 2, in_review: 1, cancelled: 1, received: 0 });
    expect(report.requests.closed.map((r) => [r.id, r.calendar_days])).toEqual([["a", 10], ["b", 3]]);
    expect(report.requests.closed_average_calendar_days).toBe(6.5);
    expect(report.requests.open.map((r) => [r.id, r.calendar_days])).toEqual([["c", 7]]);
    expect(report.requests.closed[1]).toMatchObject({ type_name: "Poderes", seed_key: null });
  });

  it("carries results only: no level, complexity, rounds or person, in any period", () => {
    const requests = [
      request("a", { assignee_level: "senior", assignee_user_id: "u1", complexity: "complex", round_count: 3, status: "closed", closed_on: "2026-10-11" }),
      request("b", { assignee_level: "junior", assignee_user_id: "u2" }),
    ];
    for (const report of [build({ requests }), build({ quarter: "last", requests: [...requests, request("p", { received_on: "2026-07-02" })] }), build({ quarter: "current", requests })]) {
      const text = JSON.stringify(report);
      expect(text).not.toMatch(/level|complexity|rounds|apprentice|junior|senior|partner|assignee|"u1"|"u2"/i);
      for (const key of keys(report)) expect(key).not.toMatch(/level|complex|round|assignee|person|people/i);
    }
  });

  it("has no average when nothing closed", () => {
    expect(build().requests).toMatchObject({ total: 0, closed: [], open: [], closed_average_calendar_days: null });
  });

  it("includes the first and last day of the period and leaves out what is outside it", () => {
    const report = build({
      requests: [
        request("first", { received_on: "2026-08-20", status: "closed", closed_on: "2026-08-20" }),
        request("lastday", { received_on: "2026-11-17" }),
        request("before", { received_on: "2026-08-01", status: "closed", closed_on: "2026-08-19" }),
        request("old-open", { received_on: "2026-06-01" }),
        request("old-closed-in", { received_on: "2026-06-01", status: "closed", closed_on: "2026-08-20" }),
        request("future", { received_on: "2026-11-18" }),
      ],
    });
    const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();
    expect(ids(report.requests.closed)).toEqual(["first", "old-closed-in"]);
    expect(ids(report.requests.open)).toEqual(["lastday", "old-open"]);
    expect(report.requests.total).toBe(4);
  });

  it("counts a request closed the day it was received as 0 calendar days", () => {
    const report = build({ requests: [request("z", { received_on: "2026-10-01", status: "closed", closed_on: "2026-10-01" })] });
    expect(report.requests.closed[0].calendar_days).toBe(0);
  });

  it("works for a 30 day period", () => {
    const report = build({
      days: 30,
      requests: [request("a", { received_on: "2026-10-01", status: "closed", closed_on: "2026-10-18" }), request("b", { status: "closed", received_on: "2026-10-01", closed_on: "2026-10-19" })],
    });
    expect(report.period).toMatchObject({ days: 30, start: "2026-10-19", end: TODAY });
    expect(report.requests.closed.map((r) => r.id)).toEqual(["b"]);
  });
});

describe("profile and radar of the report", () => {
  it("counts only confirmed, not stale facts", () => {
    const report = build({
      facts: [
        fact("ok"),
        fact("pending", { status: "pending" }),
        fact("rejected", { status: "rejected" }),
        fact("stale", { stale_reason: "text_changed" } as Partial<ProfileFact>),
        fact("old", { kind: "contract", decided_at: "2026-08-19T20:00:00Z" }),
        fact("edge", { decided_at: "2026-08-20T06:00:00Z" }),
        fact("late", { decided_at: "2026-11-18T05:59:00Z" }),
        fact("tomorrow", { decided_at: "2026-11-18T06:00:00Z" }),
        fact("nodate", { decided_at: null }),
      ],
    });
    expect(report.profile.confirmed_total).toBe(6);
    expect(report.profile.by_kind).toMatchObject({ date: 5, contract: 1 });
    // Mexico City days: "edge" is 00:00 of the first day, "late" 23:59 of the last, "tomorrow" is already the next day.
    expect(report.profile.confirmed_in_period.map((f) => [f.id, f.confirmed_on])).toEqual([
      ["late", "2026-11-17"],
      ["ok", "2026-10-05"],
      ["edge", "2026-08-20"],
    ]);
  });

  it("lists open and acknowledged dated items from today to N days ahead", () => {
    const report = build({
      radarItems: [
        item("today", { due_on: "2026-11-17", days_left: 0 }),
        item("last", { due_on: "2027-02-15", days_left: 90, state: "acknowledged" }),
        item("beyond", { due_on: "2027-02-16", days_left: 91 }),
        item("overdue", { due_on: "2026-11-16", days_left: -1 }),
        item("undated", { due_on: null, days_left: null }),
        item("dismissed", { state: "dismissed" }),
        item("done", { state: "done" }),
        item("soon", { due_on: "2026-11-20", days_left: 3 }),
      ],
    });
    expect(report.radar.upcoming.map((i) => i.key)).toEqual(["today", "soon", "last"]);
    expect(report.horizon).toEqual({ start: TODAY, end: "2027-02-15" });
  });
});

describe("what the report never says", () => {
  const report = build({
    requests: [request("a", { status: "closed", closed_on: "2026-10-11", round_count: 2 })],
    facts: [fact("ok")],
    radarItems: [item("k")],
  });
  it("has no field that mentions hours, time worked or an estimate", () => {
    for (const key of keys(report)) expect(key).not.toMatch(/hour|hora|minute|minuto|time_spent|duration|estimate|estimaci|rate|tarifa/i);
  });

  it("carries the planning-aid text and the scope note in both languages", () => {
    expect(report.disclaimer).toMatch(/^Ayuda de planeación\./);
    expect(report.scope_note).toBe(
      "Solo incluye los datos que el despacho confirmó en los documentos revisados; puede haber vencimientos que no aparezcan.",
    );
    const en = build({ locale: "en-US" });
    expect(en.disclaimer).toMatch(/^Planning aid\./);
    expect(en.scope_note).toBe(
      "It only includes the facts the firm confirmed in the documents it reviewed; some deadlines may not appear.",
    );
  });
});

describe("a past quarter says what was true on its last day", () => {
  // Received 2026-09-20, closed 2026-10-05: open on 30 September, closed afterwards.
  const late = request("late", { received_on: "2026-09-20", status: "closed", closed_on: "2026-10-05" });
  const done = request("done", { received_on: "2026-07-01", status: "closed", closed_on: "2026-07-03" });
  const cancelled = request("gone", { received_on: "2026-08-01", status: "cancelled", closed_on: "2026-08-02" });
  const requests = [late, done, cancelled];

  it("lists the request open at the end as open, with the days to the last day, not today's state", () => {
    const report = build({ quarter: "last", requests });
    expect(report.requests.open.map((r) => [r.id, r.status, r.calendar_days, r.closed_on])).toEqual([["late", "open_at_end", 10, "2026-10-05"]]);
    expect(report.requests.closed.map((r) => [r.id, r.status])).toEqual([["done", "closed"]]);
  });

  it("counts by state as of the last day, matching the figures", () => {
    const report = build({ quarter: "last", requests });
    expect(report.requests.by_status).toEqual({ received: 0, in_review: 0, with_client: 0, with_counterparty: 0, closed: 1, cancelled: 1, open_at_end: 1 });
    expect(report.requests.by_status.closed).toBe(report.figures.closed);
    expect(report.requests.by_status.open_at_end).toBe(report.figures.open_at_end);
  });

  it("keeps the current state in a period that ends today", () => {
    for (const fields of [{ days: 90 as const }, { quarter: "current" as const }]) {
      const report = build({ ...fields, requests: [request("o", { received_on: "2026-11-10", status: "with_client" })] });
      expect(report.requests.open.map((r) => [r.status, r.calendar_days])).toEqual([["with_client", 7]]);
      expect(report.requests.by_status).toMatchObject({ with_client: 1 });
      expect("open_at_end" in report.requests.by_status).toBe(false);
    }
  });

  it("writes the fixed words in the Word, in both languages, and never the later state or days", () => {
    const es = reportMarkdown(build({ quarter: "last", requests }));
    const en = reportMarkdown(build({ quarter: "last", requests, locale: "en-US" }));
    expect(es).toContain("| Solicitud late | Contratos con clientes | Abiertas al cierre del periodo | 2026-09-20 | 10 |");
    expect(es).toContain("| Abiertas al cierre del periodo | 1 |");
    expect(en).toContain("| Solicitud late | Contracts with clients | Open at the end of the period | 2026-09-20 | 10 |");
    expect(en).toContain("| Open at the end of the period | 1 |");
    expect(`${es}${en}`).not.toMatch(/Firmada o cerrada \| 2026-09-20|Signed or closed \| 2026-09-20/);
  });
});

describe("quarterly report", () => {
  const quarter = (fields: Partial<ReportInput> = {}) => build({ quarter: "last", ...fields });
  const q3 = [
    request("q3a", { received_on: "2026-07-01", status: "closed", closed_on: "2026-07-03", round_count: 1 }),
    request("q3b", { received_on: "2026-07-02", status: "closed", closed_on: "2026-07-06", round_count: 2, type_id: "t2" }),
    request("q3c", { received_on: "2026-07-10", status: "closed", closed_on: "2026-07-16" }),
    request("q3d", { received_on: "2026-07-10", status: "closed", closed_on: "2026-07-18", complexity: "complex" }),
    request("q3e", { received_on: "2026-09-20", status: "closed", closed_on: "2026-10-05" }),
    request("q3f", { received_on: "2026-09-25", status: "in_review" }),
  ];
  const q2 = [
    request("q2a", { received_on: "2026-04-01", status: "closed", closed_on: "2026-04-02" }),
    request("q2b", { received_on: "2026-04-02", status: "closed", closed_on: "2026-04-05" }),
    request("q2c", { received_on: "2026-04-10", status: "closed", closed_on: "2026-04-15" }),
    request("q2d", { received_on: "2026-05-01", status: "closed", closed_on: "2026-07-10", round_count: 4 }),
    request("q2e", { received_on: "2026-06-01", status: "closed", closed_on: "2026-06-20" }),
  ];

  it("covers the last calendar quarter and says which one it is", () => {
    const report = quarter({ requests: [...q2, ...q3] });
    expect(report.period).toMatchObject({
      kind: "quarter",
      days: 92,
      start: "2026-07-01",
      end: "2026-09-30",
      quarter: { year: 2026, number: 3, in_progress: false },
    });
    // The look-ahead is 90 days from today, whatever the period.
    expect(report.horizon).toEqual({ start: TODAY, end: "2027-02-15" });
    expect(build({ quarter: "current" }).period).toMatchObject({ start: "2026-10-01", end: TODAY, quarter: { number: 4, in_progress: true } });
  });

  it("answers what was open on its last day, not what is open today", () => {
    const report = quarter({ requests: [...q2, ...q3] });
    expect(report.requests.total).toBe(7);
    expect(report.requests.open.map((r) => r.id).sort()).toEqual(["q3e", "q3f"]);
    expect(report.requests.closed.map((r) => r.id).sort()).toEqual(["q2d", "q3a", "q3b", "q3c", "q3d"]);
    expect(report.figures).toMatchObject({ total: 7, received: 6, closed: 5, open_at_end: 2, median_calendar_days: 6, average_calendar_days: 18 });
  });

  it("compares with the previous quarter with plain numbers", () => {
    const report = quarter({ requests: [...q2, ...q3] });
    expect(report.comparison).toMatchObject({
      compared: true,
      previous_has_data: true,
      previous_period: { year: 2026, number: 2, start: "2026-04-01", end: "2026-06-30" },
    });
    expect(report.comparison?.previous).toMatchObject({ total: 5, received: 5, closed: 4, open_at_end: 1, median_calendar_days: 4, average_calendar_days: 7 });
    expect(report.comparison?.by_type.map((e) => [e.type_id, e.current, e.previous])).toEqual([["t1", 6, 5], ["t2", 1, 0]]);
  });

  it("does not compare, and gives no level, when a quarter has fewer than five requests", () => {
    const report = quarter({ requests: [...q2.slice(0, 3), ...q3] });
    expect(report.figures.total).toBe(6);
    expect(report.comparison).toMatchObject({ compared: false, previous: null, by_type: [] });
    const small = quarter({ requests: q3.slice(0, 4) });
    expect(small.figures.total).toBe(4);
    expect(small.comparison).toMatchObject({ compared: false, previous: null });
  });

  it("says no data, never zero, for a quarter before the first request recorded, and does not compare against it", () => {
    // First recorded: 2026-07-01 (q3a created and received that day); the second quarter is before it.
    const report = quarter({ requests: q3.slice(0, 5) });
    expect(report.period.has_data).toBe(true);
    expect(report.comparison).toMatchObject({ compared: false, previous_has_data: false, previous: null, by_type: [] });
    // A quarter that ended before anything was recorded has no data at all.
    const before = build({ quarter: "last", requests: [request("later", { received_on: "2026-10-05" })] });
    expect(before.period.has_data).toBe(false);
    expect(before.comparison).toMatchObject({ compared: false, previous_has_data: false });
    // No request at all: no data either, whatever the period.
    expect(build({ quarter: "last" }).period.has_data).toBe(false);
    // Rolling reports keep their wording for an empty period.
    expect(build({}).period.has_data).toBe(true);
  });

  it("takes the creation date as well as the received date as the first record", () => {
    const imported = request("old", { received_on: "2026-04-10", created_at: "2026-11-01T12:00:00Z", status: "closed", closed_on: "2026-04-12" });
    expect(build({ quarter: "last", requests: [imported] }).comparison?.previous_has_data).toBe(true);
    const typed = request("early", { received_on: "2026-08-01", created_at: "2026-03-01T12:00:00Z" });
    expect(build({ quarter: "last", requests: [typed] }).comparison?.previous_has_data).toBe(true);
  });

  it("compares only results of this matter, never effort", () => {
    const report = quarter({ requests: [...q2, ...q3] });
    expect(JSON.stringify(report.comparison)).not.toMatch(/level|apprentice|junior|senior|partner|assignee|complex|round/);
  });

  it("gives, for a rolling period, the same requests as the quarter that covers the same days", () => {
    const requests = [...q2, ...q3, request("jan", { received_on: "2026-01-15", status: "closed", closed_on: "2026-02-01" })];
    const rolling = buildReport({ today: "2026-03-31", days: 90, locale: "es-MX", matterName: "Iguala", requests, types, facts: [fact("ok")], radarItems: [item("k", { due_on: "2026-04-10", days_left: 10 })] });
    const quarterly = buildReport({ today: "2026-03-31", days: 90, quarter: "current", locale: "es-MX", matterName: "Iguala", requests, types, facts: [fact("ok")], radarItems: [item("k", { due_on: "2026-04-10", days_left: 10 })] });
    expect(quarterly.period).toMatchObject({ start: rolling.period.start, end: rolling.period.end, days: 90 });
    // The table by level is judged on its own rule, and is the same in both.
    expect(quarterly.requests).toEqual(rolling.requests);
    expect(quarterly.profile).toEqual(rolling.profile);
    expect(quarterly.radar).toEqual(rolling.radar);
    expect(quarterly.figures).toEqual(rolling.figures);
    expect(rolling.comparison).toBeNull();
  });

  it("carries the figures of the rolling report too, and no field that mentions hours or an estimate", () => {
    const report = quarter({ requests: [...q2, ...q3], facts: [fact("ok")], radarItems: [item("k")] });
    for (const key of [...keys(report), ...keys(build({ requests: q3 }))])
      expect(key).not.toMatch(/hour|hora|minute|minuto|time_spent|duration|estimate|estimaci|rate|tarifa|saving|ahorro|cost|money/i);
    expect(JSON.stringify(report)).not.toMatch(/hours|horas|estimaci/i);
  });
});
