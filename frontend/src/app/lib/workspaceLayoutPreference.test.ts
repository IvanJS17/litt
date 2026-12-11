import { afterEach, describe, expect, it, vi } from "vitest";
import {
    DEFAULT_WORKSPACE_LAYOUT,
    WORKSPACE_LAYOUT_STORAGE_KEY,
    readWorkspaceLayout,
    saveWorkspaceLayout,
} from "./workspaceLayoutPreference";

afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
});

describe("workspace layout preference", () => {
    it("is the viewer in the center, shown, until one is saved", () => {
        expect(WORKSPACE_LAYOUT_STORAGE_KEY).toBe("litt:workspace-layout");
        expect(readWorkspaceLayout()).toEqual({
            documentPosition: "center",
            documentHidden: false,
        });
    });

    it("restores what was saved", () => {
        saveWorkspaceLayout({ documentPosition: "side", documentHidden: true });
        expect(localStorage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY)).toBe(
            '{"documentPosition":"side","documentHidden":true}',
        );
        expect(readWorkspaceLayout()).toEqual({
            documentPosition: "side",
            documentHidden: true,
        });
    });

    it.each([
        ["not JSON", "{oops"],
        ["null", "null"],
        ["a number", "3"],
        ["an unknown position", '{"documentPosition":"left","documentHidden":false}'],
        ["a non-boolean hidden", '{"documentPosition":"side","documentHidden":"yes"}'],
        ["missing fields", "{}"],
    ])("falls back to the default for %s", (_name, stored) => {
        localStorage.setItem(WORKSPACE_LAYOUT_STORAGE_KEY, stored);
        expect(readWorkspaceLayout()).toEqual(DEFAULT_WORKSPACE_LAYOUT);
    });

    it("falls back to the default when storage throws on read", () => {
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new DOMException("blocked", "SecurityError");
        });
        expect(readWorkspaceLayout()).toEqual(DEFAULT_WORKSPACE_LAYOUT);
    });

    it("works for the session when storage throws on write", () => {
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("full", "QuotaExceededError");
        });
        expect(() =>
            saveWorkspaceLayout({ documentPosition: "side", documentHidden: false }),
        ).not.toThrow();
    });
});
