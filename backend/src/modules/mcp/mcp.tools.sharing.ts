// Share a matter or a conversation with a member of the same firm, or stop
// sharing it, from the connected application: what the person does in LiTT's
// «Personas» dialog, with the same services and the same rules.
//
// - Only inside a firm workspace, and only with a member of that firm. A person
//   who is not a member and one who does not exist answer the same: not found.
// - The person must be able to manage access (an owner), as in the web.
// - Removing takes effect on the other person's next call: access is read from
//   the database on every request, nothing is cached.
// - An apprentice (pasante, any stage) is refused: `training_stage_refused`.
// - The web asks the second factor for these routes; here the connection must have
//   been made with it (`mfa: "aal2"`, mcp.mfaGate.ts).
// - The web sends the recipient no message when it shares, so neither does this.
// - Nothing is deleted: «remove» takes away one person's access, never the matter or the chat.

import { z } from "zod";
import { checkProjectAccess, normalizeEmail } from "../../lib/access";
import { can } from "../../lib/permissions";
import { findOrgMemberByEmail } from "../../lib/orgAccessOverrides";
import { teamOrgIdOf } from "../../lib/personalOrgs";
import { grantChatAccess, revokeChatAccess } from "../chat/chat.service";
import { grantProjectAccess, revokeProjectAccess } from "../projects/projects.service";
import { recordMcpAccessChange } from "./mcp.calls";
import { modeOf } from "./mcp.principal";
import { chatAccess, chatWorkspace } from "./mcp.tools.chat";
import { defineMcpTool, mcpText, McpToolError, type McpCall } from "./mcp.tools";
import { idSchema, matterWorkspace, notFound, serviceFailure } from "./mcp.toolkit";

const emailArg = z
    .string()
    .trim()
    .email()
    .max(320)
    .describe("The work email of a member of this firm, as the person gave it.");
const roleArg = z
    .enum(["owner", "editor", "viewer"])
    .optional()
    .describe("What the person can do: viewer (read), editor (read and change) or owner (also manage who has access). Required to add.");
const actionArg = z.enum(["add", "remove"]).describe("`add` gives access (or changes the role); `remove` takes this person's access away.");

const CONFIRM =
    "Before calling, tell the person who will get or lose access, and with which role, and wait for their yes. Takes effect on the other person's next action.";

/** The same refusal for an apprentice in any tool that changes who can open something. */
function refuseApprentice(call: McpCall, workspace: string): void {
    if (modeOf(call.principal, workspace) === "A")
        throw new McpToolError(
            "training_stage_refused",
            "In this workspace your training stage does not allow sharing from a connected application.",
            "Ask a mentor to share it in LiTT.",
        );
}

/** Sharing is inside a firm: a personal matter or chat is not shared from here. */
function requireFirm(orgId: string | null): string {
    if (!orgId)
        throw new McpToolError(
            "not_in_firm",
            "Only what lives in a firm workspace can be shared from a connected application, and only with members of that firm.",
            "Share it in LiTT, or move the work to the firm's workspace.",
        );
    return orgId;
}

/** The firm member behind the address; a stranger and an unknown address are the same «not found». */
async function firmMember(call: McpCall, orgId: string, email: string): Promise<string> {
    const found = await findOrgMemberByEmail(call.db, orgId, email);
    if (!found.ok) {
        if (found.kind === "not_found") throw notFound("That person");
        throw serviceFailure("firm member lookup", found.detail);
    }
    return found.member.userId;
}

function needRole(action: "add" | "remove", role: string | undefined): string | null {
    if (action === "remove") return null;
    if (!role) throw new McpToolError("invalid_request", "Say which role to give: viewer, editor or owner.");
    return role;
}

/** What the services refuse with, in their own words; a driver failure stays generic. */
function refused(failure: { kind: string; detail?: string; error?: unknown }, what: string, operation: string): never {
    switch (failure.kind) {
        case "not_found":
            throw notFound(what);
        case "forbidden":
            throw new McpToolError("forbidden", failure.detail ?? "Only an owner can change who has access.");
        case "validation":
            throw new McpToolError("invalid_request", failure.detail ?? "That is not valid.");
        default:
            throw serviceFailure(operation, failure.error ?? failure.detail);
    }
}

