import { afterEach, expect, it, vi } from "vitest";
import { clearToasts, showToast } from "@mike/client";
import { afterFileFromOutside } from "./fileFromOutside";

vi.mock("@mike/client", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mike/client")>()),
    showToast: vi.fn(),
}));

afterEach(() => {
    clearToasts();
    vi.mocked(showToast).mockReset();
});

// Protects: each of the three outcomes has its sentence, and several uploads add up what each closed.
it("says what was found and closed, and keeps on screen what was closed", () => {
    afterFileFromOutside({ changes_found: 1, changes_gone: 0 });
    afterFileFromOutside({ changes_found: 0, changes_gone: 2 });
    afterFileFromOutside({ changes_found: 2, changes_gone: 1 }, undefined, { changes_found: 1, changes_gone: 1 });
    afterFileFromOutside(undefined, {});
    afterFileFromOutside({ changes_found: 0, changes_gone: 0 });
    expect(vi.mocked(showToast).mock.calls).toEqual([
        [{ tone: "info", title: "The pending change is still in this file." }],
        [{ tone: "info", title: "LiTT can no longer find any of the 2 pending changes in this file and closed them, without accepting or rejecting them.", durationMs: null }],
        [{ tone: "info", title: "Of the 3 pending changes, LiTT found 1 in this file and closed 2 that it can no longer find as it proposed them. They were neither accepted nor rejected.", durationMs: null }],
    ]);
});
