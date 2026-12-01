// A member's monthly limit on jobs that run with the firm's model key.
//
// A job is one assistant answer in a conversation, one workflow run, one
// playbook review run or one tabular run. Each job start that runs on the
// firm's key calls `reserveFirmKeyJob` once, before anything is written or
// sent: the member's month is counted and checked in one database step
// (`public.reserve_firm_key_job`). A job on the person's own key or on the
// deployment's key never reaches it. Work is never moved to another key.

import type { UserApiKeys } from "./llm";
import { providerForModel } from "./llm/models";
import { monthWindow } from "./mexicoCityMonth";
import { keyProviderFor } from "./modelKeyProvider";
import type { Db } from "./supabase";

export const FIRM_KEY_LIMIT_CODE = "firm_key_monthly_limit";

export const FIRM_KEY_LIMIT_DETAIL =
  "Alcanzaste el límite mensual de trabajo con la clave del despacho. Se reanuda el día 1 del mes o cuando un administrador lo aumente.";

export type FirmKeyJobKind = "chat" | "workflow" | "playbook_review" | "tabular_run";

export type FirmKeyJobReservation =
  | { ok: true }
  | { ok: false; code: typeof FIRM_KEY_LIMIT_CODE; detail: string };

/** The firm a credential reference names (`org:<firmId>:...`), or null for any other key. */
export function firmOfCredentialRef(credentialRef: string | null | undefined): string | null {
  if (typeof credentialRef !== "string") return null;
  const [kind, orgId] = credentialRef.split(":");
  return kind === "org" && orgId ? orgId : null;
}

/**
 * Take the job's place in the member's month, or say the limit is reached. The
 * check and the count are one database step, so two jobs started together at
 * limit - 1 cannot both pass. A job already reserved (a retry, a continuation
 * of the same job) is never refused and never counted twice.
 *
 * A database failure, or an answer the function does not give, THROWS: the job
 * does not start, and nothing says the limit was reached when it was not.
 */
export async function reserveFirmKeyJob(
  db: Db,
  args: { orgId: string; userId: string; kind: FirmKeyJobKind; jobRef: string },
  now: Date = new Date(),
): Promise<FirmKeyJobReservation> {
  const month = monthWindow(now);
  const { data, error } = await db.rpc("reserve_firm_key_job", {
    p_org_id: args.orgId,
    p_user_id: args.userId,
    p_kind: args.kind,
    p_job_ref: args.jobRef,
    p_month_start: month.start,
    p_month_end: month.end,
  });
  if (error) throw error;
  if (data === "ok") return { ok: true };
  if (data === "limit") return { ok: false, code: FIRM_KEY_LIMIT_CODE, detail: FIRM_KEY_LIMIT_DETAIL };
  throw new Error("reserve_firm_key_job returned an unexpected answer");
}

/**
 * `reserveFirmKeyJob` for a job whose key is named by a credential reference:
 * only the firm's own key (`org:<firmId>:...`) is reserved; a person's own key,
 * the deployment's and an operator route pass without a reservation and are
 * never refused here.
 */
export async function reserveIfFirmKey(
  db: Db,
  args: { userId: string; credentialRef: string | null | undefined; kind: FirmKeyJobKind; jobRef: string },
): Promise<FirmKeyJobReservation> {
  const orgId = firmOfCredentialRef(args.credentialRef);
  if (!orgId) return { ok: true };
  return reserveFirmKeyJob(db, { orgId, userId: args.userId, kind: args.kind, jobRef: args.jobRef });
}

/**
 * Whether a call for `model` with this key bag sends the firm's key. The bag
 * (the effective keys of a person working in a firm) records whose key each
 * provider's entry is; a model that authenticates on the operator's side, a
 * person's own key and the deployment's are not the firm's.
 */
export function modelRunsOnFirmKey(model: string, apiKeys: UserApiKeys): boolean {
  let keyProvider;
  try {
    keyProvider = keyProviderFor(providerForModel(model), model);
  } catch {
    return false;
  }
  return !!keyProvider && apiKeys.keySources?.[keyProvider] === "org";
}