export const shareMatterTool = defineMcpTool({
    name: "share_matter",
    title: "Share a matter with a person of the firm",
    description: `Gives a member of the same firm access to a matter (viewer, editor or owner), or takes it away. Only the matter's owners can; only inside a firm workspace; never outside the firm. ${CONFIRM} If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once.`,
    inputSchema: z.object({ matter_id: idSchema("matter_id").describe("The matter, as returned by find_matters."), action: actionArg, email: emailArg, role: roleArg }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: true,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ projectId: args.matter_id }),
    resolveWorkspace: async (args, call) => {
        const workspace = await matterWorkspace(call, args.matter_id);
        refuseApprentice(call, workspace);
        return workspace;
    },
    handler: async (args, call) => {
        const role = needRole(args.action, args.role);
        const userEmail = await call.userEmail();
        const access = await checkProjectAccess(args.matter_id, call.principal.userId, userEmail, call.db);
        if (!access.ok) throw notFound("The matter");
        const orgId = requireFirm(await teamOrgIdOf(call.db, access.project.org_id));
        const granteeUserId = await firmMember(call, orgId, args.email);
        const base = { projectId: args.matter_id, userId: call.principal.userId, userEmail };
        if (args.action === "add") {
            const result = await grantProjectAccess(call.db, { ...base, body: { email: args.email, role } });
            if (!result.ok) refused(result, "The matter", "share matter");
        } else {
            const result = await revokeProjectAccess(call.db, { ...base, targetEmail: args.email });
            if (!result.ok) {
                if (result.kind === "not_found" && /override|grant/i.test(result.detail))
                    throw new McpToolError("not_found", "That person has no access given to them directly on this matter.");
                refused(result, "The matter", "unshare matter");
            }
        }
        await recordMcpAccessChange(call.db, { principal: call.principal, workspace: call.workspace, kind: "matter", id: args.matter_id, action: args.action, granteeUserId, role });
        return mcpText({ matter_id: args.matter_id, action: args.action, email: normalizeEmail(args.email), role });
    },
});

export const shareChatTool = defineMcpTool({
    name: "share_chat",
    title: "Share a conversation with a person of the firm",
    description: `Gives a member of the same firm access to a LiTT conversation (viewer, editor or owner), or takes it away. Only the conversation's owners can; only inside a firm workspace; a conversation of a matter follows the matter (use share_matter). ${CONFIRM} If the person has two-step verification on in LiTT, this works only on a connection made with it; otherwise the answer tells them to reconnect once.`,
    inputSchema: z.object({ chat_id: idSchema("chat_id").describe("The conversation, as returned by list_chats."), action: actionArg, email: emailArg, role: roleArg }),
    scope: "litt.write",
    lane: "write",
    readOnly: false,
    destructive: true,
    audit: "strict",
    mfa: "aal2",
    auditRefs: (args) => ({ chatId: args.chat_id }),
    resolveWorkspace: async (args, call) => {
        const workspace = await chatWorkspace(call, args.chat_id);
        refuseApprentice(call, workspace);
        return workspace;
    },
    handler: async (args, call) => {
        const role = needRole(args.action, args.role);
        const access = await chatAccess(call, args.chat_id);
        if (!can(access.projectRole, "access.manage"))
            throw new McpToolError("forbidden", "Only a chat owner can change who has access.");
        if (access.chat.project_id)
            throw new McpToolError("access_inherited", "A conversation of a matter follows the matter's access.", "Use share_matter on the matter.");
        const orgId = requireFirm(await teamOrgIdOf(call.db, access.chat.org_id));
        if (normalizeEmail(await call.userEmail()) === normalizeEmail(args.email))
            throw new McpToolError("invalid_request", "You cannot share a chat with yourself.");
        const granteeUserId = await firmMember(call, orgId, args.email);
        if (args.action === "add") {
            const result = await grantChatAccess(call.db, { chatId: args.chat_id, chat: access.chat, userId: call.principal.userId, email: args.email, role });
            if (!result.ok) refused(result, "The conversation", "share chat");
        } else {
            const result = await revokeChatAccess(call.db, { chatId: args.chat_id, email: args.email });
            if (!result.ok) throw serviceFailure("unshare chat", result.detail);
            if (!result.removed) throw new McpToolError("not_found", "That person has no access given to them directly on this conversation.");
        }
        await recordMcpAccessChange(call.db, { principal: call.principal, workspace: call.workspace, kind: "chat", id: args.chat_id, action: args.action, granteeUserId, role });
        return mcpText({ chat_id: args.chat_id, action: args.action, email: normalizeEmail(args.email), role });
    },
});
