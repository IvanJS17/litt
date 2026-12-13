// The firm's switch «Cuentas de cliente» (docs/client-accounts.md): OFF by default; only an owner or admin
// changes it, and only reads it. Each change is one insert-only row (lib/clientAccountsSwitch.ts) written before
// the answer; the switch in force is the newest row. While it is OFF no client route answers (middleware/clientAccounts.ts).
import { getOrgRole, isOrgAdmin } from "../../lib/access";
import { isClientAccountsEnabled, recordClientAccountsSwitch } from "../../lib/clientAccountsSwitch";
import { CLIENT_TERMS_PENDING_CODE, clientTermsArePending } from "../../lib/clientTerms";
import type { OrgResult } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";

export type OrgClientAccounts = { client_accounts: boolean };

const dbError = (error: unknown): { ok: false; kind: "db_error"; detail: string; error: unknown } => ({
    ok: false,
    kind: "db_error",
    detail: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error),
    error,
});

/** The switch, for the firm's owners and admins. */
export async function getOrgClientAccounts(
    db: Db,
    params: { userId: string; orgId: string },
): Promise<OrgResult<{ settings: OrgClientAccounts }>> {
    const role = await getOrgRole(params.userId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    try {
        return { ok: true, settings: { client_accounts: await isClientAccountsEnabled(db, params.orgId) } };
    } catch (error) {
        return dbError(error);
    }
}

/** Turn the switch on or off. Owners and admins. Asking for what is already in force records nothing. */
export async function setOrgClientAccounts(
    db: Db,
    params: { actorId: string; orgId: string; enabled: unknown },
): Promise<OrgResult<{ settings: OrgClientAccounts }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    if (typeof params.enabled !== "boolean")
        return { ok: false, kind: "validation", detail: "client_accounts must be true or false" };
    try {
        const inForce = await isClientAccountsEnabled(db, params.orgId);
        // While legal has not delivered the client terms nobody can expose accounts: the switch cannot be turned ON.
        if (params.enabled && !inForce && clientTermsArePending())
            return {
                ok: false,
                kind: "conflict",
                detail: "Client accounts cannot be turned on until the client terms are published.",
                code: CLIENT_TERMS_PENDING_CODE,
            };
        if (inForce !== params.enabled)
            await recordClientAccountsSwitch(db, { orgId: params.orgId, enabled: params.enabled, actorId: params.actorId });
        return { ok: true, settings: { client_accounts: await isClientAccountsEnabled(db, params.orgId) } };
    } catch (error) {
        return dbError(error);
    }
}
