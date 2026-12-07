import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { act, renderHook } from "@testing-library/react";
import { isAbortError } from "@mike/client";
import { notifyError } from "@/app/lib/userFacingError";
import { getSnapshot, clearToasts } from "@mike/client";
import { isStepUpCancelled, setStepUpRunner, setStepUpWaiting, stepUpCancelled, useStepUpWaiting, withStepUp } from "./stepUpRunner";

describe("withStepUp", () => {
    afterEach(() => setStepUpRunner(null));

    it("runs the action as it is when no prompt is mounted", async () => {
        await expect(withStepUp(async () => "done")).resolves.toBe("done");
    });

    it("hands the action to the mounted prompt, and stops doing so when it unmounts", async () => {
        const seen = vi.fn();
        const runner: Parameters<typeof setStepUpRunner>[0] = (action) => {
            seen();
            return action();
        };
        setStepUpRunner(runner);
        await expect(withStepUp(async () => 1)).resolves.toBe(1);
        expect(seen).toHaveBeenCalledTimes(1);
        setStepUpRunner(null);
        await withStepUp(async () => 2);
        expect(seen).toHaveBeenCalledTimes(1);
    });
});

describe("useStepUpWaiting", () => {
    afterEach(() => setStepUpWaiting(false));

    it("follows the prompt, and says false when rendered on the server", () => {
        const { result, unmount } = renderHook(() => useStepUpWaiting());
        expect(result.current).toBe(false);
        act(() => setStepUpWaiting(true));
        expect(result.current).toBe(true);
        act(() => setStepUpWaiting(true));
        act(() => setStepUpWaiting(false));
        expect(result.current).toBe(false);
        unmount();
        function Probe() {
            return <>{String(useStepUpWaiting())}</>;
        }
        setStepUpWaiting(true);
        expect(renderToString(<Probe />)).toBe("false");
    });
});

describe("a cancelled prompt", () => {
    afterEach(() => {
        setStepUpRunner(null);
        clearToasts();
    });

    it("ends withStepUp as a cancellation the notifier passes over in silence", async () => {
        setStepUpRunner(async () => {
            throw stepUpCancelled();
        });
        const ended = await withStepUp(async () => "never").catch((error: unknown) => error);
        expect(isStepUpCancelled(ended)).toBe(true);
        expect(isAbortError(ended)).toBe(true);
        expect(notifyError(ended, { action: "delete" })).toBeNull();
        expect(getSnapshot()).toHaveLength(0);
    });

    it("is not mistaken for another failure", () => {
        expect(isStepUpCancelled(new Error("boom"))).toBe(false);
        expect(isStepUpCancelled(null)).toBe(false);
    });
});
