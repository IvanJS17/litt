// The panels LiTT serves (MCP Apps, extension `io.modelcontextprotocol/ui`):
// one fixed HTML view per `ui://` address, the same bytes for everybody. A tool
// shows one by naming it in its `ui.resourceUri`; mcp.resources.ts lists and
// serves what is here and nothing else.

import { CHANGES_PANEL_HTML } from "./mcp.panel.changes.view";

export const PANEL_MIME = "text/html;profile=mcp-app";

export type McpPanel = { uri: string; name: string; title: string; description: string; html: string };

/** The view of review_document_changes. */
export const CHANGES_PANEL_URI = "ui://litt/document-changes.html";

export const MCP_PANELS: readonly McpPanel[] = [
    {
        uri: CHANGES_PANEL_URI,
        name: "document-changes",
        title: "LiTT pending changes",
        description: "Shows a document's pending changes to the person; it holds no document text.",
        html: CHANGES_PANEL_HTML,
    },
];
