// What the screen says about an iguala's radar: never «sin cambios» unless a
// review really ran and came back. A read for the caller who has ALREADY
// authorized the matter (the screen's route, slice N4); it does no access check
// of its own.
//
//   off           the radar is off
//   needs_profile it is on but the client has no giro or no materias: it does not run
//   paused        the titular is no longer a member or is in training: «pausado: sin cuenta que lo revise»
//   unreviewed    the titular's latest sweep failed: «Sin revisar desde {fecha}», with why
//   waiting       on, and no review has covered it yet (none ran, or the latest finished before it was turned on): no claim either way
//   ok            the latest sweep of the titular came back

import type { LegalSourceFailure } from "@mike/contracts";
import type { Db } from "../../lib/supabase";
import { dbSweepStore } from "./lawAlerts.store";
import { sweepFailureLabel, type SweepFailureCode } from "./lawAlerts.sweepShared";

export type LawAlertState = "off" | "needs_profile" | "paused" | "unreviewed" | "waiting" | "ok";

export type LawAlertStatus = {
  matter_id: string;
  state: LawAlertState;
  titular_user_id: string | null;
  enabled_at: string | null;
  since_date: string | null;
  /** The day of the last sweep that came back; null when none has. */
  last_ok_day: string | null;
  /** «Sin revisar desde»: the last good day, or the day the radar was turned on when there was none. */
  unreviewed_since: string | null;
  last_failure: { code: SweepFailureCode; label: LegalSourceFailure; day: string } | null;
  paused_reason: "no_account_to_review" | null;
};

type Latest = { sweep_day: string; finished_at: string; outcome: "ok" | "failed"; failure_code: SweepFailureCode | null };

export async function lawAlertStatusFor(db: Db, matterId: string): Promise<LawAlertStatus> {
  const base: LawAlertStatus = {
    matter_id: matterId, state: "off", titular_user_id: null, enabled_at: null, since_date: null,
    last_ok_day: null, unreviewed_since: null, last_failure: null, paused_reason: null,
  };
  const { data, error } = await db
    .from("matter_law_alert_settings")
    .select("org_id, enabled, titular_user_id, enabled_at, since_date")
    .eq("matter_id", matterId)
    .maybeSingle();
  if (error) throw new Error("law-alerts status: read settings failed", { cause: error });
  const row = data as unknown as {
    org_id: string; enabled: boolean; titular_user_id: string | null; enabled_at: string | null; since_date: string | null;
  } | null;
  if (!row || !row.enabled || !row.titular_user_id) return base;
  const on = { ...base, titular_user_id: row.titular_user_id, enabled_at: row.enabled_at, since_date: row.since_date };
  const store = dbSweepStore(db);

  if (!(await store.profiles([matterId])).get(matterId)) return { ...on, state: "needs_profile" };
  if ((await store.standing(row.org_id, [row.titular_user_id])).get(row.titular_user_id) !== "ok")
    return { ...on, state: "paused", paused_reason: "no_account_to_review" };

  const sweeps = await db
    .from("law_alert_sweeps")
    .select("sweep_day, finished_at, outcome, failure_code")
    .eq("org_id", row.org_id)
    .eq("user_id", row.titular_user_id)
    .order("started_at", { ascending: false })
    .limit(1);
  if (sweeps.error) throw new Error("law-alerts status: read sweeps failed", { cause: sweeps.error });
  const latest = ((sweeps.data ?? []) as unknown as Latest[])[0] ?? null;
  const lastOk = await store.lastOkDay(row.org_id, row.titular_user_id);
  // A review that finished before this iguala was turned on did not cover it: no claim either way.
  if (!latest || (row.enabled_at !== null && new Date(latest.finished_at) < new Date(row.enabled_at))) return { ...on, state: "waiting" };
  if (latest.outcome === "ok") return { ...on, state: "ok", last_ok_day: lastOk };
  const code = latest.failure_code ?? "service_down";
  return {
    ...on,
    state: "unreviewed",
    last_ok_day: lastOk,
    unreviewed_since: lastOk ?? row.since_date,
    last_failure: { code, label: sweepFailureLabel(code), day: latest.sweep_day },
  };
}
