// How a LiTT MCP tool is declared, and what every call gets for free.
//
// A tool says the scope it needs, the rate lane it spends, whether it works
// in a workspace and in which mode it runs. `registerMcpTools` wraps it so
// that, in this order and for every call:
//
//   1. the grant must hold the tool's scope (the HTTP gate already answered
//      403 insufficient_scope; this is the second lock);
//   2. the workspace it names must be one the person can open RIGHT NOW (the
//      principal was revalidated for this request), and a tool that runs the
//      client's own AI (mode B) is refused in an apprentice's firm;
//   3. a tool that writes, spends or reads document text writes its
//      audit_events row first and does not run without it;
//   4. the handler runs; whatever it throws reaches the client as a short,
//      authored error, never a stack, a SQL message or a path;
//   5. one mcp_tool_calls row records the outcome and the time.
//
// Tools that read the database do it through the services the web uses; this
// module never queries tables for them.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createServerSupabase, type Db } from "../../lib/supabase";
import {
    findPersonalWorkspaceDisabled,
    PERSONAL_WORKSPACE_DISABLED,
    PERSONAL_WORKSPACE_DISABLED_DETAIL,
    withRequestPrincipal,
} from "../../lib/managedAccounts";
import { reportError } from "../../lib/observability/report";
import { rateLimitedBody } from "../../lib/httpError";
import type { McpScope } from "./mcp.config";
import {
    recordMcpAuditEvent,
    recordMcpToolCall,
    type McpAuditRefs,
    type McpCallOutcome,
} from "./mcp.calls";
import { authoriseAuditRefs } from "./mcp.auditRefs";
import { takeGrantBudget, type McpLane } from "./mcp.limits";
import { acquireHeavySlot, type HeavyClass, type HeavyHold, type HeavyLease } from "./mcp.heavy";
import { assertAal2Grant } from "./mcp.mfaGate";
import { loadConfirmedEmail, modeOf, type McpMode, type McpPrincipal } from "./mcp.principal";

/**
 * The most characters one tool result may carry: the text of `content` plus
 * `structuredContent` and `_meta` as serialized (the files of
 * `export_documents` have their own limit in bytes). Claude Code refuses results past
 * ~25 000 tokens (design §9), and a long reply costs the person's context for
 * nothing: tools page and truncate on their own, and this is the net under them.
 */
export const MCP_MAX_RESULT_CHARS = 100_000;

/** An expected failure: its code and text are authored here, so they are safe to show. */
export class McpToolError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly suggestedAction?: string,
        /** A refusal that is only about timing: the same call may work later. */
        readonly retry?: { retryAfterSeconds: number },
        /** `edit_ids`: the changes the refusal is about, for a panel to point at without reading the message. */
        readonly data?: { edit_ids?: readonly string[] },
    ) {
        super(message);
        this.name = "McpToolError";
    }
}

export type McpToolContent = { type: "text"; text: string };
/** One file inside a result, the way the protocol puts a binary document there (an embedded resource). */
export type McpToolFile = { uri: string; mimeType: string; blob: string };
/**
 * `files` is only for `export_documents`: the documents the person chose, after
 * their confirmation. `registerMcpTools` adds each to the reply as an embedded
 * resource, after the text and in this order.
 */
export type McpToolOutput = {
    content: McpToolContent[];
    isError?: boolean;
    files?: McpToolFile[];
    /** Both reach the client as they are, and MCP_MAX_RESULT_CHARS counts them serialized, with `content`. */
    structuredContent?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
};

/** MCP Apps: the view a tool shows and who may call it (`_meta.ui` in tools/list). */
export type McpToolUi = { resourceUri?: string; visibility?: ("model" | "app")[] };

/** What a handler gets besides its arguments. */
export type McpCall = {
    /** The service-role client: only for passing to the services the web uses. */
    db: Db;
    /**
     * The person's confirmed address ("" when none), the same authorization
     * input `requireAuth` hands the web routes. Read once per call, on demand.
     */
    userEmail: () => Promise<string>;
    principal: McpPrincipal;
    /** The workspace of this call (`usesWorkspace` tools), already checked live; null otherwise. */
    workspace: string | null;
    /** The mode this call runs in: the workspace's own, or the grant's strictest. */
    mode: McpMode;
    /** For a heavy tool: say here that its work goes on after the call returns (mcp.heavy.ts). */
    heavy?: HeavyHold;
};

