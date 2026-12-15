// The reader of a task that has no `get_*` tool of its own (mcp.tasks.ts): the
// state of a playbook draft or import started from a connected app. It is NOT
// in the catalog, so `tools/list` never offers it and `tools/call` does not
// know it. It runs through the same toolkit as every tool (`runMcpTool`): the
// permission, the live workspace fence and the call record are the toolkit's,
// and it reads only the caller's own attempt, as the web's page does.

import { z } from "zod";
import { defineMcpTool, mcpText, McpToolError, type AnyMcpTool } from "./mcp.tools";
import { attemptView, readAttempt } from "./mcp.tools.playbookDraft";
import { documentWorkspace, idSchema } from "./mcp.toolkit";

export const readPlaybookImportForTask = defineMcpTool({
    name: "task_read_playbook_import",
    title: "Read a playbook draft or import started from this connection",
    description: "Internal: the state of a draft or an import a task follows. Not part of the tools a client lists.",
    inputSchema: z.object({
        import_id: idSchema("import_id"),
        /** A draft: the workspace it was written in. */
        workspace: z.string().max(100).optional(),
        /** An import: the document it read, which decides the workspace. */
        document_id: idSchema("document_id").optional(),
    }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    resolveWorkspace: async (args, call) => {
        if (args.document_id) return documentWorkspace(call, args.document_id);
        const workspace = args.workspace || call.principal.defaultWorkspace;
        if (!call.principal.workspaces.some((w) => w.id === workspace)) throw new McpToolError("not_found", "That item was not found.");
        return workspace;
    },
    handler: async (args, call) => mcpText(attemptView(await readAttempt(call, args.import_id))),
});

/**
 * A tool that only answers whether the caller may open what `reader` reads, with
 * the reader's own permission and its own workspace check (`resolveWorkspace`),
 * and nothing else: no text, no citation, no egress or audit row of content.
 * `tasks/cancel` and `tasks/update` use it to judge ownership without reading.
 */
export function ownershipProbeOf(reader: AnyMcpTool): AnyMcpTool {
    return defineMcpTool({
        name: `task_probe_${reader.name}`,
        title: `Check access to what ${reader.name} reads`,
        description: "Internal: whether a task's run can be opened. Not part of the tools a client lists.",
        inputSchema: reader.inputSchema,
        scope: reader.scope,
        lane: "read",
        readOnly: true,
        audit: "call",
        resolveWorkspace: reader.resolveWorkspace,
        handler: async () => mcpText({ accessible: true }),
    });
}
