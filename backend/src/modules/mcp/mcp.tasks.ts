// Long work as an MCP task (extension `io.modelcontextprotocol/tasks`, spec
// 2026-07-28), on the lawyers' endpoint only.
//
// When the client says in the request itself that it understands tasks, a
// tool that starts work which goes on after the call (`heavy: "background"`)
// and whose work is still running answers with a task instead of the first
// look at it. Everything else is as it was:
//
// - a client that did not declare the extension never sees a task: the tool's
//   answer is passed through untouched (the spec forbids a task for it);
// - an answer that is already final, or an error, is the tool's own answer.
//
// There is no task table. A task is a handle onto a run that already lives in
// the database (a chat turn, a tabular run, a playbook run, a scan reading, a
// draft or import), and its id says which `get_*` tool reads it and with which
// arguments. `tasks/get` runs THAT tool through `runMcpTool`, for the
// connection that asks: the same permission, the same workspace fence, the
// same release of text computed from documents (AGENTS.md security rules 2 and
// 3), the same call record. When the run is over, `result` is the answer that
// tool gave. The run is durable, so the task is durable: it survives a restart
// and a new session, and it lasts as long as the run's own record does
// (`ttlMs` is null).
//
// The id also names the connection (grant) that made it. Another connection of
// the same person, or of anyone else, finds nothing, and a revoked connection
// does not even reach this file (the bearer gate answers 401 first). An id the
// caller invents can only read what the caller could read by calling the
// `get_*` tool itself, so it needs no signature.
//
// `tasks/cancel` stops the work where LiTT can (a chat turn, a review thread's
// answer, a tabular run) by running the very `stop_*` tool for this connection,
// when the connection holds its permission; otherwise, and for runs LiTT cannot
// stop (playbook runs, drafts, imports, scan readings), it is acknowledged and the
// run ends by itself (the spec allows cooperative cancellation). `tasks/update`
// is acknowledged: no task of LiTT asks for input. Both judge ownership with a
// probe that reads no content, so they never record text as having left LiTT.
//
// The three methods are refused for a person who has not accepted the current
// Terms, as the other data methods are (mcp.endpoint.ts).

