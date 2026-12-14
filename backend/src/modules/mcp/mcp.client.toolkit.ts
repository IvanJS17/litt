// How a tool of the client's MCP is declared and what every call gets for free (C7-6). It is a toolkit of its own: no tool of the
// lawyers' catalog is reachable from `/client-mcp`, and nothing here knows a workspace, a mode or a firm user.
//
// A tool says the scope it needs and the rate lane it spends (the send of a draft and a question to Donna are `write`; reading is `read`).
// `registerClientTools` wraps it so that, in this order and for every call: the connection must hold the tool's scope; the handler runs; whatever
// it throws reaches the AI as a short, authored error (never a stack, a SQL message, a path or a reason Donna handed a question on);
// and one mcp_tool_calls row records the outcome and the time (never the arguments or the answer).

import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import { createServerSupabase, type Db } from "../../lib/supabase";
import { reportError } from "../../lib/observability/report";
import { rateLimitedBody } from "../../lib/httpError";
import { mcpConfig, type ClientMcpScope } from "./mcp.config";
import { recordMcpToolCall, type McpCallOutcome } from "./mcp.calls";
import { takeGrantBudget, type McpLane } from "./mcp.limits";
import { failureOutput, McpToolError, MCP_MAX_RESULT_CHARS, type McpRefusal, type McpToolOutput } from "./mcp.tools";
import type { ClientMcpPrincipal } from "./mcp.client.principal";

export type ClientMcpCall = { db: Db; principal: ClientMcpPrincipal };

export type ClientToolSpec<S extends z.ZodObject = z.ZodObject> = {
    name: string;
    title: string;
    description: string;
    inputSchema: S;
    /** The permission the connection must hold. */
    scope: ClientMcpScope;
    /** `read` for lookups; `write` for what writes or spends (a question to Donna, a draft sent). */
    lane: McpLane;
    readOnly: boolean;
    /** Repeating the same call changes nothing more than the first did. */
    idempotent?: boolean;
    handler: (args: z.infer<S>, call: ClientMcpCall) => Promise<McpToolOutput>;
};

// The registry holds specs of any input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyClientTool = ClientToolSpec<any>;

export function defineClientTool<S extends z.ZodObject>(spec: ClientToolSpec<S>): ClientToolSpec<S> {
    return spec;
}

async function runClientTool(tool: AnyClientTool, principal: ClientMcpPrincipal, args: unknown): Promise<McpToolOutput> {
    const db = createServerSupabase();
    const started = performance.now();
    const finish = async (outcome: McpCallOutcome, errorCode?: string) =>
        recordMcpToolCall(db, {
            tool: tool.name,
            grantId: principal.grantId,
            clientAccountId: principal.accountId,
            clientId: principal.clientId,
            outcome,
            errorCode,
            latencyMs: performance.now() - started,
        });
    try {
        if (!principal.scopes.includes(tool.scope)) {
            await finish("denied", "insufficient_scope");
            return failureOutput("insufficient_scope", "This connection does not have the permission this tool needs.");
        }
        const output = await tool.handler(args, { db, principal });
        if (output.content.some((part) => part.text.length > MCP_MAX_RESULT_CHARS)) {
            await finish("error", "result_too_large");
            return failureOutput("result_too_large", "The result is larger than one reply can carry.");
        }
        await finish(output.isError ? "error" : "ok", output.isError ? "tool_error" : undefined);
        return output;
    } catch (error) {
        if (error instanceof McpToolError) {
            await finish("error", error.code);
            return failureOutput(error.code, error.message, error.suggestedAction, error.retry);
        }
        reportError(error, { tags: { component: "mcp", operation: "mcp.client_tool" }, extra: { tool: tool.name } });
        await finish("error", "internal_error");
        return failureOutput("internal_error", "LiTT could not complete this request.");
    }
}

/** Register the tools the connection may use; the rest do not appear in tools/list. */
export function registerClientTools(server: McpServer, tools: readonly AnyClientTool[], principal: ClientMcpPrincipal): void {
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
                    destructiveHint: false,
                    ...(tool.idempotent === undefined ? {} : { idempotentHint: tool.idempotent }),
                    openWorldHint: false,
                },
            },
            async (args: unknown) => {
                const parsed = (tool.inputSchema as z.ZodObject).safeParse(args);
                if (!parsed.success) return failureOutput("invalid_arguments", "The request is not valid.");
                return runClientTool(tool, principal, parsed.data);
            },
        );
    }
}

function messagesOf(body: unknown): { method?: unknown; params?: unknown }[] {
    const list = Array.isArray(body) ? body : [body];
    return list.filter((m): m is { method?: unknown; params?: unknown } => !!m && typeof m === "object");
}

/** Before the SDK sees the request: the scope of every tool it calls, and the connection's budget for each message. */
export function preflightClientRequest(
    tools: readonly AnyClientTool[],
    principal: ClientMcpPrincipal,
    body: unknown,
): McpRefusal | null {
    const resourceMetadataUrl = mcpConfig().clientProtectedResourceMetadataUrl;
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
                body: { error: "insufficient_scope", error_description: "This connection does not have the permission this tool needs." },
                tool: tool.name,
                outcome: "denied",
                errorCode: "insufficient_scope",
            };
    }
    for (const message of messages) {
        const name = (message.params as { name?: unknown } | undefined)?.name;
        const tool = message.method === "tools/call" && typeof name === "string" ? tools.find((t) => t.name === name) : undefined;
        const decision = takeGrantBudget(principal.grantId, tool?.lane ?? "read", Date.now(), mcpConfig().clientRateLimits);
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
