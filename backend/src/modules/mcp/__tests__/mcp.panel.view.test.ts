import { describe, expect, it } from "vitest";
import { PANEL_TEST_HTML } from "../mcp.panel.view";

// The client renders the view under a CSP with no network (MCP Apps). What it
// does there is checked in a browser against the official host, outside the repo.
describe("the panel test's view", () => {
    it("is self-contained: no address, no external script, style or image", () => {
        expect(PANEL_TEST_HTML).not.toMatch(/https?:\/\//i);
        expect(PANEL_TEST_HTML).not.toMatch(/\bsrc\s*=/i);
        expect(PANEL_TEST_HTML).not.toMatch(/<link\b/i);
        expect(PANEL_TEST_HTML).not.toMatch(/@import|url\(/i);
    });

    it("opens with the handshake of MCP Apps and stays under 40 KB", () => {
        expect(PANEL_TEST_HTML).toContain('request("ui/initialize"');
        expect(Buffer.byteLength(PANEL_TEST_HTML)).toBeLessThanOrEqual(40 * 1024);
    });

    it("writes nothing as markup", () => {
        expect(PANEL_TEST_HTML).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    });
});
