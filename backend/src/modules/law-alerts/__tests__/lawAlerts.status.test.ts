import { describe, expect, it } from "vitest";
import type { Db } from "../../../lib/supabase";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import { lawAlertStatusFor } from "../lawAlerts.status";

// What the screen says about an iguala, read from rows: never «ok» for an iguala
// that no review has covered.

const ORG = "org-1";
const ANA = "ana";
const M1 = "m1";

function world(over: { enabledAt?: string; sweeps?: Row[]; retainer?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    org_members: [{ org_id: ORG, user_id: ANA, role: "member" }],
    training_stages: [],
    training_pupils: [],
    matters: [{ id: M1, project_id: "p1", workspace_id: "w1", is_retainer: over.retainer ?? true, visibility: "private" }],
    matter_client_line_of_business: [{ matter_id: M1, giro: "distribución", materias: ["fiscal"] }],
    matter_law_alert_settings: [
      { matter_id: M1, org_id: ORG, enabled: true, titular_user_id: ANA, enabled_at: over.enabledAt ?? "2026-12-09T14:00:00Z", since_date: "2026-12-09" },
    ],
    law_alert_sweeps: over.sweeps ?? [],
  };
  return memoryDb(tables).db as unknown as Db;
}
const sweep = (over: Row = {}): Row => ({
  org_id: ORG, user_id: ANA, sweep_day: "2026-12-09", started_at: "2026-12-09T14:00:00Z", finished_at: "2026-12-09T14:00:30Z",
  query_since: "2026-12-08", pages: 1, notices_count: 0, matters_count: 1, outcome: "ok", failure_code: null, ...over,
});

describe("lawAlertStatusFor", () => {
  it("is ok when a review that came back ran after the radar was turned on", async () => {
    const status = await lawAlertStatusFor(world({ enabledAt: "2026-12-09T13:00:00Z", sweeps: [sweep()] }), M1);
    expect(status).toMatchObject({ state: "ok", last_ok_day: "2026-12-09" });
  });

  it("is waiting, not ok, for an iguala turned on after the day's sweep finished", async () => {
    const status = await lawAlertStatusFor(world({ enabledAt: "2026-12-09T20:00:00Z", sweeps: [sweep()] }), M1);
    expect(status.state).toBe("waiting");
  });

  it("is waiting, not unreviewed, when the latest failed sweep ran before the iguala was turned on: it did not cover it", async () => {
    const failed = sweep({ outcome: "failed", failure_code: "quota" });
    const status = await lawAlertStatusFor(world({ enabledAt: "2026-12-09T20:00:00Z", sweeps: [failed] }), M1);
    expect(status).toMatchObject({ state: "waiting", last_failure: null });
  });

  it("still says «sin revisar» for a failure that came after the radar was turned on", async () => {
    const failed = sweep({ outcome: "failed", failure_code: "internal" });
    const status = await lawAlertStatusFor(world({ enabledAt: "2026-12-09T13:00:00Z", sweeps: [failed] }), M1);
    expect(status).toMatchObject({ state: "unreviewed", last_failure: { code: "internal", label: "failed" } });
  });
});
