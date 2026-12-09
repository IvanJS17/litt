// The radar's switch for one iguala, with its titular.
//
// Turning it on names the person who turned it on as the titular: the ONLY
// account whose ContextLex MX connection reviews that iguala. Who may: the
// Responsable (matter owner) of the iguala, or a firm owner or admin who is
// also on its team; never a person in training; only when the firm's
// legal-sources switch is on and the client's giro and materias are filled in.
// Turning it on sets since = today (Mexico City): nothing before it is fetched
// back. A different person turning it on again becomes the new titular and the
// since_date stays, so no day goes unreviewed. Each on and off is audited
// (ids and dates, no text).

import { getOrgRole } from "../../lib/access";
import { recordAudit } from "../../lib/audit";
import { configuredLegalSources, CONTEXTLEX_SOURCE_ID, legalSourcesEnabledFor } from "../../lib/legalSources";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeMatterMember, refuseTrainee } from "../matters/matters.service";
import { mexicoCityDay } from "./lawAlerts.days";
import { dbSweepStore } from "./lawAlerts.store";
import {
  LAW_ALERT_FORBIDDEN_CODE,
  LAW_ALERT_PROFILE_MISSING_CODE,
  LAW_ALERT_SWITCH_OFF_CODE,
} from "./lawAlerts.sweepShared";

export const LAW_ALERT_NOT_A_RETAINER_CODE = "law_alert_not_a_retainer";
export const LAW_ALERTS_ENABLED_ACTION = "law_alerts.enabled";
export const LAW_ALERTS_DISABLED_ACTION = "law_alerts.disabled";

export type LawAlertActor = { userId: string; userEmail?: string | null; projectId: unknown; matterId: unknown };

export type LawAlertSettings = {
  matter_id: string;
  enabled: boolean;
  titular_user_id: string | null;
  enabled_at: string | null;
  since_date: string | null;
};

type SettingsRow = LawAlertSettings & { org_id: string };
const COLUMNS = "matter_id, org_id, enabled, titular_user_id, enabled_at, since_date";

const view = (row: SettingsRow): LawAlertSettings => ({
  matter_id: row.matter_id,
  enabled: row.enabled,
  titular_user_id: row.titular_user_id,
  enabled_at: row.enabled_at,
  since_date: row.since_date,
});

const OFF = (matterId: string): LawAlertSettings => ({
  matter_id: matterId,
  enabled: false,
  titular_user_id: null,
  enabled_at: null,
  since_date: null,
});

/** Whoever is on the iguala's team reads the switch; a person in training reads it too. */
export async function getLawAlertSettings(db: Db, actor: LawAlertActor): Promise<ServiceResult<LawAlertSettings>> {
  try {
    const access = await authorizeMatterMember(db, actor);
    if (!access.ok) return access;
    if (!access.data.isRetainer) return ok(OFF(access.data.matterId));
    const { data, error } = await db.from("matter_law_alert_settings").select(COLUMNS).eq("matter_id", access.data.matterId).maybeSingle();
    if (error) return internalFailure(error);
    return ok(data ? view(data as unknown as SettingsRow) : OFF(access.data.matterId));
  } catch (error) {
    return internalFailure(error);
  }
}

async function authorizeSwitch(db: Db, actor: LawAlertActor) {
  const access = await authorizeMatterMember(db, actor);
  if (!access.ok) return access;
  const trainee = await refuseTrainee(db, actor.userId, access.data);
  if (trainee) return trainee;
  const orgRole = await getOrgRole(actor.userId, access.data.organizationId, db);
  if (access.data.role !== "matter_owner" && orgRole !== "owner" && orgRole !== "admin")
    return failure("forbidden", "Only the Responsable of the iguala or a firm owner or admin on its team can switch the radar.", LAW_ALERT_FORBIDDEN_CODE);
  if (!access.data.isRetainer) return failure("conflict", "The matter is not a retainer.", LAW_ALERT_NOT_A_RETAINER_CODE);
  return access;
}

export async function enableLawAlerts(db: Db, actor: LawAlertActor, now: Date = new Date()): Promise<ServiceResult<LawAlertSettings>> {
  try {
    const access = await authorizeSwitch(db, actor);
    if (!access.ok) return access;
    const { matterId, organizationId, projectId } = access.data;
    const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
    if (!source || !(await legalSourcesEnabledFor(db, actor.userId, organizationId)))
      return failure("conflict", "The firm's legal-sources switch is off.", LAW_ALERT_SWITCH_OFF_CODE);
    const profile = (await dbSweepStore(db).profiles([matterId])).get(matterId) ?? null;
    if (!profile) return failure("conflict", "The client's giro and materias must be filled in first.", LAW_ALERT_PROFILE_MISSING_CODE);

    const { data: current, error: readError } = await db.from("matter_law_alert_settings").select(COLUMNS).eq("matter_id", matterId).maybeSingle();
    if (readError) return internalFailure(readError);
    const before = (current as unknown as SettingsRow | null) ?? null;
    if (before?.enabled && before.titular_user_id === actor.userId) return ok(view(before));

    const stamp = now.toISOString();
    const row = {
      matter_id: matterId,
      org_id: organizationId,
      enabled: true,
      titular_user_id: actor.userId,
      enabled_at: stamp,
      // Turned on again by another person while it is on: the days already covered stay covered.
      since_date: before?.enabled && before.since_date ? before.since_date : mexicoCityDay(now),
      updated_at: stamp,
    };
    const { data, error } = await db.from("matter_law_alert_settings").upsert(row, { onConflict: "matter_id" }).select(COLUMNS).single();
    if (error || !data) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: organizationId,
      action: LAW_ALERTS_ENABLED_ACTION,
      surface: "law_alerts",
      projectId,
      detail: {
        matter_id: matterId,
        titular_user_id: actor.userId,
        since_date: row.since_date,
        previous_titular_user_id: before?.enabled ? before.titular_user_id : null,
      },
    });
    return ok(view(data as unknown as SettingsRow));
  } catch (error) {
    return internalFailure(error);
  }
}

export async function disableLawAlerts(db: Db, actor: LawAlertActor, now: Date = new Date()): Promise<ServiceResult<LawAlertSettings>> {
  try {
    const access = await authorizeSwitch(db, actor);
    if (!access.ok) return access;
    const { matterId, organizationId, projectId } = access.data;
    const { data: current, error: readError } = await db.from("matter_law_alert_settings").select(COLUMNS).eq("matter_id", matterId).maybeSingle();
    if (readError) return internalFailure(readError);
    const before = (current as unknown as SettingsRow | null) ?? null;
    if (!before || !before.enabled) return ok(before ? view(before) : OFF(matterId));
    const { data, error } = await db
      .from("matter_law_alert_settings")
      .update({ enabled: false, updated_at: now.toISOString() })
      .eq("matter_id", matterId)
      .select(COLUMNS)
      .single();
    if (error || !data) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: organizationId,
      action: LAW_ALERTS_DISABLED_ACTION,
      surface: "law_alerts",
      projectId,
      detail: { matter_id: matterId, titular_user_id: before.titular_user_id },
    });
    return ok(view(data as unknown as SettingsRow));
  } catch (error) {
    return internalFailure(error);
  }
}
