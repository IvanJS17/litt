// The panels LiTT serves (MCP Apps, extension `io.modelcontextprotocol/ui`):
// one fixed HTML view per `ui://` address, the same bytes for everybody. A tool
// shows one by naming it in its `ui.resourceUri`; mcp.resources.ts lists and
// serves what is here and nothing else.

export const PANEL_MIME = "text/html;profile=mcp-app";

export type McpPanel = { uri: string; name: string; title: string; description: string; html: string };

export const MCP_PANELS: readonly McpPanel[] = [];
