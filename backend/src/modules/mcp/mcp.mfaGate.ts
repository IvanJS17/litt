// The second factor, for the actions that ask for it in the web (AGENTS rule 1).
//
// The web guards those routes with `requireMfaIfEnrolled`: a person with a
// second factor enrolled must have passed it in this session (`aal2`); a person
// with none is not asked. A tool call is not a web request and cannot answer
// that prompt, and the plan (Q6, option A) rejects asking for a code on every
// action. So the question is put once, when the application is connected: the
// consent page already requires `aal2` of a person who has a factor, and the
// grant records that (`mcp_grants.mfa_verified_at`, set only then).
//
// The rule here is the web's, per call and live:
//   - the connection was made with the second factor, and not longer ago than
//     `mfaMaxAgeSeconds` (the access token itself lives an hour): enabled;
//   - otherwise, if the person has a factor enrolled NOW: refused, and the model
//     is told what to ask of the person (reconnect once);
//   - otherwise (no factor: the web does not ask either): enabled.
//
// Which tools this applies to is MCP_AAL2_ACTIONS: each names the web route(s)
// it stands for. The catalog test reads those routes' guard from the live
// routers, so a tool cannot be listed for a route that is not guarded, nor a
// guarded route's service be called from a tool that is not listed.

import type { Db } from "../../lib/supabase";
import { AppError } from "../../lib/appError";
import { mcpConfig } from "./mcp.config";
import type { McpPrincipal } from "./mcp.principal";

/** The tools that stand on a web route guarded by the second factor, and the routes they stand on. */
export const MCP_AAL2_ACTIONS: Readonly<Record<string, readonly string[]>> = {
    share_matter: [
        "POST /:projectId/access (projects/projects.routes.ts projectsRouter)",
        "DELETE /:projectId/access/:email (projects/projects.routes.ts projectsRouter)",
    ],
    share_chat: [
        "POST /:chatId/access (chat/chat.routes.ts chatRouter)",
        "DELETE /:chatId/access/:email (chat/chat.routes.ts chatRouter)",
    ],
    create_playbook: ["POST / (playbooks/playbooks.routes.ts playbooksRouter)"],
    update_playbook: ["PUT /:playbookId (playbooks/playbooks.routes.ts playbooksRouter)"],
    create_playbook_draft: ["POST /drafts (playbooks/playbooks.routes.ts playbooksRouter)"],
    import_playbook: ["POST /import (playbooks/playbooks.routes.ts playbooksRouter)"],
    create_retainer_request: ["POST / (requests/requests.routes.ts requestsRouter)"],
    update_retainer_request: ["PATCH /:requestId (requests/requests.routes.ts requestsRouter)"],
    decide_triage_item: ["POST /:requestId/triage/items/:itemId/decision (requests/requests.routes.ts requestsRouter)"],
    run_request_triage: ["POST /:requestId/triage (requests/requests.routes.ts requestsRouter)"],
    add_matter_member: ["POST /:requestId/members (requests/requests.routes.ts requestsRouter)"],
};

export const MFA_CONNECTION_REQUIRED = "mfa_connection_required";

export type Aal2Refusal = { code: string; message: string; suggestedAction: string };

const RECONNECT =
    "Reconnect LiTT in Claude (remove the connection and add it again): LiTT asks for the two-step verification code once, when connecting. If two-step verification is not yet on, turn it on in LiTT first.";

/** Whether the person has a verified second factor enrolled right now. Throws when it cannot be read (fail closed). */
export async function hasEnrolledSecondFactor(db: Db, userId: string): Promise<boolean> {
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error) throw new AppError("mcp.mfa_lookup_failed", "[mcp] second factor lookup failed", { cause: error });
    const factors = (data?.user as { factors?: { status?: string }[] | null } | null | undefined)?.factors ?? [];
    return factors.some((factor) => factor.status === "verified");
}

/** null when the call may go on; otherwise what to answer. */
export async function assertAal2Grant(db: Db, principal: McpPrincipal): Promise<Aal2Refusal | null> {
    const verifiedAt = principal.mfaVerifiedAt ? Date.parse(principal.mfaVerifiedAt) : NaN;
    if (Number.isFinite(verifiedAt) && Date.now() - verifiedAt <= mcpConfig().mfaMaxAgeSeconds * 1000) return null;
    if (!Number.isFinite(verifiedAt) && !(await hasEnrolledSecondFactor(db, principal.userId))) return null;
    return {
        code: MFA_CONNECTION_REQUIRED,
        message: Number.isFinite(verifiedAt)
            ? "This connection passed two-step verification too long ago for this action."
            : "This action needs a connection made with two-step verification, and this one was not.",
        suggestedAction: RECONNECT,
    };
}
