import { describe, expect, it } from "vitest";
import type { MatterRequest } from "@mike/contracts";
import { medianOf, periodFigures } from "../retainer-report.figures";

const request = (id: string, fields: Partial<MatterRequest> = {}): MatterRequest => ({
  id,
  matter_id: "m",
  type_id: "t1",
  title: id,
  complexity: "routine",
  status: "received",
  assignee_user_id: null,
  assignee_level: null,
  received_on: "2026-07-01",
  closed_on: null,
  version: 1,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  round_count: 0,
  ...fields,
});

describe("median of calendar days", () => {
  it("is null without data, the middle value, or the mean of the two middle ones, to one decimal", () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf([7])).toBe(7);
    expect(medianOf([8, 2, 6, 4])).toBe(5);
    expect(medianOf([1, 2])).toBe(1.5);
    expect(medianOf([0, 0, 1, 1])).toBe(0.5);
  });
});

describe("figures of a period", () => {
  const start = "2026-07-01";
  const end = "2026-09-30";
  const requests = [
    request("a", { status: "closed", received_on: "2026-07-01", closed_on: "2026-07-03", round_count: 1 }),
    request("b", { status: "closed", received_on: "2026-07-02", closed_on: "2026-07-06", round_count: 2, complexity: "complex" }),
    request("c", { status: "closed", received_on: "2026-06-01", closed_on: "2026-07-10", round_count: 0 }),
    request("d", { received_on: "2026-09-25" }),
    request("e", { status: "closed", received_on: "2026-09-20", closed_on: "2026-10-05" }),
    request("old", { status: "closed", received_on: "2026-05-01", closed_on: "2026-06-30" }),
    request("future", { received_on: "2026-10-01" }),
  ];

  it("counts what was received, closed and still open at the last day of that period, not today's state", () => {
    const figures = periodFigures(requests, start, end);
    expect(figures).toMatchObject({ total: 5, received: 4, closed: 3, open_at_end: 2, rounds_total: 3 });
    expect(figures.by_complexity).toEqual({ routine: 4, standard: 0, complex: 1 });
  });

  it("gives the mean and the median of the days of the requests closed in it", () => {
    const figures = periodFigures(requests, start, end);
    expect(figures.average_calendar_days).toBe(15); // (2 + 4 + 39) / 3
    expect(figures.median_calendar_days).toBe(4);
  });

  it("has no days without a closed request, and gives the same figures for the same input", () => {
    const none = periodFigures([request("d")], start, end);
    expect(none).toMatchObject({ closed: 0, average_calendar_days: null, median_calendar_days: null });
    expect(periodFigures(requests, start, end)).toEqual(periodFigures([...requests].reverse(), start, end));
  });
});
