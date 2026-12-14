/**
 * A code of the second factor works once (docs/client-accounts.md). The step it matched is recorded per account
 * (`client_account_totp_uses`, insert-only, unique per account and step); a step that was used, or one lower than the last used,
 * is refused, so an older code still inside the window cannot be used after a newer one. The unique row decides a race: of two
 * requests with the same code only one inserts. THROWS on a failed read or write.
 */
import type { Db } from "../../lib/supabase";

/** Records the step for the account and says whether this was its first use (and later than every step used before). */
export async function claimTotpStep(db: Db, accountId: string, step: number): Promise<boolean> {
  const last = await db.from("client_account_totp_uses").select("step").eq("account_id", accountId).order("step", { ascending: false }).limit(1);
  if (last.error) throw new Error("Client totp use read failed", { cause: last.error });
  const used = (last.data as { step: number | string }[] | null)?.[0];
  if (used && step <= Number(used.step)) return false;
  const { error } = await db.from("client_account_totp_uses").insert({ account_id: accountId, step });
  if (error) {
    if ((error as { code?: string }).code === "23505") return false;
    throw new Error("Client totp use write failed", { cause: error });
  }
  return true;
}
