import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientLibrary } from "@mike/contracts";
import { useClientLibrary } from "./useClientLibrary";

const mocks = vi.hoisted(() => ({
    getClientLibrary: vi.fn(),
    markClientLibraryDocument: vi.fn(),
    unmarkClientLibraryDocument: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", () => ({
    getClientLibrary: mocks.getClientLibrary,
    markClientLibraryDocument: mocks.markClientLibraryDocument,
    unmarkClientLibraryDocument: mocks.unmarkClientLibraryDocument,
}));
vi.mock("@/app/lib/userFacingError", () => ({
    errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const library = (over: Partial<ClientLibrary> = {}): ClientLibrary => ({ retainer: true, can_write: true, pieces: [], answers: [], ...over });

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getClientLibrary.mockResolvedValue(library());
    mocks.markClientLibraryDocument.mockResolvedValue({ marked: true });
    mocks.unmarkClientLibraryDocument.mockResolvedValue({ marked: false });
});

describe("useClientLibrary", () => {
    it("asks nothing where the matter cannot have a library", () => {
        const { result } = renderHook(() => useClientLibrary("p1", false));
        expect(result.current.state).toEqual({ status: "hidden" });
        expect(mocks.getClientLibrary).not.toHaveBeenCalled();
    });

    it("reads the library, and hides it for a matter that is not a retainer or a person in training", async () => {
        const { result, rerender } = renderHook(({ project }) => useClientLibrary(project, true), { initialProps: { project: "p1" } });
        expect(result.current.state.status).toBe("loading");
        await waitFor(() => expect(result.current.state.status).toBe("ready"));
        mocks.getClientLibrary.mockResolvedValue(library({ retainer: false }));
        rerender({ project: "p2" });
        // What was read for another matter is not shown for this one.
        expect(result.current.state.status).toBe("loading");
        await waitFor(() => expect(result.current.state.status).toBe("hidden"));
        mocks.getClientLibrary.mockRejectedValue(Object.assign(new Error("no"), { code: "client_library_trainee" }));
        rerender({ project: "p3" });
        await waitFor(() => expect(result.current.state.status).toBe("hidden"));
        mocks.getClientLibrary.mockRejectedValue(Object.assign(new Error("boom"), { status: 500 }));
        rerender({ project: "p4" });
        await waitFor(() => expect(result.current.state.status).toBe("failed"));
    });

    it("keeps showing the list while a change reloads it, and throws what the request threw", async () => {
        const { result } = renderHook(() => useClientLibrary("p1", true));
        await waitFor(() => expect(result.current.state.status).toBe("ready"));
        await result.current.mark("d1", "v2");
        expect(mocks.markClientLibraryDocument).toHaveBeenCalledWith("p1", "d1", "v2");
        expect(result.current.state.status).not.toBe("loading");
        await waitFor(() => expect(mocks.getClientLibrary).toHaveBeenCalledTimes(2));
        mocks.unmarkClientLibraryDocument.mockRejectedValue(new Error("refused"));
        await expect(result.current.unmark("d1")).rejects.toThrow("refused");
        expect(mocks.getClientLibrary).toHaveBeenCalledTimes(2);
    });
});
