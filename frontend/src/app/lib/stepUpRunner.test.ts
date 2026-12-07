import { afterEach, describe, expect, it, vi } from "vitest";
import { setStepUpRunner, withStepUp } from "./stepUpRunner";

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
