// A member's monthly limit on jobs that run with the firm's model key.
//
// A job is one assistant answer in a conversation, one skill run, one
// playbook review run, one tabular run or one document summary. Each job start that runs on the
// firm's key calls `reserveFirmKeyJob` once, before anything is written or
// sent: the member's month is counted and checked in one database step
// (`public.reserve_firm_key_job`). A job on the person's own key or on the
// deployment's key never reaches it. Work is never moved to another key.

import type { UserApiKeys } from "./llm";
import { log } from "./log";
import { providerForModel } from "./llm/models";
import { configuredModelKeySource, getConfiguredModel, keySourceFor } from "./llm/registry";
import { monthWindow } from "./mexicoCityMonth";
import { keyProviderFor } from "./modelKeyProvider";
import { safeError } from "./safeError";
import type { Db } from "./supabase";

export const FIRM_KEY_LIMIT_CODE = "firm_key_monthly_limit";

export const FIRM_KEY_LIMIT_DETAIL =
  "Alcanzaste el límite mensual de trabajo con la llave del despacho. Se reanuda el día 1 del mes o cuando un administrador lo aumente.";

export const NOT_A_MEMBER_DETAIL = "You are no longer a member of this firm, so its key cannot be used.";

/**
 * A queued job refused by the monthly limit or because the person left the
 * firm: the same on every attempt, and its message is the sentence the person
 * reads.
 */
export class FirmKeyRefusedError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "FirmKeyRefusedError";
  }
}

// "workflow" is the stored value of firm_key_job_reservations.kind (an insert-only table): it keeps the name its rows were written with.
export type FirmKeyJobKind = "chat" | "workflow" | "playbook_review" | "tabular_run" | "document_summary";

export type FirmKeyJobReservation =
  | { ok: true }
  | { ok: false; status: 409; code: typeof FIRM_KEY_LIMIT_CODE; detail: string }
  | { ok: false; status: 403; code?: undefined; detail: string };

// The job references this process took a place for and has not given back: only
// those are asked to be given back, so a job on another key costs nothing. The
// oldest is forgotten past the cap (its place then simply stays counted).
const takenRefs = new Set<string>();
const TAKEN_REFS_MAX = 10_000;

/**
 * Give back the place a job took, because it failed before any model was
 * called: trying again after the failure is then counted once. `jobRef` is
 * the reference the place was taken under; a job that took none (another key,
 * a refusal) is left as it is. Never call it for a continuation, whose
 * reference is the one of a job that already ran. Call it in the process that
 * took the place. Never throws: a place that cannot be given back stays counted.
 */
export async function releaseFirmKeyJob(db: Db, args: { userId: string; jobRef: string }): Promise<void> {
  if (!takenRefs.delete(args.jobRef)) return;
  try {
    const { error } = await db.rpc("release_firm_key_job", { p_user_id: args.userId, p_job_ref: args.jobRef });
    if (error) throw error;
  } catch (error) {
    log.warn("firm-key", "could not give back a job's place", safeError(error));
  }
}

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
  // A person removed from the firm between the choice of key and this call: a
  // plain refusal. Any other failure stays an error.
  if (error && (error as { code?: string }).code === "42501" && /not a member of this firm/.test((error as { message?: string }).message ?? "")) {
    return { ok: false, status: 403, detail: NOT_A_MEMBER_DETAIL };
  }
  if (error) throw error;
  if (data === "ok") {
    takenRefs.add(args.jobRef);
    if (takenRefs.size > TAKEN_REFS_MAX) takenRefs.delete(takenRefs.values().next().value as string);
    return { ok: true };
  }
  if (data === "limit") return { ok: false, status: 409, code: FIRM_KEY_LIMIT_CODE, detail: FIRM_KEY_LIMIT_DETAIL };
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
 * Whether a call for `model` with this key bag sends the firm's key, decided by
 * the resolution the provider layer itself uses to choose the key it sends
 * (`keySourceFor`, `configuredModelKeySource`), so the two cannot disagree. A
 * model that authenticates on the operator's side and a person's own key or
 * the deployment's are not the firm's.
 */
export function modelRunsOnFirmKey(model: string, apiKeys: UserApiKeys): boolean {
  try {
    const provider = providerForModel(model);
    if (provider === "ollama") return false;
    if (provider === "openai-compatible") {
      const configured = getConfiguredModel(model);
      return !!configured && configuredModelKeySource(configured, apiKeys) === "org";
    }
    const keyProvider = keyProviderFor(provider, model);
    return !!keyProvider && keySourceFor(apiKeys, keyProvider) === "org";
  } catch {
    return false;
  }
}

/**
 * `reserveFirmKeyJob` for a job that runs `model` with this key bag: reserved
 * only when the call sends the firm's key; otherwise it goes ahead unreserved.
 */
export async function reserveIfModelOnFirmKey(
  db: Db,
  args: { orgId: string | null; userId: string; model: string; apiKeys: UserApiKeys; kind: FirmKeyJobKind; jobRef: string },
): Promise<FirmKeyJobReservation> {
  if (!args.orgId || !modelRunsOnFirmKey(args.model, args.apiKeys)) return { ok: true };
  return reserveFirmKeyJob(db, { orgId: args.orgId, userId: args.userId, kind: args.kind, jobRef: args.jobRef });
}
