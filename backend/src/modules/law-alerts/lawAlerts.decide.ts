// What a lawyer does with an alert: accept it («revisar») or dismiss it with a
// reason of 1 to 500 characters. An alert only moves forward, once (the
// database refuses anything else). Who may: the matter's owner or editor, never
// a person in training. Accepting or dismissing creates no request and sends no
// message to anyone. The audit event holds ids, never the notice.

import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember, refuseTrainee } from "../matters/matters.service";
import type { LawAlertActor } from "./lawAlerts.settings";
import {
  DECISION_REASON_MAX,
  LAW_ALERT_NOT_PENDING_CODE,
  LAW_ALERT_REASON_CODE,
  type AlertStatus,
} from "./lawAlerts.sweepShared";

export const LAW_ALERT_ACCEPTED_ACTION = "law_alerts.accepted";
export const LAW_ALERT_DISMISSED_ACTION = "law_alerts.dismissed";

export type DecideInput = LawAlertActor & { alertId: unknown; reason?: unknown };
export type DecidedAlert = { id: string; status: AlertStatus; decided_by: string; decided_at: string; decision_reason: string | null };

async function decide(db: Db, input: DecideInput, to: "accepted" | "dismissed"): Promise<ServiceResult<DecidedAlert>> {
  const { alertId } = input;
  if (typeof alertId !== "string" || !isUuid(alertId)) return failure("not_found", "Not found");
  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== "string") return failure("validation", "The reason must be text.", LAW_ALERT_REASON_CODE);
    reason = input.reason.trim() === "" ? null : input.reason.trim();
    if (reason !== null && [...reason].length > DECISION_REASON_MAX)
      return failure("validation", `The reason is at most ${DECISION_REASON_MAX} characters.`, LAW_ALERT_REASON_CODE);
  }
  if (to === "dismissed" && reason === null)
    return failure("validation", "Dismissing an alert needs a reason of 1 to 500 characters.", LAW_ALERT_REASON_CODE);
  try {
    const access = await authorizeMatterMember(db, { ...input, write: true });
    if (!access.ok) return access;
    const trainee = await refuseTrainee(db, input.userId, access.data);
    if (trainee) return trainee;
    const { data: found, error: readError } = await db
      .from("law_alerts")
      .select("id, status")
      .eq("id", alertId)
      .eq("matter_id", access.data.matterId)
      .maybeSingle();
    if (readError) return internalFailure(readError);
    if (!found) return failure("not_found", "Not found");
    const decidedAt = new Date().toISOString();
    const { data, error } = await db
      .from("law_alerts")
      .update({ status: to, decision_reason: reason, decided_by: input.userId, decided_at: decidedAt })
      .eq("id", alertId)
      .eq("status", "pending")
      .select("id, status, decided_by, decided_at, decision_reason");
    if (error) return internalFailure(error);
    const rows = (data ?? []) as unknown as DecidedAlert[];
    if (rows.length === 0) return failure("conflict", "The alert was already decided.", LAW_ALERT_NOT_PENDING_CODE);
    await recordAudit(db, {
      userId: input.userId,
      userEmail: input.userEmail ?? null,
      orgId: access.data.organizationId,
      action: to === "accepted" ? LAW_ALERT_ACCEPTED_ACTION : LAW_ALERT_DISMISSED_ACTION,
      surface: "law_alerts",
      projectId: access.data.projectId,
      detail: { matter_id: access.data.matterId, alert_id: alertId, reason_length: reason ? [...reason].length : 0 },
    });
    return ok(rows[0]);
  } catch (error) {
    return internalFailure(error);
  }
}

export const acceptLawAlert = (db: Db, input: DecideInput) => decide(db, { ...input, reason: input.reason }, "accepted");
export const dismissLawAlert = (db: Db, input: DecideInput) => decide(db, input, "dismissed");