export type McpToolSpec<S extends z.ZodObject = z.ZodObject> = {
    name: string;
    title: string;
    description: string;
    inputSchema: S;
    /** The permission the connection must hold. */
    scope: McpScope;
    /** `read` for lookups; `write` for anything that writes, runs an engine, spends or chats. */
    lane: McpLane;
    readOnly: boolean;
    /**
     * Only a tool that deletes or overwrites says so (design §4: R3). Adding a
     * document or a note is `false`: `readOnlyHint: false, destructiveHint: false`.
     */
    destructive?: boolean;
    /**
     * Repeating the same call changes nothing more than the first did (the
     * client may retry it safely). Only a tool that writes needs to say so.
     */
    idempotent?: boolean;
    /**
     * `strict` for a call that writes, spends or takes document text out, and
     * for one whose row LiTT reads later (the matter's brief): an
     * audit_events row (surface 'mcp') is written first and the call does
     * not run without it. `call` records mcp_tool_calls only.
     */
    audit: "call" | "strict";
    /**
     * Declared by every tool that starts heavy work (an LLM turn, a tabular or
     * playbook run, a comparison, a conversion, a reading, a split): `sync`
     * when the work is the call, `background` when it goes on after it. Such a
     * call is refused with `heavy_jobs_busy` when the person has 2 heavy jobs
     * running or 4 are (design §9.4, mcp.heavy.ts). Light tools leave it out.
     */
    heavy?: HeavyClass;
    /** The tool takes an optional `workspace` argument (default: the grant's default). */
    usesWorkspace?: boolean;
    /**
     * For a tool that names a resource (a matter, a document) rather than a
     * workspace: finds the resource's workspace through the services the web
     * uses and throws `McpToolError` when the person cannot open it or this
     * connection does not cover its workspace. Runs before the audit row, so
     * the row carries the right firm.
     */
    resolveWorkspace?: (args: z.infer<S>, call: McpCall) => Promise<string>;
    /** `B` = the client's own AI does the work; refused where the person is an apprentice. */
    mode?: McpMode;
    /**
     * `aal2`: the web asks for the second factor on the route this tool stands
     * for (`requireMfaIfEnrolled`), and a tool call cannot answer that prompt.
     * The grant answers it instead: it is enabled only for a connection made
     * with the second factor (mcp.mfaGate.ts). Declared only by tools listed in
     * MCP_AAL2_ACTIONS, and checked against the web's routes by the catalog test.
     */
    mfa?: "aal2";
    ui?: McpToolUi;
    /** Ids a `strict` audit row records about the call (never names, text or secrets). */
    auditRefs?: (args: z.infer<S>) => McpAuditRefs;
    handler: (args: z.infer<S>, call: McpCall) => Promise<McpToolOutput>;
};

// The registry holds specs of any input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyMcpTool = McpToolSpec<any>;

export function defineMcpTool<S extends z.ZodObject>(spec: McpToolSpec<S>): McpToolSpec<S> {
    return spec;
}

export const mcpText = (value: unknown): McpToolOutput => ({
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
});

export function failureOutput(
    code: string,
    detail: string,
    suggestedAction?: string,
    retry?: { retryAfterSeconds: number },
    data?: McpToolError["data"],
): McpToolOutput {
    return {
        isError: true,
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    code,
                    detail,
                    ...(suggestedAction ? { suggested_action: suggestedAction } : {}),
                    ...(retry ? { retryable: true, retry_after_seconds: retry.retryAfterSeconds } : {}),
                    ...data,
                }),
            },
        ],
    };
}

/** The whole reply as it leaves, but for `files`: what MCP_MAX_RESULT_CHARS measures. */
export function resultChars({ content, structuredContent, _meta }: McpToolOutput): number {
    const serialized = (value: unknown) => (value === undefined ? 0 : JSON.stringify(value).length);
    return content.reduce((total, part) => total + part.text.length, 0) + serialized(structuredContent) + serialized(_meta);
}

// The services the web uses read "who is asking" from the request's principal
// (managed accounts); a tool call is one request, so it runs inside one.
function runTool(tool: AnyMcpTool, principal: McpPrincipal, args: unknown): Promise<McpToolOutput> {
    return withRequestPrincipal(
        { userId: principal.userId, personalWorkspaceDisabled: principal.personalWorkspaceDisabled },
        () => runToolInPrincipal(tool, principal, args),
    );
}

