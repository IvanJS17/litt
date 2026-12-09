// When the sweep runs: the worker's timer asks every few minutes; from 08:00
// America/Mexico_City each firm with a radar on and no sweep recorded today
// gets ONE db_jobs job for the day (dedupeKey org + day). The job is
// idempotent, so a repeat can never duplicate an alert.

import { enqueueDbJob } from "../../lib/dbq/enqueue";
import type { DbJob } from "../../lib/dbq/types";
import type { Db } from "../../lib/supabase";
import { isCalendarDay, mexicoCityDay, sweepHourReached } from "./lawAlerts.days";
import { runLawAlertSweep, type SweepDeps } from "./lawAlerts.sweep";

export const LAW_ALERT_SWEEP_JOB = "law_alerts.sweep";
export const LAW_ALERT_SWEEP_TICK_MS = 15 * 60 * 1000;

export const lawAlertSweepDedupeKey = (orgId: string, day: string) => `${LAW_ALERT_SWEEP_JOB}:${orgId}:${day}`;

/** Queues today's sweep of each firm that has a radar on and has not been swept today. Returns how many it asked for. */
export async function enqueueDueLawAlertSweeps(db: Db, now: Date = new Date()): Promise<number> {
  if (!sweepHourReached(now)) return 0;
  const day = mexicoCityDay(now);
  const settings = await db.from("matter_law_alert_settings").select("org_id").eq("enabled", true).limit(5000);
  if (settings.error) throw new Error("law-alerts schedule: read settings failed", { cause: settings.error });
  const orgs = [...new Set(((settings.data ?? []) as unknown as { org_id: string }[]).map((row) => row.org_id))];
  if (orgs.length === 0) return 0;
  const swept = await db.from("law_alert_sweeps").select("org_id").eq("sweep_day", day).in("org_id", orgs);
  if (swept.error) throw new Error("law-alerts schedule: read sweeps failed", { cause: swept.error });
  const done = new Set(((swept.data ?? []) as unknown as { org_id: string }[]).map((row) => row.org_id));
  let queued = 0;
  for (const orgId of orgs) {
    if (done.has(orgId)) continue;
    await enqueueDbJob(db, {
      kind: LAW_ALERT_SWEEP_JOB,
      payload: { orgId, day },
      dedupeKey: lawAlertSweepDedupeKey(orgId, day),
      maxAttempts: 2,
    });
    queued += 1;
  }
  return queued;
}

/** The db_jobs handler: counts only in the result, never a notice. */
export async function handleLawAlertSweep(db: Db, job: DbJob, deps: SweepDeps = {}): Promise<Record<string, unknown>> {
  const orgId = typeof job.payload.orgId === "string" ? job.payload.orgId : null;
  if (!orgId) return { skipped: "no_org" };
  const day = isCalendarDay(job.payload.day) ? job.payload.day : undefined;
  const summary = await runLawAlertSweep(db, orgId, { ...deps, ...(day ? { day } : {}) });
  const count = (status: string) => summary.titulars.filter((titular) => titular.status === status).length;
  return { day: summary.day, titulars: summary.titulars.length, ok: count("ok"), failed: count("failed"), paused: count("paused") };
}
