// The firm's file name convention (docs/download-naming.md). Any member can
// read it (it explains how their downloads are named); owners and admins can
// replace or restore it. Stored in organizations.download_naming.
import { recordAudit } from "../../lib/audit";
import { getOrgRole, isOrgAdmin } from "../../lib/access";
import type { OrgResult } from "../../lib/orgs";
import { downloadNamingSettings, parseDownloadNamingBody } from "../../lib/downloadNaming";
import { readOrgDownloadNaming, saveOrgDownloadNaming } from "../../lib/downloadNamingStore";
import type { Db } from "../../lib/supabase";

export type OrgDownloadNaming = ReturnType<typeof downloadNamingSettings> & { can_manage: boolean };

const dbError = (error: unknown): { ok: false; kind: "db_error"; detail: string; error: unknown } => ({
    ok: false,
    kind: "db_error",
    detail: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error),
    error,
});

export async function getOrgDownloadNaming(
    db: Db,
    params: { userId: string; orgId: string },
): Promise<OrgResult<{ settings: OrgDownloadNaming }>> {
    const role = await getOrgRole(params.userId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    try {
        return { ok: true, settings: { ...downloadNamingSettings(await readOrgDownloadNaming(db, params.orgId)), can_manage: isOrgAdmin(role) } };
    } catch (error) {
        return dbError(error);
    }
}

export async function saveOrgDownloadNamingConvention(
    db: Db,
    params: { actorId: string; actorEmail?: string | null; orgId: string; body: unknown },
): Promise<OrgResult<{ settings: OrgDownloadNaming }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    const parsed = parseDownloadNamingBody(params.body);
    if (!parsed.ok) return { ok: false, kind: "validation", detail: parsed.detail };
    try {
        if (!(await saveOrgDownloadNaming(db, params.orgId, parsed.naming))) return { ok: false, kind: "not_found" };
    } catch (error) {
        return dbError(error);
    }
    await recordAudit(db, {
        userId: params.actorId,
        userEmail: params.actorEmail ?? null,
        action: parsed.naming ? "org.download_naming.updated" : "org.download_naming.reset",
        // The convention is made of values from closed lists, so it can go in the record.
        detail: { org_id: params.orgId, ...(parsed.naming ? { naming: parsed.naming } : {}) },
    });
    return { ok: true, settings: { ...downloadNamingSettings(parsed.naming), can_manage: true } };
}
