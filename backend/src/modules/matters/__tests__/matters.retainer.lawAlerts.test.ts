import { describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";

// Taking the iguala mark off a matter turns its «Cambios de ley» radar off in
// the same step, audited, so no switch is left on for a matter that is not one.

vi.mock("../../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/access")>()),
  checkProjectAccess: vi.fn(async () => ({ ok: true, isCreator: false, orgRole: "member", projectRole: "editor", project: { id: PROJECT } })),
}));

import { setMatterRetainer } from "../matters.retainer";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const PROJECT = id(2);
const MATTER = id(3);
const OWNER = id(4);
const OTHER = id(5);

function world(enabled = true) {
  const tables: Record<string, Row[]> = {
    org_members: [{ org_id: ORG, user_id: OWNER, role: "member" }],
    workspaces: [{ id: id(6), organization_id: ORG }],
    matters: [
      { id: MATTER, project_id: PROJECT, workspace_id: id(6), is_retainer: true, visibility: "private" },
      { id: OTHER, project_id: PROJECT, workspace_id: id(6), is_retainer: true, visibility: "private" },
    ],
    matter_memberships: [{ matter_id: MATTER, user_id: OWNER, role: "matter_owner", status: "active" }],
    matter_requests: [],
    training_stages: [],
    training_pupils: [],
    matter_law_alert_settings: [
      { matter_id: MATTER, org_id: ORG, enabled, titular_user_id: OWNER, enabled_at: "2026-12-09T14:00:00Z", since_date: "2026-12-09" },
      { matter_id: OTHER, org_id: ORG, enabled: true, titular_user_id: OWNER, enabled_at: "2026-12-09T14:00:00Z", since_date: "2026-12-09" },
    ],
    audit_events: [],
  };
  return { tables, db: memoryDb(tables).db as unknown as Db };
}
const input = { userId: OWNER, projectId: PROJECT, matterId: MATTER, isRetainer: false };

describe("unmarking a retainer", () => {
  it("turns that iguala's law-alert radar off in the same step, and audits it", async () => {
    const { db, tables } = world();
    const result = await setMatterRetainer(db, input);
    expect(result.ok).toBe(true);
    expect(tables.matter_law_alert_settings.find((row) => row.matter_id === MATTER)).toMatchObject({ enabled: false });
    // another iguala's radar is not touched
    expect(tables.matter_law_alert_settings.find((row) => row.matter_id === OTHER)).toMatchObject({ enabled: true });
    const audit = tables.audit_events.map((row) => row.action);
    expect(audit).toContain("law_alerts.disabled");
    expect(audit).toContain("matter.retainer_unmarked");
    expect(tables.audit_events.find((row) => row.action === "law_alerts.disabled")?.detail).toMatchObject({ matter_id: MATTER, reason: "retainer_unmarked" });
  });

  it("does nothing to the radar when it was already off, or when the mark is put on", async () => {
    const off = world(false);
    expect((await setMatterRetainer(off.db, input)).ok).toBe(true);
    expect(off.tables.audit_events.map((row) => row.action)).not.toContain("law_alerts.disabled");
    const on = world();
    expect((await setMatterRetainer(on.db, { ...input, isRetainer: true })).ok).toBe(true);
    expect(on.tables.matter_law_alert_settings.find((row) => row.matter_id === MATTER)).toMatchObject({ enabled: true });
  });

  it("keeps the mark, and the radar, when the matter already has requests", async () => {
    const { db, tables } = world();
    tables.matter_requests.push({ id: id(9), matter_id: MATTER });
    const result = await setMatterRetainer(db, input);
    expect(result.ok).toBe(false);
    expect(tables.matter_law_alert_settings.find((row) => row.matter_id === MATTER)).toMatchObject({ enabled: true });
  });
});
