// The client's connection, judged on every call (C7-6; the client's counterpart of mcp.principal.ts).
//
// The grant records what the client CONSENTED to; it is not what the account may do now. This reads the database on every request and
// answers who the caller is right now: whether the connection is live and the account is usable (the person not removed, their 12 months
// not over, the account not closed, the firm's switch on, the matter not archived: `getClientMcpStanding`) and whether the current client
// terms are accepted. Nothing is cached, so removing the person, closing the account or turning the switch off stops the connection at
// the next call. Signing out of the portal does NOT end it (like the lawyers' connections, docs/mcp-server.md).

import type { Db } from "../../lib/supabase";
import { getClientMcpStanding } from "../client-library/client-library.service";
import { CLIENT_MCP_SCOPES, mcpConfig, type ClientMcpScope } from "./mcp.config";
import { grantIsLive, loadGrant } from "./mcp.grants";

export type ClientMcpPrincipal = {
    accountId: string;
    grantId: string;
    clientId: string;
    scopes: ClientMcpScope[];
    organizationId: string;
    matterId: string;
    /** Whether the account accepted the current client terms; without it no tool answers. */
    termsAccepted: boolean;
};

export type ClientDenial = { ok: false; status: 401 | 403; code: string; detail: string };
export type ClientRevalidation = { ok: true; principal: ClientMcpPrincipal } | ClientDenial;

export const CLIENT_ACCESS_ENDED_CODE = "client_access_ended";

export async function revalidateClientPrincipal(db: Db, grantId: string): Promise<ClientRevalidation> {
    const grant = await loadGrant(db, grantId);
    if (!grant || !grantIsLive(grant) || !grant.client_account_id || grant.resource !== mcpConfig().clientResource)
        return { ok: false, status: 401, code: "invalid_token", detail: "The connection was revoked or has expired." };
    const standing = await getClientMcpStanding(db, grant.client_account_id);
    if (!standing.usable)
        return {
            ok: false,
            status: 403,
            code: CLIENT_ACCESS_ENDED_CODE,
            detail: "This connection can no longer be used. Contact your firm.",
        };
    return {
        ok: true,
        principal: {
            accountId: grant.client_account_id,
            grantId: grant.id,
            clientId: grant.client_id,
            scopes: grant.scopes.filter((s): s is ClientMcpScope => (CLIENT_MCP_SCOPES as readonly string[]).includes(s)),
            organizationId: standing.organizationId,
            matterId: standing.matterId,
            termsAccepted: standing.termsAccepted,
        },
    };
}
