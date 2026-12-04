// What Settings > Connectors needs to know about legal sources for one
// workspace: which ones the deployment offers (LITT_LEGAL_SOURCES), whether the
// workspace has turned them on, and whether this person may change that.

import { getOrgRole, isOrgAdmin } from "../../lib/access";
import type { ConnectorOwner } from "../../lib/connectorOwner";
import { configuredLegalSources, legalSourcesEnabledFor } from "../../lib/legalSources";
import type { Db } from "./user.shared";

export type LegalSourceSettings = {
    sources: { id: string; name: string; url: string }[];
    enabled: boolean;
    /** The person may change the switch here: always in their own space, owners and admins in a firm's. */
    can_manage: boolean;
};

export async function legalSourceSettings(
    db: Db,
    owner: ConnectorOwner,
): Promise<LegalSourceSettings> {
    const sources = configuredLegalSources().map(({ id, displayName, url }) => ({
        id,
        name: displayName,
        url,
    }));
    if (sources.length === 0) return { sources, enabled: false, can_manage: false };
    const [enabled, role] = await Promise.all([
        legalSourcesEnabledFor(db, owner.userId, owner.orgId),
        owner.orgId ? getOrgRole(owner.userId, owner.orgId, db) : Promise.resolve(null),
    ]);
    return {
        sources,
        enabled,
        can_manage: owner.orgId ? !!role && isOrgAdmin(role) : true,
    };
}

/** A person turns legal sources on or off for their own space. */
export async function setPersonalLegalSources(
    db: Db,
    userId: string,
    enabled: boolean,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
    const { error } = await db
        .from("user_profiles")
        .update({ legal_sources_enabled: enabled })
        .eq("user_id", userId);
    return error ? { ok: false, error } : { ok: true };
}
