// Grants: what a person consented to, and its revocation (design §6.6).

import type { Db } from "../../lib/supabase";
import { AppError } from "../../lib/appError";
import { reportError } from "../../lib/observability/report";
import { tryRecordMcpAudit } from "./mcp.audit";
import { nowIso, type GrantRow } from "./mcp.shared";

export const GRANT_COLUMNS =
    "id, user_id, client_account_id, client_id, resource, scopes, workspaces, default_workspace, mfa_verified_at, created_at, last_used_at, expires_at, revoked_at";

export function grantIsLive(grant: GrantRow): boolean {
    return !grant.revoked_at && Date.parse(grant.expires_at) > Date.now();
}

/**
 * A connection made before the person last signed out everywhere (or
 * recovered their password with the sign-out option) is over, whatever its
 * own expiry says: it is a credential of the account like a session.
 * `endedAt` is `user_profiles.sessions_ended_at`; connections made after it
 * are unaffected.
 */
export function grantPredatesSignOut(grant: GrantRow, endedAt: string | null | undefined): boolean {
    return !!endedAt && Date.parse(grant.created_at) <= Date.parse(endedAt);
}

async function loadSessionsEndedAt(db: Db, userId: string): Promise<string | null> {
    const { data, error } = await db
        .from("user_profiles")
        .select("sessions_ended_at")
        .eq("user_id", userId)
        .maybeSingle();
    if (error) throw new AppError("mcp.db_failed", "[mcp] account state lookup failed", { cause: error });
    return (data as { sessions_ended_at?: string | null } | null)?.sessions_ended_at ?? null;
}

/** Live, and not made before the person's last global sign-out. */
export async function grantIsCurrent(db: Db, grant: GrantRow): Promise<boolean> {
    // A client's connection has no firm session to be signed out of (signing out of the portal does not end it, docs/client-accounts.md).
    if (!grant.user_id) return grantIsLive(grant);
    return grantIsLive(grant) && !grantPredatesSignOut(grant, await loadSessionsEndedAt(db, grant.user_id));
}

/**
 * Record that the person's sessions all ended now, which ends every
 * connection made until now (see grantPredatesSignOut), then revoke those
 * connections so their rows, tokens and audit trail say so. A failure to
 * write the stamp surfaces (the caller still ends the sessions, then answers
 * the failure): a sign-out that could not end the connections must not look
 * complete.
 */
export async function markSessionsEnded(db: Db, userId: string, reason: string): Promise<void> {
    const stamp = nowIso();
    const { data, error } = await db
        .from("user_profiles")
        .update({ sessions_ended_at: stamp })
        .eq("user_id", userId)
        .select("user_id");
    if (error) throw new AppError("mcp.db_failed", "[mcp] sign-out stamp failed", { cause: error });
    if (((data ?? []) as unknown[]).length === 0)
        throw new AppError("mcp.db_failed", "[mcp] sign-out stamp found no account");
    // Bookkeeping only: the stamp already ended the connections, so a failure
    // here is reported and never fails the request.
    try {
        const live = await db
            .from("mcp_grants")
            .select(GRANT_COLUMNS)
            .eq("user_id", userId)
            .is("revoked_at", null);
        if (live.error) throw live.error;
        for (const grant of (live.data ?? []) as GrantRow[])
            if (grantPredatesSignOut(grant, stamp)) await revokeGrant(db, { grantId: grant.id, userId, reason });
    } catch (failure) {
        reportError(new AppError("mcp.db_failed", "[mcp] sign-out grant revocation failed", { cause: failure }), {
            tags: { component: "mcp", operation: "mcp.sign_out_revoke" },
        });
    }
}

export async function loadGrant(db: Db, grantId: string): Promise<GrantRow | null> {
    const { data, error } = await db
        .from("mcp_grants")
        .select(GRANT_COLUMNS)
        .eq("id", grantId)
        .maybeSingle();
    if (error) throw new AppError("mcp.db_failed", "[mcp] grant lookup failed", { cause: error });
    return (data as GrantRow | null) ?? null;
}

/**
 * Revoke a grant and every token issued under it. Takes effect on the next
 * call: the access-token check reads the grant each time. Returns whether
 * this call did the revoking (a second call is a no-op).
 */
export async function revokeGrant(
    db: Db,
    args: { grantId: string; reason: string; userId?: string; /** Only the connection of this client account (C7-6). */ clientAccountId?: string; clientId?: string | null },
): Promise<boolean> {
    const stamp = nowIso();
    let query = db
        .from("mcp_grants")
        .update({ revoked_at: stamp, revoked_reason: args.reason })
        .eq("id", args.grantId)
        .is("revoked_at", null);
    if (args.userId) query = query.eq("user_id", args.userId);
    if (args.clientAccountId) query = query.eq("client_account_id", args.clientAccountId);
    const { data, error } = await query.select("id, user_id, client_account_id, client_id");
    if (error) throw new AppError("mcp.db_failed", "[mcp] grant revoke failed", { cause: error });
    const revoked = (data ?? []) as { id: string; user_id: string | null; client_account_id: string | null; client_id: string }[];
    if (revoked.length === 0) return false;

    const tokens = await db
        .from("mcp_oauth_tokens")
        .update({ revoked_at: stamp })
        .eq("grant_id", args.grantId)
        .is("revoked_at", null);
    if (tokens.error)
        throw new AppError("mcp.db_failed", "[mcp] token revoke failed", { cause: tokens.error });

    // The revocation already happened: a lost audit row is reported, never
    // turned into an error that would hide the revocation from the caller.
    await tryRecordMcpAudit(db, {
        event: "grant_revoked",
        userId: revoked[0].user_id,
        clientAccountId: revoked[0].client_account_id,
        clientId: revoked[0].client_id,
        grantId: args.grantId,
        detail: { reason: args.reason },
    });
    return true;
}

