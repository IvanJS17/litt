// The temporary panel test (MCP Apps, extension `io.modelcontextprotocol/ui`):
// does a LiTT panel show inside the person's AI app, which parts of a tool
// result reach it, and can it call a tool back. It reads and changes nothing
// and carries no document text. The view is in mcp.panel.view.ts and the
// resource is served by mcp.resources.ts. All three go when the real panel
// exists (docs/followups.md).

import { z } from "zod";
import { defineMcpTool, mcpText } from "./mcp.tools";

export const PANEL_TEST_MIME = "text/html;profile=mcp-app";
export const PANEL_TEST_URI = "ui://litt/panel-test.html";

export const showPanelTestTool = defineMcpTool({
    name: "show_panel_test",
    title: "Show the LiTT panel test",
    description:
        "Temporary test of LiTT's panel: shows a sample panel with invented changes, in applications that show panels. It reads no document and changes nothing. | Prueba temporal del panel de LiTT: muestra un panel de ejemplo con cambios inventados, en las aplicaciones que muestran paneles. No lee ningún documento ni cambia nada.",
    inputSchema: z.object({}),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    ui: { resourceUri: PANEL_TEST_URI },
    handler: async () => ({
        ...mcpText(
            "LiTT showed its panel test. If you do not see a panel next to this reply, this application does not show LiTT panels yet. It is a sample: it reads and changes no document.",
        ),
        // Markers the panel looks for, to tell which channels reach it.
        structuredContent: { panel_test: "structured" },
        _meta: { "litt/panel_test": "meta" },
    }),
});

export const answerPanelTestTool = defineMcpTool({
    name: "answer_panel_test",
    title: "Answer the LiTT panel test",
    description:
        "Temporary test of LiTT's panel: what the panel's sample buttons call. It only says which choice arrived; it reads no document and changes nothing. | Prueba temporal del panel de LiTT: es lo que llaman los botones de ejemplo del panel. Solo dice qué elección llegó; no lee ningún documento ni cambia nada.",
    inputSchema: z.object({ choice: z.enum(["accept", "reject"]) }),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    // Only for the panel: a client that honors it hides the tool from the model.
    ui: { resourceUri: PANEL_TEST_URI, visibility: ["app"] },
    handler: async ({ choice }) => mcpText(`LiTT received the choice "${choice}". This is a test: nothing changed.`),
});
