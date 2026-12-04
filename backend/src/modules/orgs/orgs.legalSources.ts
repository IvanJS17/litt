// The firm's switch for legal sources (docs/connectors.md, "ContextLex MX"):
// organizations.legal_sources_enabled, off until an owner or an administrator
// turns it on. While it is off, no member is offered a legal source's tools or
// its connector card in this firm's workspace. Each person still connects with
// their own account, and each firm pays its own account with the source.

import { recordAudit } from "../../lib/audit";
import { getOrgRole, isOrgAdmin } from "../../lib/access";
import type { OrgResult } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";

export type OrgLegalSources = { legal_sources_enabled: boolean };

/** Turn the firm's legal sources on or off. Owners and admins. */
export async function setOrgLegalSources(
    db: Db,
    params: {
        actorId: string;
        actorEmail?: string | null;
        orgId: string;
        enabled: unknown;
    },
): Promise<OrgResult<{ settings: OrgLegalSources }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    if (typeof params.enabled !== "boolean")
        return {
            ok: false,
            kind: "validation",
            detail: "legal_sources_enabled must be true or false",
        };

    const { data, error } = await db
        .from("organizations")
        .update({
            legal_sources_enabled: params.enabled,
            updated_at: new Date().toISOString(),
        })
        .eq("id", params.orgId)
        .select("id");
    if (error) return { ok: false, kind: "db_error", detail: error.message, error };
    if (!data?.length) return { ok: false, kind: "not_found" };

    await recordAudit(db, {
        userId: params.actorId,
        userEmail: params.actorEmail ?? null,
        orgId: params.orgId,
        action: params.enabled
            ? "org.legal_sources.enabled"
            : "org.legal_sources.disabled",
        surface: "organization",
        detail: { org_id: params.orgId },
    });
    return { ok: true, settings: { legal_sources_enabled: params.enabled } };
}
