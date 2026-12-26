import { describe, expect, it } from "vitest";
import { CHANGES_PANEL_HTML } from "../mcp.panel.changes.view";

// The client renders the view under a CSP with no network (MCP Apps). What it
// does there is checked in a browser by e2e/mcp-changes-panel.spec.ts.
describe("the view of the pending changes", () => {
    it("is self-contained: no address, no external script, style or image", () => {
        expect(CHANGES_PANEL_HTML).not.toMatch(/https?:\/\//i);
        expect(CHANGES_PANEL_HTML).not.toMatch(/\bsrc\s*=/i);
        expect(CHANGES_PANEL_HTML).not.toMatch(/<link\b/i);
        expect(CHANGES_PANEL_HTML).not.toMatch(/@import|url\(/i);
        expect(CHANGES_PANEL_HTML).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket/);
    });

    it("writes nothing as markup, runs no text as code and keeps nothing", () => {
        expect(CHANGES_PANEL_HTML).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
        expect(CHANGES_PANEL_HTML).not.toMatch(/\beval\s*\(|new Function/);
        expect(CHANGES_PANEL_HTML).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
    });
});
