import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDocumentSummary, startDocumentSummary } from "@/app/lib/mikeApi";
import { state } from "@/app/components/shared/__fixtures__/documentSummary";
import { useDocumentSummary } from "./useDocumentSummary";

vi.mock("@/app/lib/mikeApi", () => ({ getDocumentSummary: vi.fn(), startDocumentSummary: vi.fn() }));

afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

const open = () => renderHook(() => useDocumentSummary({ documentId: "d1", versionId: "v1", isCurrent: true, enabled: true }));

describe("polling the summary", () => {
    it("polls while it is being written and stops for a block, which waits for the person", async () => {
        vi.useFakeTimers();
        vi.mocked(startDocumentSummary).mockResolvedValue(state({ status: "generating", summary: null }));
        vi.mocked(getDocumentSummary).mockResolvedValue(state({ status: "waiting_scan", summary: null, blocked: "scan_not_started" }));
        open();
        await act(async () => undefined);
        await act(async () => void (await vi.advanceTimersByTimeAsync(3100)));
        expect(getDocumentSummary).toHaveBeenCalledTimes(1);
        // The answer was a block: no more calls.
        await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
        expect(getDocumentSummary).toHaveBeenCalledTimes(1);
    });
});
