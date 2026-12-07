/**
 * Requests a direct rule of the email intake made (docs/email-intake.md) have no
 * person behind them: Donna reads them only on the firm's «Modelo de Donna» and the
 * firm's own key. When the firm has neither, the request exists all the same and
 * Donna does not work on it: nothing is sent to any model, and the card says why.
 * There is no other model or key to fall back to (AGENTS.md rule 7).
 */

import { DONNA_MODEL_REQUIRED_CODE } from "../../lib/firmModelDefaults";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { resolveTriageRoute, type TriageDeps } from "./requests.triage.run";

export type DonnaNotRunReason = "donna_model_missing" | "donna_key_missing";

/** Why the firm's route cannot run, as the reason the screen words. */
export const notRunReason = (code: string | undefined): DonnaNotRunReason =>
  code === DONNA_MODEL_REQUIRED_CODE ? "donna_model_missing" : "donna_key_missing";

/** Whether a direct rule delivered the email this request was made from (no person accepted it). */
export async function isDirectRuleRequest(db: Db, requestId: string): Promise<ServiceResult<boolean>> {
  const { data, error } = await db
    .from("email_intake_messages")
    .select("id")
    .eq("request_id", requestId)
    .eq("delivered_by_rule", true)
    .limit(1);
  if (error) return internalFailure(error);
  return ok(((data ?? []) as unknown[]).length > 0);
}

/** Whether the firm's Donna route is ready now: null when it is, the reason when it is not. */
export async function channelGap(
  db: Db,
  args: { userId: string; orgId: string },
  deps: TriageDeps = {},
): Promise<ServiceResult<DonnaNotRunReason | null>> {
  const routed = await resolveTriageRoute(db, { ...args, projectId: "", matterId: "", requestId: "", trigger: "manual", channel: true }, deps);
  if (routed.ok) return ok(null);
  if (routed.kind === "error") return routed;
  return ok(notRunReason(routed.code));
}
