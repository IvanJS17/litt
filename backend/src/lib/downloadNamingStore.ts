// Where the file name convention lives (docs/download-naming.md): one jsonb
// value, user_profiles.download_naming for a person and
// organizations.download_naming for a firm. NULL means "use the included one".
// One rule per workspace: inside a firm's workspace the firm's convention
// governs (a member's personal one is not read there); in the personal
// workspace the acting person's does.

import { DEFAULT_DOWNLOAD_NAMING, readStoredDownloadNaming, type DownloadNaming } from "./downloadNaming";
import type { Db } from "./supabase";

export async function readUserDownloadNaming(db: Db, userId: string): Promise<DownloadNaming | null> {
    const { data, error } = await db.from("user_profiles").select("download_naming").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return readStoredDownloadNaming((data as { download_naming?: unknown } | null)?.download_naming);
}

export async function readOrgDownloadNaming(db: Db, orgId: string): Promise<DownloadNaming | null> {
    const { data, error } = await db.from("organizations").select("download_naming").eq("id", orgId).maybeSingle();
    if (error) throw error;
    return readStoredDownloadNaming((data as { download_naming?: unknown } | null)?.download_naming);
}

/** The convention of the workspace: the firm `orgId`, or the personal one of `userId` when `orgId` is null. */
export async function resolveDownloadNaming(db: Db, userId: string, orgId: string | null): Promise<DownloadNaming> {
    const own = orgId ? await readOrgDownloadNaming(db, orgId) : await readUserDownloadNaming(db, userId);
    return own ?? DEFAULT_DOWNLOAD_NAMING;
}

/** Replace a person's convention; null restores the included one. Returns false when the profile row does not exist. */
export async function saveUserDownloadNaming(db: Db, userId: string, naming: DownloadNaming | null): Promise<boolean> {
    const { data, error } = await db
        .from("user_profiles")
        .update({ download_naming: naming })
        .eq("user_id", userId)
        .select("user_id");
    if (error) throw error;
    return (data ?? []).length > 0;
}

/** Replace a firm's convention; null restores the included one. Returns false when the firm does not exist. */
export async function saveOrgDownloadNaming(db: Db, orgId: string, naming: DownloadNaming | null): Promise<boolean> {
    const { data, error } = await db
        .from("organizations")
        .update({ download_naming: naming, updated_at: new Date().toISOString() })
        .eq("id", orgId)
        .select("id");
    if (error) throw error;
    return (data ?? []).length > 0;
}
