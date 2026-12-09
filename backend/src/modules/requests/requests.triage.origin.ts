/**
 * Where a request came from, as far as Donna's route is concerned: a request a direct rule of the
 * email intake made has no person behind it (docs/email-intake.md). Read from the request itself, so
 * no trigger has to remember to say it.
 */

import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

/**
 * Whether no person accepted the request: a direct rule delivered the email it was made from, or it was made
 * from a WhatsApp group the firm assigned (assigning the group is the acceptance, docs/whatsapp.md).
 */
export async function isDirectRuleRequest(db: Db, requestId: string): Promise<ServiceResult<boolean>> {
  const { data, error } = await db
    .from("email_intake_messages")
    .select("id")
    .eq("request_id", requestId)
    .eq("delivered_by_rule", true)
    .limit(1);
  if (error) return internalFailure(error);
  if (((data ?? []) as unknown[]).length > 0) return ok(true);
  const { data: viaGroup, error: groupError } = await db.from("whatsapp_messages").select("id").eq("request_id", requestId).eq("starts_request", true).limit(1);
  if (groupError) return internalFailure(groupError);
  return ok(((viaGroup ?? []) as unknown[]).length > 0);
}