import {
    CLIENT_CAPABILITIES_META_KEY,
    INTERNAL_ERROR,
    INVALID_PARAMS,
    INVALID_REQUEST,
    ProtocolError,
    type ServerExtension,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { TERMS_ACCEPTANCE_REQUIRED_MCP_MESSAGE } from "../../lib/termsGate";
import type { McpPrincipal } from "./mcp.principal";
import { runMcpTool, type AnyMcpTool, type McpToolOutput } from "./mcp.tools";
import { getChatTurn, stopChatTurnTool } from "./mcp.tools.chat";
import { ownershipProbeOf, readPlaybookImportForTask } from "./mcp.tasks.readers";
import { getRetainerRequest } from "./mcp.tools.donna";
import { getPlaybookRunTool } from "./mcp.tools.playbooks";
import { getScanReadingStateTool } from "./mcp.tools.scans";
import { getTabularChatTurn, stopTabularChatTurn } from "./mcp.tools.tabularChats";
import { getTabularRunStatus, stopTabularRun } from "./mcp.tools.tabular";
import { POLL_AFTER_SECONDS } from "./mcp.toolkit";

export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export const TASK_METHODS = ["tasks/get", "tasks/update", "tasks/cancel"] as const;

const TASK_ID_PREFIX = "litt1.";
const POLL_INTERVAL_MS = POLL_AFTER_SECONDS * 1000;

// ---------------------------------------------------------------------------
// What each background tool hands over, and which tool follows it
// ---------------------------------------------------------------------------

/** A tool that reads where a run stands, and how its own answer says the run is still going. */
type Reader = {
    tool: AnyMcpTool;
    working: (answer: Record<string, unknown>) => boolean;
    /** The tool that stops this work, where LiTT has one, and the arguments it takes. */
    stop?: { tool: AnyMcpTool; args: (read: Record<string, string>) => Record<string, string> };
};

const statusIs = (word: string) => (answer: Record<string, unknown>) => answer.status === word;

export const READERS = {
    chat_turn: { tool: getChatTurn, working: statusIs("generating"), stop: { tool: stopChatTurnTool, args: (a) => ({ chat_id: a.chat_id, turn_id: a.turn_id }) } },
    tabular_chat_turn: {
        tool: getTabularChatTurn,
        working: statusIs("generating"),
        stop: { tool: stopTabularChatTurn, args: (a) => ({ review_id: a.review_id, chat_id: a.chat_id, turn_id: a.turn_id }) },
    },
    tabular_run: { tool: getTabularRunStatus, working: statusIs("running"), stop: { tool: stopTabularRun, args: (a) => ({ review_id: a.review_id }) } },
    playbook_run: { tool: getPlaybookRunTool, working: statusIs("running") },
    scan_reading: { tool: getScanReadingStateTool, working: statusIs("processing") },
    playbook_import: { tool: readPlaybookImportForTask, working: statusIs("running") },
    // The run tool says `pending`; the read says it inside the card.
    request_triage: { tool: getRetainerRequest, working: (answer) => answer.pending === true || objectOf(answer.triage)?.pending === true },
} satisfies Record<string, Reader>;

export type ReaderName = keyof typeof READERS;

/** What to read, and with which arguments, to follow the work a tool started. */
type Follow = { reader: ReaderName; args: Record<string, unknown>; answer: Record<string, unknown> };

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const objectOf = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** A chat turn the assistant is writing (a conversation, a matter's conversation, a skill, a quick action). */
const chatTurn = (answer: Record<string, unknown>): Follow | null => {
    const chat_id = text(answer.chat_id);
    const turn_id = text(answer.turn_id);
    return chat_id && turn_id ? { reader: "chat_turn", args: { chat_id, turn_id }, answer } : null;
};

const tabularRun = (answer: Record<string, unknown>): Follow | null => {
    const review_id = text(answer.review_id);
    return review_id ? { reader: "tabular_run", args: { review_id }, answer } : null;
};

/**
 * Every tool declared `heavy: "background"` has an entry here (a catalog test
 * keeps the two lists equal): a new background tool must say how it is followed
 * before it ships.
 */
export const TASK_FOLLOWS: Record<string, (answer: Record<string, unknown>, args: Record<string, unknown>) => Follow | null> = {
    start_chat: chatTurn,
    send_chat_message: chatTurn,
    start_project_chat: chatTurn,
    send_project_chat_message: chatTurn,
    run_quick_action: chatTurn,
    // An assistant skill is a chat turn; a tabular one made a review and started its run (`run` is the run's own answer).
    run_skill: (answer) => {
        if (answer.kind !== "tabular") return chatTurn(answer);
        const run = objectOf(answer.run) ?? {};
        return tabularRun({ review_id: answer.review_id ?? run.review_id, status: run.status });
    },
    send_tabular_chat_message: (answer) => {
        const review_id = text(answer.review_id);
        const chat_id = text(answer.chat_id);
        const turn_id = text(answer.turn_id);
        return review_id && chat_id && turn_id ? { reader: "tabular_chat_turn", args: { review_id, chat_id, turn_id }, answer } : null;
    },
    run_tabular_review: tabularRun,
    run_request_triage: (answer) => {
        const matter_id = text(answer.matter_id);
        const request_id = text(answer.request_id);
        return matter_id && request_id ? { reader: "request_triage", args: { matter_id, request_id }, answer } : null;
    },
    run_playbook_review: (answer) => {
        const run_id = text(answer.run_id);
        return run_id ? { reader: "playbook_run", args: { run_id }, answer } : null;
    },
    read_scanned_document: (answer, args) => {
        const document_id = text(answer.document_id) ?? text(args.document_id);
        return document_id ? { reader: "scan_reading", args: { document_id }, answer } : null;
    },
    create_playbook_draft: (answer, args) => {
        const import_id = text(answer.import_id);
        const workspace = text(args.workspace);
        return import_id ? { reader: "playbook_import", args: { import_id, ...(workspace ? { workspace } : {}) }, answer } : null;
    },
    import_playbook: (answer, args) => {
        const import_id = text(answer.import_id);
        const document_id = text(args.document_id);
        return import_id && document_id ? { reader: "playbook_import", args: { import_id, document_id }, answer } : null;
    },
};

// ---------------------------------------------------------------------------
// The task's id
// ---------------------------------------------------------------------------

const taskRefSchema = z.object({
    /** The connection that made the task. */
    g: z.string().min(1).max(100),
    r: z.enum(Object.keys(READERS) as [ReaderName, ...ReaderName[]]),
    a: z.record(z.string(), z.string().max(200)),
    /** Creation time, ms since 1970. */
    c: z.number().int().positive(),
});
export type TaskRef = z.infer<typeof taskRefSchema>;

export function encodeTaskId(ref: TaskRef): string {
    return TASK_ID_PREFIX + Buffer.from(JSON.stringify(ref), "utf8").toString("base64url");
}

/** The ref an id carries, or null for an id this server did not make. */
export function decodeTaskId(id: string): TaskRef | null {
    if (!id.startsWith(TASK_ID_PREFIX) || id.length > 2000) return null;
    try {
        const parsed = taskRefSchema.safeParse(JSON.parse(Buffer.from(id.slice(TASK_ID_PREFIX.length), "base64url").toString("utf8")));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// The task as the client sees it
// ---------------------------------------------------------------------------

const NOT_FOUND = "That task was not found.";

/** The first text part of a tool's answer, as JSON; null when it is not an object. */
function answerOf(output: McpToolOutput): Record<string, unknown> | null {
    const first = output.content[0]?.text;
    if (!first) return null;
    try {
        return objectOf(JSON.parse(first));
    } catch {
        return null;
    }
}

function taskFields(ref: TaskRef, working: boolean, now = Date.now()) {
    return {
        taskId: encodeTaskId(ref),
        status: working ? ("working" as const) : ("completed" as const),
        createdAt: new Date(ref.c).toISOString(),
        lastUpdatedAt: new Date(working ? ref.c : now).toISOString(),
        ttlMs: null,
        ...(working ? { pollIntervalMs: POLL_INTERVAL_MS } : {}),
    };
}

/** An error the read tool answered with: gone or not yours (not found), or LiTT could not tell (retry). */
function readFailure(output: McpToolOutput): ProtocolError {
    const code = (answerOf(output)?.code as string | undefined) ?? "";
    return code === "internal_error" || code === "audit_unavailable"
        ? new ProtocolError(INTERNAL_ERROR, "LiTT could not read this task right now. Try again in a moment.")
        : new ProtocolError(INVALID_PARAMS, NOT_FOUND);
}

/**
 * The task `taskId` for this connection, read now through the `get_*` tool that
 * follows it. An id that is not LiTT's, or that another connection made, is not found.
 */
async function readTask(principal: McpPrincipal, taskId: string) {
    const ref = decodeTaskId(taskId);
    if (!ref || ref.g !== principal.grantId) throw new ProtocolError(INVALID_PARAMS, NOT_FOUND);
    const reader: Reader = READERS[ref.r];
    const output = await runMcpTool(reader.tool, principal, ref.a);
    if (output.isError) throw readFailure(output);
    const answer = answerOf(output);
    const working = !!answer && reader.working(answer);
    // What the tool would have answered, as `tools/call` carries it (these tools return no file).
    const { content, structuredContent, _meta } = output;
    return { ref, working, result: { content, ...(structuredContent ? { structuredContent } : {}), ...(_meta ? { _meta } : {}) } };
}

/**
 * Whether this connection may open the run the task follows, judged by the
 * reader's own permission and workspace check but without reading any content
 * (so nothing is recorded as having left LiTT). Not found otherwise.
 */
async function ownTask(principal: McpPrincipal, taskId: string): Promise<{ ref: TaskRef; reader: Reader }> {
    const ref = decodeTaskId(taskId);
    if (!ref || ref.g !== principal.grantId) throw new ProtocolError(INVALID_PARAMS, NOT_FOUND);
    const reader: Reader = READERS[ref.r];
    const probe = PROBES[ref.r];
    const output = await runMcpTool(probe, principal, ref.a);
    if (output.isError) throw readFailure(output);
    return { ref, reader };
}

const PROBES = Object.fromEntries(Object.entries(READERS).map(([name, reader]) => [name, ownershipProbeOf(reader.tool)])) as Record<ReaderName, AnyMcpTool>;

/**
 * `tasks/cancel`: stops the work where LiTT can stop it, through the same tool a
 * client would call (its scope, its write lane, its standing check, its strict
 * audit row), and only if this connection holds that tool's permission. In every
 * other case it is acknowledged and the run ends by itself.
 */
async function cancelTask(principal: McpPrincipal, taskId: string): Promise<void> {
    const { ref, reader } = await ownTask(principal, taskId);
    const stop = reader.stop;
    if (!stop) return;
    // The request already spent the write budget (preflightMcpRequest counts `tasks/cancel` on the write lane).
    // The toolkit holds the stop tool's permission (a connection without it is refused there and nothing
    // stops), its standing check and its audit row. Already over, or refused: the acknowledgement is the same.
    await runMcpTool(stop.tool, principal, stop.args(ref.a));
}

/** True when the request itself declares the extension (never taken from an earlier request). */
function declaresTasks(envelope: unknown): boolean {
    const capabilities = objectOf(objectOf(envelope)?.[CLIENT_CAPABILITIES_META_KEY]);
    return objectOf(objectOf(capabilities?.extensions)?.[TASKS_EXTENSION]) !== null;
}

/**
 * The extension for one request's connection. Advertised as
 * `capabilities.extensions["io.modelcontextprotocol/tasks"]` in `server/discover`.
 */
export function tasksExtension(principal: McpPrincipal): ServerExtension {
    const refuseUntilTermsAccepted = () => {
        if (!principal.termsAccepted) throw new ProtocolError(INVALID_REQUEST, TERMS_ACCEPTANCE_REQUIRED_MCP_MESSAGE);
    };
    const params = z.object({ taskId: z.string().min(1).max(2000) });
    return {
        id: TASKS_EXTENSION,
        setup(ctx) {
            ctx.use("tools/call", async (request, context, next) => {
                const result = await next(request, context);
                if (!declaresTasks(context.mcpReq.envelope)) return result;
                const name = (request.params as { name?: unknown } | undefined)?.name;
                const follow = typeof name === "string" ? TASK_FOLLOWS[name] : undefined;
                if (!follow || (result as { isError?: unknown }).isError) return result;
                const content = (result as { content?: { type?: string; text?: unknown }[] }).content;
                const first = content?.[0]?.type === "text" && typeof content[0].text === "string" ? content[0].text : null;
                const answer = first ? answerOf({ content: [{ type: "text", text: first }] }) : null;
                const rawArgs = objectOf((request.params as { arguments?: unknown } | undefined)?.arguments) ?? {};
                const followed = answer ? follow(answer, rawArgs) : null;
                // Already over, or nothing to follow: the tool's own answer is the answer.
                if (!followed || !READERS[followed.reader].working(followed.answer)) return result;
                const ref: TaskRef = {
                    g: principal.grantId,
                    r: followed.reader,
                    a: Object.fromEntries(Object.entries(followed.args).map(([key, value]) => [key, String(value)])),
                    c: Date.now(),
                };
                return { resultType: "task", ...taskFields(ref, true) };
            });
            ctx.setRequestHandler("tasks/get", { params }, async ({ taskId }) => {
                refuseUntilTermsAccepted();
                const { ref, working, result } = await readTask(principal, taskId);
                return { ...taskFields(ref, working), ...(working ? {} : { result }) };
            });
            // Acknowledged, nothing more (see the top of this file). Ownership is judged as for tasks/get.
            ctx.setRequestHandler("tasks/cancel", { params }, async ({ taskId }) => {
                refuseUntilTermsAccepted();
                await cancelTask(principal, taskId);
                return {};
            });
            ctx.setRequestHandler(
                "tasks/update",
                { params: params.extend({ inputResponses: z.record(z.string(), z.unknown()).optional() }) },
                async ({ taskId }) => {
                    refuseUntilTermsAccepted();
                    await ownTask(principal, taskId);
                    return {};
                },
            );
        },
    };
}
