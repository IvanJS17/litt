import { describe, expect, it, vi } from "vitest";
import { onVersionHistoryRequest, requestVersionHistory, takeVersionHistoryRequest } from "./versionHistoryRequest";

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
