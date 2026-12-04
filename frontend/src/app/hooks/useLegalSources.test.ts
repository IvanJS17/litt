import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useLegalSources } from "./useLegalSources";

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
    getLegalSourceSettings: mocks.get,
    setLegalSourcesEnabled: mocks.set,
}));

beforeEach(() => vi.clearAllMocks());

describe("useLegalSources", () => {
    it("offers nothing when the reply is not a list of sources", async () => {
        mocks.get.mockResolvedValue([]);
        const { result } = renderHook(() => useLegalSources("org-1"));
        await waitFor(() => expect(mocks.get).toHaveBeenCalledWith("org-1"));
        expect(result.current.settings).toBeNull();
    });

    it("offers nothing when the request fails", async () => {
        mocks.get.mockRejectedValue(new Error("down"));
        const { result } = renderHook(() => useLegalSources(undefined));
        await waitFor(() => expect(mocks.get).toHaveBeenCalled());
        expect(result.current.settings).toBeNull();
    });
});
