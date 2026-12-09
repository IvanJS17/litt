// The record of a run: one insert-only row (law_alert_runs) and one audit
// event, neither with a notice or a token.

import { randomUUID } from "node:crypto";
import { recordAudit } from "../../lib/audit";
import type { Db } from "../../lib/supabase";
import { CONTEXTLEX_SOURCE_ID } from "../../lib/legalSources";
import type { DofNoticeQuery, LawAlertFailureCode } from "./lawAlerts.shared";

export type LawAlertRun = {
  orgId: string;
  userId: string;
  startedAt: Date;
  query: DofNoticeQuery;
  noticesCount: number;
  failureCode: LawAlertFailureCode | null;
};

/** Writes the run. Returns its id, or null when the database refused (the caller must not go on as if it was recorded). */
export async function recordLawAlertRun(db: Db, run: LawAlertRun): Promise<string | null> {
  const id = randomUUID();
  const { error } = await db.from("law_alert_runs").insert({
      id,
      org_id: run.orgId,
      user_id: run.userId,
      source: CONTEXTLEX_SOURCE_ID,
      started_at: run.startedAt.toISOString(),
      finished_at: new Date().toISOString(),
      query_since: run.query.since,
      query_limit: run.query.limit,
      query_offset: run.query.offset,
      query_work: run.query.work,
      query_status: run.query.status,
      notices_count: run.noticesCount,
      outcome: run.failureCode ? "failed" : "ok",
      failure_code: run.failureCode,
    });
  if (error) return null;
  await recordAudit(db, {
    userId: run.userId,
    orgId: run.orgId,
    action: "law_alerts.run",
    status: run.failureCode ? "failed" : "completed",
    surface: "law_alerts",
    detail: {
      source: CONTEXTLEX_SOURCE_ID,
      outcome: run.failureCode ? "failed" : "ok",
      notices_count: run.noticesCount,
      failure_code: run.failureCode,
    },
  });
  return id;
}
