/**
 * The optional cap of a retainer: how many requests per quarter it includes
 * (1 to 500). A firm figure for pricing the retainer by the value it gives, so
 * it is read only by the panel (owner or editor) and never by the report the
 * client receives. Only the matter owner sets it. It is not a membership,
 * access or sharing change, and no firm-wide setting: it changes what nobody can
 * reach, so the route does not ask for the second factor (the matter owner is
 * already signed in; the change is one insert-only event and one audit record).
 *
 * The cap in force is the newest row of `matter_retainer_cap_events`; there is
 * no column to update, so no change can be made without its event.
 */

import type { RetainerCapResult } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeReportWriter, type ReportActor } from "./retainer-report.read";
import { INVALID_REPORT_CODE, isRecord } from "./retainer-report.shared";

export const MIN_CAP = 1;
export const MAX_CAP = 500;
export const MATTER_OWNER_REQUIRED_CODE = "matter_owner_required";

/** The cap in force for a matter: null when it never had one or it was cleared. A read failure throws. */
export async function readRetainerCap(db: Db, matterId: string): Promise<number | null> {
  const { data, error } = await db
    .from("matter_retainer_cap_events")
    .select("included_requests")
    .eq("matter_id", matterId)
    .order("seq", { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as { included_requests: number | null }[])[0];
  return row?.included_requests ?? null;
}

/** A whole number from 1 to 500, or null to clear. Anything else, an absent field included, is refused. */
function parseCap(body: unknown): { ok: true; cap: number | null } | { ok: false } {
  if (!isRecord(body) || !("included_requests" in body)) return { ok: false };
  const value = body.included_requests;
  if (value === null) return { ok: true, cap: null };
  if (typeof value === "number" && Number.isInteger(value) && value >= MIN_CAP && value <= MAX_CAP) return { ok: true, cap: value };
  return { ok: false };
}

export async function setRetainerCap(
  db: Db,
  actor: ReportActor & { body: unknown },
): Promise<ServiceResult<RetainerCapResult>> {
  try {
    const access = await authorizeReportWriter(db, actor);
    if (!access.ok) return access;
    if (access.data.role !== "matter_owner")
      return failure("forbidden", "Only the matter owner sets the cap of a retainer.", MATTER_OWNER_REQUIRED_CODE);
    const parsed = parseCap(actor.body);
    if (!parsed.ok)
      return failure("validation", "included_requests must be a whole number from 1 to 500, or null.", INVALID_REPORT_CODE);

    const previous = await readRetainerCap(db, access.data.matterId);
    if (previous === parsed.cap) return ok({ included_requests: parsed.cap, previous_requests: previous, changed: false });

    const { error } = await db.from("matter_retainer_cap_events").insert({
      matter_id: access.data.matterId,
      included_requests: parsed.cap,
      previous_requests: previous,
      actor_user_id: actor.userId,
    });
    if (error) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: access.data.organizationId,
      action: "matter.retainer_cap_changed",
      surface: "matter",
      projectId: access.data.projectId,
      detail: { matter_id: access.data.matterId },
    });
    return ok({ included_requests: parsed.cap, previous_requests: previous, changed: true });
  } catch (error) {
    return internalFailure(error);
  }
}
