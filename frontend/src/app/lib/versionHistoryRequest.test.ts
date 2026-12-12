import { describe, expect, it, vi } from "vitest";
import { onVersionHistoryRequest, requestVersionHistory, takeVersionHistoryRequest } from "./versionHistoryRequest";

describe("versionHistoryRequest: «Abrir historial de versiones» reaches the picker of that document's tab", () => {
    it("tells a picker that is already there, and only the one asked for", () => {
        const mine = vi.fn();
        const stop = onVersionHistoryRequest(mine);
        requestVersionHistory("d1");
        expect(mine).toHaveBeenCalledWith("d1");
        stop();
        requestVersionHistory("d1");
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
});
