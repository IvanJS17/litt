/**
 * Where a request came from, as far as Donna's route is concerned: a request a direct rule of the
 * email intake made has no person behind it (docs/email-intake.md). Read from the request itself, so
 * no trigger has to remember to say it.
 */

import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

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
