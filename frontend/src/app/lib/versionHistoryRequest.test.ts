import { describe, expect, it, vi } from "vitest";
import { activateIfOpen, onVersionHistoryRequest, openVersionHistory, requestVersionHistory, takeVersionHistoryRequest } from "./versionHistoryRequest";

describe("versionHistoryRequest: «Abrir historial de versiones» reaches the picker of that document's tab", () => {
    it("tells a picker that is already there, and only the one asked for", () => {
        const mine = vi.fn(() => true);
        const stop = onVersionHistoryRequest(mine);
        expect(requestVersionHistory("d1")).toBe(true);
        expect(mine).toHaveBeenCalledWith("d1");
        stop();
        expect(requestVersionHistory("d1")).toBe(false);
        expect(mine).toHaveBeenCalledTimes(1);
    });

    it("holds the request for a picker that mounts a moment later, once, and not forever", () => {
        vi.useFakeTimers();
        requestVersionHistory("d2");
        expect(takeVersionHistoryRequest("other")).toBe(false);
        expect(takeVersionHistoryRequest("d2")).toBe(true);
        expect(takeVersionHistoryRequest("d2")).toBe(false);
        requestVersionHistory("d3");
        vi.advanceTimersByTime(6000);
        expect(takeVersionHistoryRequest("d3")).toBe(false);
        vi.useRealTimers();
    });

    it("is not held at all when nothing is going to show the picker (no stray menu later), and a held one goes to the document that asked", () => {
        expect(requestVersionHistory("d4", false)).toBe(false);
        expect(takeVersionHistoryRequest("d4")).toBe(false);
        requestVersionHistory("d5");
        requestVersionHistory("d6", false);
        expect(takeVersionHistoryRequest("d5")).toBe(false);
    });
});

describe("openVersionHistory (568-N1): the viewer is brought forward before the picker is asked", () => {
    it("with the tab open: activate first, then the picker opens; the document is not reopened", () => {
        const calls: string[] = [];
        const stop = onVersionHistoryRequest(() => (calls.push("picker"), true));
        const open = vi.fn();
        openVersionHistory("dh1", { activate: () => (calls.push("activate"), true), open });
        stop();
        expect(calls).toEqual(["activate", "picker"]);
        expect(open).not.toHaveBeenCalled();
    });

    it("a tab that is open but not the visible one: activated, and the request is held for its picker", () => {
        const open = vi.fn();
        openVersionHistory("dh2", { activate: () => true, open });
        expect(open).not.toHaveBeenCalled();
        expect(takeVersionHistoryRequest("dh2")).toBe(true);
    });

    it("no open tab: the document is opened (version untouched) and the request is held for its picker", () => {
        const open = vi.fn();
        openVersionHistory("dh3", { activate: () => false, open });
        expect(open).toHaveBeenCalledTimes(1);
        expect(takeVersionHistoryRequest("dh3")).toBe(true);
    });

    it("nothing can show the document: nothing is held, so the picker does not open by itself later", () => {
        openVersionHistory("dh4", {});
        expect(takeVersionHistoryRequest("dh4")).toBe(false);
    });
});

describe("activateIfOpen (568-N2): the production «activate the tab» callbacks", () => {
    it("moves nothing and says false when the document has no open tab", () => {
        const bring = vi.fn();
        expect(activateIfOpen(false, bring)).toBe(false);
        expect(bring).not.toHaveBeenCalled();
    });

    it("brings the viewer forward and says true when the tab is open", () => {
        const bring = vi.fn();
        expect(activateIfOpen(true, bring)).toBe(true);
        expect(bring).toHaveBeenCalledTimes(1);
    });
});