/** The two AI apps whose brand LiTT shows next to a connection. */
export type ConnectedApp = "claude" | "chatgpt";

// The HTTPS hosts that identify each app. The client id is the URL of the
// app's published metadata document (LiTT fetches it from that host), so the
// host cannot be claimed by another site; the name the app gives itself can.
const APP_HOSTS: Record<ConnectedApp, readonly string[]> = {
    claude: ["claude.ai", "anthropic.com"],
    chatgpt: ["openai.com", "chatgpt.com"],
};

/**
 * Which app a connection belongs to, from the host of its OAuth client id and
 * nothing else (never the self-declared client name). Exact hosts only: a
 * look-alike such as claude.ai.evil.com, a host with credentials or a custom
 * port, or a client id that is not an https URL gives null.
 */
export function connectedAppOf(clientId: string): ConnectedApp | null {
    let url: URL;
    try {
        url = new URL(clientId);
    } catch {
        return null;
    }
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    for (const app of Object.keys(APP_HOSTS) as ConnectedApp[]) {
        if (APP_HOSTS[app].includes(host)) return app;
    }
    return null;
}

export type GrantSummary = {
    id: string;
    client_id: string;
    client_name: string;
    /** Claude or ChatGPT when the client id's host says so; null for any other app. */
    app: ConnectedApp | null;
    scopes: string[];
    workspaces: string[];
    default_workspace: string;
    created_at: string;
    last_used_at: string | null;
    expires_at: string;
};

/** The person's live grants, newest first, for the connected-apps list. */
export async function listGrantsForUser(db: Db, userId: string): Promise<GrantSummary[]> {
    const { data, error } = await db
        .from("mcp_grants")
        .select(GRANT_COLUMNS)
        .eq("user_id", userId)
        .is("revoked_at", null)
        .order("created_at", { ascending: false });
    if (error) throw new AppError("mcp.db_failed", "[mcp] grant list failed", { cause: error });
    const endedAt = await loadSessionsEndedAt(db, userId);
    const grants = ((data ?? []) as GrantRow[]).filter(
        (g) => grantIsLive(g) && !grantPredatesSignOut(g, endedAt),
    );
    if (grants.length === 0) return [];
    const clients = await db
        .from("mcp_oauth_clients")
        .select("client_id, client_name")
        .in("client_id", [...new Set(grants.map((g) => g.client_id))]);
    if (clients.error)
        throw new AppError("mcp.db_failed", "[mcp] client names failed", { cause: clients.error });
    const names = new Map(
        ((clients.data ?? []) as { client_id: string; client_name: string }[]).map((c) => [
            c.client_id,
            c.client_name,
        ]),
    );
    return grants.map((g) => ({
        id: g.id,
        client_id: g.client_id,
        client_name: names.get(g.client_id) ?? g.client_id,
        app: connectedAppOf(g.client_id),
        scopes: g.scopes,
        workspaces: g.workspaces,
        default_workspace: g.default_workspace,
        created_at: g.created_at,
        last_used_at: g.last_used_at,
        expires_at: g.expires_at,
    }));
}

export type ClientGrantSummary = {
    id: string;
    client_id: string;
    client_name: string;
    app: ConnectedApp | null;
    scopes: string[];
    created_at: string;
    last_used_at: string | null;
    expires_at: string;
};

/** The client account's live connections, newest first, for «Apps conectadas» of the portal (C7-6). */
export async function listGrantsForClientAccount(db: Db, clientAccountId: string): Promise<ClientGrantSummary[]> {
    const { data, error } = await db
        .from("mcp_grants")
        .select(GRANT_COLUMNS)
        .eq("client_account_id", clientAccountId)
        .is("revoked_at", null)
        .order("created_at", { ascending: false });
    if (error) throw new AppError("mcp.db_failed", "[mcp] client grant list failed", { cause: error });
    const grants = ((data ?? []) as GrantRow[]).filter(grantIsLive);
    if (grants.length === 0) return [];
    const clients = await db
        .from("mcp_oauth_clients")
        .select("client_id, client_name")
        .in("client_id", [...new Set(grants.map((g) => g.client_id))]);
    if (clients.error) throw new AppError("mcp.db_failed", "[mcp] client names failed", { cause: clients.error });
    const names = new Map(((clients.data ?? []) as { client_id: string; client_name: string }[]).map((c) => [c.client_id, c.client_name]));
    return grants.map((g) => ({
        id: g.id,
        client_id: g.client_id,
        client_name: names.get(g.client_id) ?? g.client_id,
        app: connectedAppOf(g.client_id),
        scopes: g.scopes,
        created_at: g.created_at,
        last_used_at: g.last_used_at,
        expires_at: g.expires_at,
    }));
}

/** A client revokes one of THEIR connections (and the tokens under it); false when it is not theirs, or already revoked. Takes effect on the next call. */
export async function revokeClientConnection(db: Db, args: { accountId: string; grantId: string }): Promise<boolean> {
    return revokeGrant(db, { grantId: args.grantId, clientAccountId: args.accountId, reason: "client_revoked" });
}

/** The app's name for a client id, as shown to the person; the id itself when it has none. */
export async function clientNameOf(db: Db, clientId: string): Promise<string> {
    const { data, error } = await db
        .from("mcp_oauth_clients")
        .select("client_name")
        .eq("client_id", clientId)
        .maybeSingle();
    if (error) throw new AppError("mcp.db_failed", "[mcp] client name failed", { cause: error });
    return (data as { client_name?: string } | null)?.client_name?.trim() || clientId;
}
