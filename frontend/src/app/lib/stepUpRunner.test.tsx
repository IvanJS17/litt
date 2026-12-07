import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { act, renderHook } from "@testing-library/react";
import { setStepUpRunner, setStepUpWaiting, useStepUpWaiting, withStepUp } from "./stepUpRunner";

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
