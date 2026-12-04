import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  inRange,
  MIN_REQUESTS_FOR_COMPARISON,
  parseLocale,
  parseNote,
  parsePanelQuarter,
  parsePeriod,
  parseReportPeriod,
  parseSentence,
  periodFor,
  previousQuarter,
  quarterOf,
  reportPeriodFor,
  todayInMexicoCity,
} from "../retainer-report.shared";

describe("report period", () => {
  it("is the last N calendar days ending today, both ends included", () => {
    expect(periodFor("2026-11-17", 90)).toEqual({
      days: 90,
      start: "2026-08-20",
      end: "2026-11-17",
      horizonStart: "2026-11-17",
      horizonEnd: "2027-02-15",
    });
    const p = periodFor("2026-11-17", 30);
    expect(daysBetween(p.start, p.end) + 1).toBe(30);
    expect(p.start).toBe("2026-10-19");
  });

  it("crosses a year change and a leap day", () => {
    expect(periodFor("2027-01-10", 30).start).toBe("2026-12-12");
    expect(periodFor("2028-03-10", 60).start).toBe("2028-01-11");
    expect(periodFor("2028-01-10", 60).horizonEnd).toBe("2028-03-10");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("follows the day in Mexico City, not UTC", () => {
    expect(todayInMexicoCity(new Date("2026-11-18T05:59:00Z"))).toBe("2026-11-17");
    expect(todayInMexicoCity(new Date("2026-11-18T06:00:00Z"))).toBe("2026-11-18");
  });

  it("includes both ends of a range", () => {
    expect(inRange("2026-08-20", "2026-08-20", "2026-11-17")).toBe(true);
    expect(inRange("2026-11-17", "2026-08-20", "2026-11-17")).toBe(true);
    expect(inRange("2026-08-19", "2026-08-20", "2026-11-17")).toBe(false);
    expect(inRange("2026-11-18", "2026-08-20", "2026-11-17")).toBe(false);
  });
});

describe("parsers", () => {
  it.each([["30d", 30], ["60d", 60], ["90d", 90]])("reads %s", (value, days) => expect(parsePeriod(value)).toBe(days));
  it.each([["90"], ["45d"], ["090d"], ["sent"], [90], [undefined], [null]])("refuses %j", (value) =>
    expect(parsePeriod(value)).toBeNull(),
  );
  it("reads the locale, defaulting to Spanish", () => {
    expect(parseLocale(undefined)).toBe("es-MX");
    expect(parseLocale("en-US")).toBe("en-US");
    expect(parseLocale("fr-FR")).toBeNull();
    expect(parseLocale(["es-MX"])).toBeNull();
  });
  it("reads an optional note", () => {
    expect(parseNote(undefined)).toEqual({ ok: true, note: null });
    expect(parseNote(null)).toEqual({ ok: true, note: null });
    expect(parseNote("  \n ")).toEqual({ ok: true, note: null });
    expect(parseNote(" enviado por correo ")).toEqual({ ok: true, note: "enviado por correo" });
    expect(parseNote("a".repeat(500))).toMatchObject({ ok: true });
    expect(parseNote("a".repeat(501))).toEqual({ ok: false });
    expect(parseNote(5)).toEqual({ ok: false });
  });
});

describe("calendar quarter", () => {
  it("finds the quarter of a date and the one before it", () => {
    expect(quarterOf("2026-11-17")).toEqual({ year: 2026, number: 4, start: "2026-10-01", end: "2026-12-31" });
    expect(quarterOf("2026-03-31")).toEqual({ year: 2026, number: 1, start: "2026-01-01", end: "2026-03-31" });
    expect(previousQuarter(quarterOf("2026-11-17"))).toEqual({ year: 2026, number: 3, start: "2026-07-01", end: "2026-09-30" });
    expect(previousQuarter(quarterOf("2027-01-05"))).toEqual({ year: 2026, number: 4, start: "2026-10-01", end: "2026-12-31" });
    expect(quarterOf("2028-02-29").end).toBe("2028-03-31");
  });

  it("is the last full quarter, or the one in progress up to today", () => {
    expect(reportPeriodFor("2026-11-17", { kind: "quarter", which: "last" })).toMatchObject({
      kind: "quarter",
      days: 92,
      start: "2026-07-01",
      end: "2026-09-30",
      horizonStart: "2026-11-17",
      horizonEnd: "2027-02-15",
      quarter: { year: 2026, number: 3, in_progress: false },
      previous: { year: 2026, number: 2, start: "2026-04-01", end: "2026-06-30" },
    });
    expect(reportPeriodFor("2026-11-17", { kind: "quarter", which: "current" })).toMatchObject({
      days: 48,
      start: "2026-10-01",
      end: "2026-11-17",
      quarter: { year: 2026, number: 4, in_progress: true },
      previous: { year: 2026, number: 3, start: "2026-07-01", end: "2026-09-30" },
    });
    expect(reportPeriodFor("2026-10-01", { kind: "quarter", which: "current" })).toMatchObject({ days: 1, end: "2026-10-01" });
    expect(reportPeriodFor("2028-04-10", { kind: "quarter", which: "last" })).toMatchObject({ days: 91, start: "2028-01-01", end: "2028-03-31" });
  });

  it("leaves a rolling period as it was", () => {
    expect(reportPeriodFor("2026-11-17", { kind: "days", days: 90 })).toMatchObject({
      kind: "days",
      days: 90,
      start: "2026-08-20",
      end: "2026-11-17",
      quarter: null,
      previous: null,
    });
  });

  it("reads the period of a route", () => {
    expect(parseReportPeriod("90d")).toEqual({ kind: "days", days: 90 });
    expect(parseReportPeriod("quarter")).toEqual({ kind: "quarter", which: "last" });
    expect(parseReportPeriod("current-quarter")).toEqual({ kind: "quarter", which: "current" });
    for (const bad of ["q3", "Quarter", "45d", "sent", undefined, null, 90]) expect(parseReportPeriod(bad)).toBeNull();
  });

  it("names the smallest number of requests that is compared as one constant", () => {
    expect(MIN_REQUESTS_FOR_COMPARISON).toBe(5);
  });
});

describe("the partner's free sentence", () => {
  it("is optional, trimmed and one paragraph", () => {
    expect(parseSentence(undefined)).toEqual({ ok: true, sentence: null });
    expect(parseSentence(null)).toEqual({ ok: true, sentence: null });
    expect(parseSentence("  \n ")).toEqual({ ok: true, sentence: null });
    expect(parseSentence("  Proponemos renovar\n en enero. ")).toEqual({ ok: true, sentence: "Proponemos renovar en enero." });
  });
  it("is at most 500 characters and must be text", () => {
    expect(parseSentence("a".repeat(500))).toMatchObject({ ok: true });
    expect(parseSentence("a".repeat(501))).toEqual({ ok: false });
    expect(parseSentence(5)).toEqual({ ok: false });
  });
});

describe("the quarter of a panel", () => {
  it("is the last full one when absent, the one in progress, or a named quarter that has begun", () => {
    expect(parsePanelQuarter(undefined, "2026-11-17")).toEqual({ kind: "last" });
    expect(parsePanelQuarter("current", "2026-11-17")).toEqual({ kind: "current" });
    expect(parsePanelQuarter("2026-Q3", "2026-11-17")).toEqual({ kind: "quarter", year: 2026, number: 3 });
    expect(parsePanelQuarter("2026-Q4", "2026-11-17")).toEqual({ kind: "quarter", year: 2026, number: 4 });
    expect(parsePanelQuarter("2026-Q4", "2026-10-01")).toEqual({ kind: "quarter", year: 2026, number: 4 });
  });
  it("refuses a quarter that has not begun and anything else", () => {
    for (const bad of ["2027-Q1", "2026-Q5", "2026-q3", "2026Q3", "last", "1999-Q4", "", ["2026-Q3"], 3, null])
      expect(parsePanelQuarter(bad, "2026-11-17"), JSON.stringify(bad)).toBeNull();
    expect(parsePanelQuarter("2026-Q4", "2026-09-30")).toBeNull();
  });
});
