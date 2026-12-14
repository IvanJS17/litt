// The consent step of the CLIENT's connection (C7-6; docs/mcp-server.md): what the portal's page shows, and what happens when the signed-in
// client approves or denies. It is the consent of mcp.consent.ts for the other kind of holder: the request must be one for `/client-mcp`
// (a request for `/mcp` reads as one that does not exist here, as one for `/client-mcp` does in the lawyers' page), the holder is the
// client ACCOUNT of the portal session (never a firm user), and there are no workspaces: a client's connection is for their one matter.
//
// The route has already required the client's session (password and second factor were checked when it started), the client terms, the
// app's Origin and the firm's switch; the account is checked usable again here, so a person removed a moment ago connects nothing.

import { randomUUID } from "node:crypto";
import type { Db } from "../../lib/supabase";
import { AppError } from "../../lib/appError";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { CLIENT_MCP_SCOPES, mcpConfig } from "./mcp.config";
import { recordMcpAudit } from "./mcp.audit";
import { clientRedirect } from "./mcp.authorize";
import { claimRequest, issueAuthorizationCode, loadRequestClient, openRequest } from "./mcp.consent";
import { connectedAppOf, revokeGrant, type ConnectedApp } from "./mcp.grants";
import { isLoopbackRedirect, redirectDisplayHost } from "./mcp.redirects";
import { nowIso } from "./mcp.shared";

export const CLIENT_CONSENT_EXPIRED_CODE = "mcp_request_expired";
export const CLIENT_CONSENT_SCOPES_CODE = "mcp_invalid_scopes";

export type ClientConsentView = {
    client: {
        id: string;
        name: string;
        kind: "dcr" | "cimd" | "preregistered";
        /** Claude or ChatGPT when the client id's host says so (never the name the app gives itself); null for any other app. */
        app: ConnectedApp | null;
        uri: string | null;
        redirect_uri: string;
        redirect_host: string;
        /** Every registered redirect is on the visitor's own machine. */
        loopback_only: boolean;
    };
    scopes: string[];
};

const expired = () => failure("not_found", "This connection request has expired.", CLIENT_CONSENT_EXPIRED_CODE);

export async function getClientConsentView(
    db: Db,
    args: { requestId: string },
): Promise<ServiceResult<ClientConsentView>> {
    try {
        const { row } = await openRequest(db, args.requestId, "client");
        if (!row) return expired();
        const client = await loadRequestClient(db, row);
        if (!client) return expired();
        return ok({
            client: {
                id: client.clientId,
                name: client.name,
                kind: client.kind,
                app: connectedAppOf(client.clientId),
                uri: client.clientUri,
                redirect_uri: row.redirect_uri,
                redirect_host: redirectDisplayHost(row.redirect_uri),
                loopback_only: client.redirectUris.every(isLoopbackRedirect),
            },
            scopes: row.scopes,
        });
    } catch (error) {
        return internalFailure(error);
    }
}

export type ClientConsentDecision = {
    requestId: string;
    accountId: string;
    /** When the decision reached the portal's route (taken there, after the client's session was checked); the connection is dated from it. */
    arrivedAt: string;
    decision: "approve" | "deny";
    scopes?: string[];
};

export async function decideClientConsent(
    db: Db,
    args: ClientConsentDecision,
): Promise<ServiceResult<{ redirect_url: string }>> {
    try {
        const config = mcpConfig();
        const { row } = await openRequest(db, args.requestId, "client");
        if (!row) return expired();

        let scopes: string[] = [];
        if (args.decision === "approve") {
            scopes = [...new Set(args.scopes ?? [])];
            // Asking Donna and reading is what every connection does (the gate of /client-mcp asks for it); sending a draft is on top of it.
            if (
                !scopes.includes("litt.client.read") ||
                !scopes.every((s) => row.scopes.includes(s) && (CLIENT_MCP_SCOPES as readonly string[]).includes(s))
            )
                return failure("validation", "Choose the permissions to give, reading included.", CLIENT_CONSENT_SCOPES_CODE);
        }

        if (!(await claimRequest(db, row))) return expired();

        const state = row.state ?? undefined;
        if (args.decision === "deny") {
            await recordMcpAudit(db, { event: "consent_denied", clientAccountId: args.accountId, clientId: row.client_id });
            return ok({
                redirect_url: clientRedirect(row.redirect_uri, {
                    error: "access_denied",
                    error_description: "The user denied the request.",
                    state,
                }),
            });
        }

        const grantId = randomUUID();
        const grantInsert = await db.from("mcp_grants").insert({
            id: grantId,
            user_id: null,
            client_account_id: args.accountId,
            client_id: row.client_id,
            resource: row.resource,
            scopes,
            // A client's connection is for their one matter: there are no workspaces to choose.
            workspaces: [],
            default_workspace: "client",
            mfa_verified_at: null,
            created_at: args.arrivedAt,
            expires_at: nowIso(config.grantMaxAgeSeconds),
        });
        if (grantInsert.error)
            throw new AppError("mcp.db_failed", "[mcp] grant insert failed", { cause: grantInsert.error });
        try {
            await recordMcpAudit(db, {
                event: "consent_granted",
                clientAccountId: args.accountId,
                clientId: row.client_id,
                grantId,
                detail: { scopes },
            });
        } catch (error) {
            // Failing closed: no record of the decision, no grant.
            await revokeGrant(db, { grantId, reason: "audit_unavailable" }).catch(() => undefined);
            throw error;
        }
        const code = await issueAuthorizationCode(db, row, grantId);
        return ok({ redirect_url: clientRedirect(row.redirect_uri, { code, state }) });
    } catch (error) {
        return internalFailure(error);
    }
}