async function runToolInPrincipal(tool: AnyMcpTool, principal: McpPrincipal, args: unknown): Promise<McpToolOutput> {
    const db = createServerSupabase();
    let email: Promise<string> | null = null;
    let lease: HeavyLease | null = null;
    const callOf = (): McpCall => ({
        db,
        userEmail: () => (email ??= loadConfirmedEmail(db, principal.userId)),
        principal,
        workspace,
        mode,
        ...(lease ? { heavy: { hold: lease.hold } } : {}),
    });
    const started = performance.now();
    let workspace: string | null = null;
    let mode: McpMode = principal.mode;
    const finish = async (outcome: McpCallOutcome, errorCode?: string) =>
        recordMcpToolCall(db, {
            tool: tool.name,
            grantId: principal.grantId,
            userId: principal.userId,
            clientId: principal.clientId,
            workspace,
            mode,
            outcome,
            errorCode,
            latencyMs: performance.now() - started,
        });

    try {
        if (!principal.scopes.includes(tool.scope)) {
            await finish("denied", "insufficient_scope");
            return failureOutput("insufficient_scope", "This connection does not have the permission this tool needs.");
        }
        if (tool.resolveWorkspace) {
            // The resource the call names decides the workspace (and the fence).
            const resolved = await tool.resolveWorkspace(args, callOf());
            if (!principal.workspaces.some((w) => w.id === resolved))
                throw new McpToolError("not_found", "That item was not found.");
            workspace = resolved;
            mode = modeOf(principal, workspace);
        } else if (tool.usesWorkspace) {
            const requested = (args as { workspace?: unknown } | null)?.workspace;
            workspace = typeof requested === "string" && requested ? requested : principal.defaultWorkspace;
            if (!principal.workspaces.some((w) => w.id === workspace)) {
                // The id is caller input: it is not recorded.
                workspace = null;
                await finish("denied", "workspace_not_found");
                return failureOutput(
                    "workspace_not_found",
                    "That workspace is not part of this connection or you can no longer open it.",
                    "Pick one of the workspaces listed by whoami.",
                );
            }
            mode = modeOf(principal, workspace);
        }
        // The web's second factor, answered by the connection (before any audit row or work).
        if (tool.mfa === "aal2") {
            const refused = await assertAal2Grant(db, principal);
            if (refused) {
                await finish("denied", refused.code);
                return failureOutput(refused.code, refused.message, refused.suggestedAction);
            }
        }
        if (tool.mode === "B" && mode === "A") {
            await finish("denied", "mode_not_available");
            return failureOutput(
                "mode_not_available",
                "In this workspace your training stage allows LiTT to run the work, not your own AI.",
                "Use the tool that lets LiTT run it.",
            );
        }
        // Before the audit row and before anything starts: a refusal leaves nothing behind.
        if (tool.heavy) {
            const taken = await acquireHeavySlot(principal.userId, tool.name);
            if ("refusal" in taken) {
                await finish("rate_limited", taken.refusal.code);
                return failureOutput(taken.refusal.code, taken.refusal.detail, taken.refusal.suggestedAction, {
                    retryAfterSeconds: taken.refusal.retryAfterSeconds,
                });
            }
            lease = taken.lease;
        }
        if (tool.audit === "strict") {
            try {
                await recordMcpAuditEvent(db, {
                    principal,
                    tool: tool.name,
                    workspace,
                    // Only what this call was authorised to act on in its workspace.
                    refs: await authoriseAuditRefs(callOf(), workspace, tool.auditRefs?.(args)),
                });
            } catch (error) {
                reportError(error, { tags: { component: "mcp", operation: "mcp.audit_event" } });
                await finish("error", "audit_unavailable");
                return failureOutput(
                    "audit_unavailable",
                    "The action could not be recorded, so it was not run. Try again in a moment.",
                );
            }
        }
        const output = await tool.handler(args, callOf());
        if (resultChars(output) > MCP_MAX_RESULT_CHARS) {
            await finish("error", "result_too_large");
            return failureOutput(
                "result_too_large",
                "The result is larger than one reply can carry.",
                "Ask for a smaller page or a narrower range.",
            );
        }
        await finish(output.isError ? "error" : "ok", output.isError ? "tool_error" : undefined);
        return output;
    } catch (error) {
        // A service refused personal content to a firm-managed account.
        if (findPersonalWorkspaceDisabled(error)) {
            await finish("denied", PERSONAL_WORKSPACE_DISABLED);
            return failureOutput(PERSONAL_WORKSPACE_DISABLED, PERSONAL_WORKSPACE_DISABLED_DETAIL);
        }
        if (error instanceof McpToolError) {
            await finish("error", error.code);
            return failureOutput(error.code, error.message, error.suggestedAction, error.retry, error.data);
        }
        reportError(error, { tags: { component: "mcp", operation: "mcp.tool" }, extra: { tool: tool.name } });
        await finish("error", "internal_error");
        return failureOutput("internal_error", "LiTT could not complete this request.");
    } finally {
        // Success, error or abort: a sync job's slot ends with the call; a
        // background one stays until its probe says it is over.
        lease?.release();
    }
}

