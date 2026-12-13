// The firm's switch «Cuentas de cliente» (docs/client-accounts.md). OFF until an owner or admin turns it on. The
// switch in force is the newest row of `org_client_accounts_events` (insert-only): there is no column to change
// without leaving the record of the change. Nothing is cached: asked of the database on every use.
import type { Db } from "./supabase";

export type ClientAccountsSwitchEvent = {
  organization_id: string;
  enabled: boolean;
  actor_user_id: string | null;
  created_at: string;
};

/** Whether the firm has client accounts on now. A firm with no record has it OFF. THROWS on a failed read, so a caller that treats an exception as «off» fails closed. */
export async function isClientAccountsEnabled(db: Db, orgId: string): Promise<boolean> {
  const { data, error } = await db
    .from("org_client_accounts_events")
    .select("enabled")
    .eq("organization_id", orgId)
    .order("seq", { ascending: false })
    .limit(1);
  if (error) throw new Error("Client accounts switch read failed", { cause: error });
  const row = (data as { enabled?: boolean }[] | null)?.[0];
  return row?.enabled === true;
}

/** Records one change of the switch. THROWS on a failed write: the record is written before anything answers success. */
export async function recordClientAccountsSwitch(
  db: Db,
  input: { orgId: string; enabled: boolean; actorId: string },
): Promise<void> {
  const { error } = await db
    .from("org_client_accounts_events")
    .insert({ organization_id: input.orgId, enabled: input.enabled, actor_user_id: input.actorId });
  if (error) throw new Error("Client accounts switch write failed", { cause: error });
}
