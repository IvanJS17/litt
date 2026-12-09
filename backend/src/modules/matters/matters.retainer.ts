/**
 * The retainer mark of a matter. A retainer matter ("iguala") is the one kind
 * of matter that takes requests; any other matter is untouched by that
 * feature. Only an active `matter_owner` changes the mark, and a matter that
 * already holds requests cannot lose it (its requests would have no home).
 */

import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeMatterMember, refuseTrainee } from "./matters.access";

export const RETAINER_HAS_REQUESTS_CODE = "retainer_has_requests";
export const MATTER_NOT_PRIVATE_CODE = "matter_not_private";

export type MatterRetainerState = { matter_id: string; is_retainer: boolean };

export async function setMatterRetainer(
  db: Db,
  input: {
    userId: string;
    userEmail?: string | null;
    projectId: unknown;
    matterId: unknown;
    isRetainer: unknown;
  },
): Promise<ServiceResult<MatterRetainerState>> {
  if (typeof input.isRetainer !== "boolean")
    return failure("validation", "is_retainer must be true or false.");
  const access = await authorizeMatterMember(db, input);
  if (!access.ok) return access;
  if (access.data.role !== "matter_owner")
    return failure("forbidden", "Only the matter owner can mark a retainer.", "matter_owner_required");
  if (input.isRetainer && !access.data.isPrivate)
    return failure("conflict", "Only a private matter can be a retainer.", MATTER_NOT_PRIVATE_CODE);
  try {
    const trainee = await refuseTrainee(db, input.userId, access.data);
    if (trainee) return trainee;
    if (!input.isRetainer) {
      const { data: held, error: heldError } = await db
        .from("matter_requests")
        .select("id")
        .eq("matter_id", access.data.matterId)
        .limit(1);
      if (heldError) return internalFailure(heldError);
      if ((held ?? []).length > 0)
        return failure(
          "conflict",
          "The matter already has requests.",
          RETAINER_HAS_REQUESTS_CODE,
        );
    }
    // The «Cambios de ley» radar belongs to an iguala: it goes off in this same step, before the mark
    // (its table refuses a row for a matter that is not a private retainer), and is audited.
    if (!input.isRetainer) await turnLawAlertsOff(db, access.data, input);
    const { error } = await db
      .from("matters")
      .update({ is_retainer: input.isRetainer })
      .eq("id", access.data.matterId)
      .eq("project_id", access.data.projectId);
    if (error) return internalFailure(error);
    await recordAudit(db, {
      userId: input.userId,
      userEmail: input.userEmail ?? null,
      orgId: access.data.organizationId,
      action: input.isRetainer ? "matter.retainer_marked" : "matter.retainer_unmarked",
      surface: "matter",
      projectId: access.data.projectId,
      detail: { matter_id: access.data.matterId },
    });
    return ok({ matter_id: access.data.matterId, is_retainer: input.isRetainer });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Turns the matter's law-alert radar off when it is on. A failed read or write throws. */
async function turnLawAlertsOff(
  db: Db,
  matter: { matterId: string; projectId: string; organizationId: string },
  input: { userId: string; userEmail?: string | null },
): Promise<void> {
  const { data, error } = await db
    .from("matter_law_alert_settings")
    .select("enabled, titular_user_id")
    .eq("matter_id", matter.matterId)
    .maybeSingle();
  if (error) throw new Error("retainer unmark: read law-alert settings failed", { cause: error });
  const row = data as unknown as { enabled: boolean; titular_user_id: string | null } | null;
  if (!row?.enabled) return;
  const { error: updateError } = await db
    .from("matter_law_alert_settings")
    .update({ enabled: false, updated_at: new Date().toISOString() })
    .eq("matter_id", matter.matterId);
  if (updateError) throw new Error("retainer unmark: turn law alerts off failed", { cause: updateError });
  await recordAudit(db, {
    userId: input.userId,
    userEmail: input.userEmail ?? null,
    orgId: matter.organizationId,
    action: "law_alerts.disabled",
    surface: "law_alerts",
    projectId: matter.projectId,
    detail: { matter_id: matter.matterId, titular_user_id: row.titular_user_id, reason: "retainer_unmarked" },
  });
}
