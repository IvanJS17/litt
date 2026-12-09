import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ jobs: [] as Record<string, unknown>[] }));
vi.mock("../../../lib/dbq/enqueue", () => ({
  enqueueDbJob: vi.fn(async (_db: unknown, input: Record<string, unknown>) => {
    queue.jobs.push(input);
    return { id: "job", deduped: false };
  }),
}));

import type { DbJob } from "../../../lib/dbq/types";
import type { Db } from "../../../lib/supabase";
import { addCalendarDays, isCalendarDay, mexicoCityDay, sweepHourReached } from "../lawAlerts.days";
import { enqueueDueLawAlertSweeps, handleLawAlertSweep, lawAlertSweepDedupeKey } from "../lawAlerts.schedule";

function fakeDb(tables: { settings: { org_id: string }[]; sweeps: { org_id: string; sweep_day: string }[] }) {
  return {
    from: (name: string) => {
      const filters: Record<string, unknown> = {};
      const self: Record<string, unknown> = {
        select: () => self,
        eq: (column: string, value: unknown) => ((filters[column] = value), self),
        in: (column: string, value: unknown) => ((filters[column] = value), self),
        limit: () => self,
        then: (resolve: (value: unknown) => unknown) => {
          const rows = name === "matter_law_alert_settings" ? tables.settings : tables.sweeps.filter((s) => s.sweep_day === filters.sweep_day);
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return self;
    },
  } as unknown as Db;
}

beforeEach(() => (queue.jobs.length = 0));

describe("Mexico City days", () => {
  it("is 08:00 in Mexico City (UTC-6, no daylight saving) from 14:00 UTC", () => {
    expect(sweepHourReached(new Date("2026-12-10T13:59:00Z"))).toBe(false);
    expect(sweepHourReached(new Date("2026-12-10T14:00:00Z"))).toBe(true);
  });
  it("names the day in Mexico City, not in UTC", () => {
    expect(mexicoCityDay(new Date("2026-12-10T03:00:00Z"))).toBe("2026-12-09");
    expect(mexicoCityDay(new Date("2026-12-10T06:00:00Z"))).toBe("2026-12-10");
  });
  it("does arithmetic on calendar days and refuses an impossible one", () => {
    expect(addCalendarDays("2026-12-01", -1)).toBe("2026-11-30");
    expect(isCalendarDay("2026-02-31")).toBe(false);
    expect(isCalendarDay("2026-12-31")).toBe(true);
  });
});

describe("the timer's tick", () => {
  const settings = [{ org_id: "o1" }, { org_id: "o1" }, { org_id: "o2" }, { org_id: "o3" }];
  const noon = new Date("2026-12-10T18:00:00Z");

  it("queues nothing before 08:00 in Mexico City", async () => {
    expect(await enqueueDueLawAlertSweeps(fakeDb({ settings, sweeps: [] }), new Date("2026-12-10T13:00:00Z"))).toBe(0);
    expect(queue.jobs).toEqual([]);
  });

  it("queues one job per firm with a radar on, deduped per firm and day", async () => {
    expect(await enqueueDueLawAlertSweeps(fakeDb({ settings, sweeps: [] }), noon)).toBe(3);
    expect(queue.jobs.map((j) => j.dedupeKey)).toEqual(["law_alerts.sweep:o1:2026-12-10", "law_alerts.sweep:o2:2026-12-10", "law_alerts.sweep:o3:2026-12-10"]);
    expect(queue.jobs[0]).toMatchObject({ kind: "law_alerts.sweep", payload: { orgId: "o1", day: "2026-12-10" }, maxAttempts: 2 });
    expect(lawAlertSweepDedupeKey("o1", "2026-12-10")).toBe(queue.jobs[0].dedupeKey);
  });

  it("does not queue a firm that was already swept today", async () => {
    const sweeps = [{ org_id: "o2", sweep_day: "2026-12-10" }, { org_id: "o1", sweep_day: "2026-12-09" }];
    expect(await enqueueDueLawAlertSweeps(fakeDb({ settings, sweeps }), noon)).toBe(2);
    expect(queue.jobs.map((j) => (j.payload as { orgId: string }).orgId)).toEqual(["o1", "o3"]);
  });

  it("does nothing when no radar is on", async () => {
    expect(await enqueueDueLawAlertSweeps(fakeDb({ settings: [], sweeps: [] }), noon)).toBe(0);
  });
});

describe("the job", () => {
  it("skips a job with no firm and reports only counts", async () => {
    expect(await handleLawAlertSweep({} as Db, { payload: {} } as unknown as DbJob)).toEqual({ skipped: "no_org" });
  });
});