/**
 * One tool, run for this grant as `tools/call` runs it: arguments checked
 * against the tool's schema, then the scope, the live workspace fence, the
 * strict audit row, the handler and the call record, in that order. The prompts
 * and resources of mcp.context.ts read through here, so they have no
 * authorization path of their own.
 */
export async function runMcpTool(tool: AnyMcpTool, principal: McpPrincipal, args: unknown): Promise<McpToolOutput> {
    const parsed = (tool.inputSchema as z.ZodObject).safeParse(args);
    if (!parsed.success) return failureOutput("invalid_arguments", "The request is not valid.");
    return runTool(tool, principal, parsed.data);
}

// The flat key is what ext-apps 2.2.0 `registerAppTool` also writes, for hosts that predate `_meta.ui`.
const uiMeta = (ui: McpToolUi) => ({ ui, ...(ui.resourceUri ? { "ui/resourceUri": ui.resourceUri } : {}) });

/** Register the tools the grant may use; the rest do not appear in tools/list. */
export function registerMcpTools(
    server: McpServer,
    tools: readonly AnyMcpTool[],
    principal: McpPrincipal,
): void {
    for (const tool of tools) {
        if (!principal.scopes.includes(tool.scope)) continue;
        server.registerTool(
            tool.name,
            {
                title: tool.title,
                description: tool.description,
                inputSchema: tool.inputSchema,
                annotations: {
                    readOnlyHint: tool.readOnly,
                    destructiveHint: tool.destructive ?? false,
                    ...(tool.idempotent === undefined ? {} : { idempotentHint: tool.idempotent }),
                    // LiTT only talks to the person's own data.
                    openWorldHint: false,
                },
                ...(tool.ui ? { _meta: uiMeta(tool.ui) } : {}),
            },
            async (args: unknown) => {
                const { files, ...output } = await runTool(tool, principal, args);
                if (!files?.length) return output;
                return { ...output, content: [...output.content, ...files.map((resource) => ({ type: "resource" as const, resource }))] };
            },
        );
    }
}

export type McpRefusal = {
    status: 403 | 429;
    headers: Record<string, string>;
    body: Record<string, unknown>;
    /** What to record in mcp_tool_calls. */
    tool: string;
    outcome: "denied" | "rate_limited";
    errorCode: string;
};

function messagesOf(body: unknown): { method?: unknown; params?: unknown }[] {
    const list = Array.isArray(body) ? body : [body];
    return list.filter((m): m is { method?: unknown; params?: unknown } => !!m && typeof m === "object");
}

/**
 * Before the SDK sees the request: the scope of every tool it calls, and the
 * grant's budget for each message. A tool the registry does not know is left
 * to the SDK to answer (it counts as a read).
 */
export function preflightMcpRequest(
    tools: readonly AnyMcpTool[],
    principal: McpPrincipal,
    body: unknown,
    resourceMetadataUrl: string,
): McpRefusal | null {
    const messages = messagesOf(body).filter((m) => typeof m.method === "string");
    // Scopes first, so a refused call does not spend budget.
    for (const message of messages) {
        if (message.method !== "tools/call") continue;
        const name = (message.params as { name?: unknown } | undefined)?.name;
        const tool = typeof name === "string" ? tools.find((t) => t.name === name) : undefined;
        if (tool && !principal.scopes.includes(tool.scope))
            return {
                status: 403,
                headers: {
                    "WWW-Authenticate": `Bearer error="insufficient_scope", error_description="This connection does not have the permission this tool needs.", scope="${tool.scope}", resource_metadata="${resourceMetadataUrl}"`,
                },
                body: {
                    error: "insufficient_scope",
                    error_description: "This connection does not have the permission this tool needs.",
                },
                tool: tool.name,
                outcome: "denied",
                errorCode: "insufficient_scope",
            };
    }
    for (const message of messages) {
        const name = (message.params as { name?: unknown } | undefined)?.name;
        const tool =
            message.method === "tools/call" && typeof name === "string"
                ? tools.find((t) => t.name === name)
                : undefined;
        // Every other method spends the read budget, `tasks/get` and `tasks/update` included; a cancel can stop work, so it is a write.
        const decision = takeGrantBudget(principal.grantId, tool?.lane ?? (message.method === "tasks/cancel" ? "write" : "read"));
        if (!decision.allowed)
            return {
                status: 429,
                headers: { "Retry-After": String(decision.retryAfterSeconds) },
                body: rateLimitedBody("Too many requests on this connection. Please try again shortly."),
                tool: tool?.name ?? "(protocol)",
                outcome: "rate_limited",
                errorCode: "rate_limited",
            };
    }
    return null;
}
