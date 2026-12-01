// A member's monthly limit on jobs run with the firm's key: set or cleared by
// the firm's owner or administrators, and read back with the month's use.
// The limit itself is enforced at each job start (lib/firmKeyJobs).

import type { FirmKeyMemberLimit, FirmKeyUsage } from "@mike/contracts";
import { getOrgRole, isOrgAdmin, isOrgOwner } from "../../lib/access";
import { recordAudit } from "../../lib/audit";
import { monthWindow } from "../../lib/mexicoCityMonth";
import type { OrgResult } from "../../lib/orgs";
import type { Db } from "../../lib/supabase";

export const MAX_FIRM_KEY_MONTHLY_LIMIT = 1_000_000;

const NOT_A_MEMBER = "That person is not a member of this organization.";

/**
 * Set a member's monthly limit on jobs run with the firm's key, or clear it
 * (null: no limit; 0: none of the four kinds of job starts on the firm's key). Owner or administrator
 * only. Each change is written to the insert-only event log, with the old and the new value.
 */
export async function setMemberFirmKeyLimit(
    db: Db,
    params: {
        actorId: string;
        actorEmail?: string | null;
        orgId: string;
        targetUserId: string;
        limit: unknown;
    },
): Promise<OrgResult<{ member: FirmKeyMemberLimit }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    const limit = params.limit;
    if (
        limit !== null &&
        !(typeof limit === "number" && Number.isInteger(limit) && limit >= 0 && limit <= MAX_FIRM_KEY_MONTHLY_LIMIT)
    ) {
        return {
            ok: false,
            kind: "validation",
            detail: `monthly_limit must be null or a whole number from 0 to ${MAX_FIRM_KEY_MONTHLY_LIMIT}`,
        };
    }
    const { data: current, error: readError } = await db
        .from("org_members")
        .select("firm_key_monthly_limit, role")
        .eq("org_id", params.orgId)
        .eq("user_id", params.targetUserId)
        .maybeSingle();
    // Something that is not an id names nobody: not a member (the database says 22P02).
    if (readError?.code === "22P02") return { ok: false, kind: "validation", detail: NOT_A_MEMBER };
    if (readError) return { ok: false, kind: "db_error", detail: readError.message, error: readError };
    if (!current) return { ok: false, kind: "validation", detail: NOT_A_MEMBER };
    // The owner's own limit is the owner's to set, like the firm's other owner-only settings.
    if ((current as { role?: string | null }).role === "owner" && !isOrgOwner(role)) {
        return { ok: false, kind: "owner_required" };
    }
    const oldLimit = (current as { firm_key_monthly_limit: number | null }).firm_key_monthly_limit ?? null;

    const { data: updated, error } = await db
        .from("org_members")
        .update({ firm_key_monthly_limit: limit, updated_at: new Date().toISOString() })
        .eq("org_id", params.orgId)
        .eq("user_id", params.targetUserId)
        .select("user_id");
    if (error) return { ok: false, kind: "db_error", detail: error.message, error };
    if (!updated?.length) return { ok: false, kind: "validation", detail: NOT_A_MEMBER };

    await recordAudit(db, {
        userId: params.actorId,
        userEmail: params.actorEmail ?? null,
        action: "org.firm_key_limit.changed",
        detail: {
            org_id: params.orgId,
            target_user_id: params.targetUserId,
            old_limit: oldLimit,
            new_limit: limit,
        },
    });
    return { ok: true, member: { user_id: params.targetUserId, monthly_limit: limit } };
}

/**
 * Every member's limit and how many jobs they have run with the firm's key
 * this month. Owner or administrator only.
 */
export async function getFirmKeyUsage(
    db: Db,
    params: { actorId: string; orgId: string; now?: Date },
): Promise<OrgResult<{ usage: FirmKeyUsage }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    const month = monthWindow(params.now ?? new Date());

    const { data: members, error } = await db
        .from("org_members")
        .select("user_id, firm_key_monthly_limit")
        .eq("org_id", params.orgId);
    if (error) return { ok: false, kind: "db_error", detail: error.message, error };
    const { data: counts, error: countError } = await db.rpc("firm_key_job_counts", {
        p_org_id: params.orgId,
        p_month_start: month.start,
        p_month_end: month.end,
    });
    if (countError) return { ok: false, kind: "db_error", detail: countError.message, error: countError };
    const jobs = new Map(
        ((counts ?? []) as { user_id: string; jobs: number | string }[]).map((row) => [row.user_id, Number(row.jobs)]),
    );
    return {
        ok: true,
        usage: {
            month: month.label,
            members: ((members ?? []) as { user_id: string; firm_key_monthly_limit: number | null }[]).map((row) => ({
                user_id: row.user_id,
                monthly_limit: row.firm_key_monthly_limit ?? null,
                jobs: jobs.get(row.user_id) ?? 0,
            })),
        },
    };
}
