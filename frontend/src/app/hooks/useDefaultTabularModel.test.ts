import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDefaultTabularModel } from "./useDefaultTabularModel";

const mocks = vi.hoisted(() => ({
  orgId: undefined as string | undefined,
  firm: { settings: null, failed: false } as {
    settings: { effective_tabular_model: string | null } | null;
    failed: boolean;
  },
}));
vi.mock("@/app/contexts/WorkspaceContext", () => ({ useWorkspaceOrgId: () => mocks.orgId }));
vi.mock("@/app/hooks/useFirmModelDefaults", () => ({ useFirmModelDefaults: () => mocks.firm }));

beforeEach(() => {
  mocks.orgId = undefined;
  mocks.firm = { settings: null, failed: false };
});

describe("useDefaultTabularModel", () => {
  it("is the person's own model in the personal space", () => {
    const { result } = renderHook(() => useDefaultTabularModel("gpt-6.1-sol"));
    expect(result.current).toBe("gpt-6.1-sol");
  });

  it("in a firm's space is what applies there (the firm's default), preselecting nothing while it loads", () => {
    mocks.orgId = "org-1";
    const { result, rerender } = renderHook(() => useDefaultTabularModel(null));
    expect(result.current).toBeNull();
    mocks.firm = { settings: { effective_tabular_model: "claude-sonnet-5-5" }, failed: false };
    rerender();
    expect(result.current).toBe("claude-sonnet-5-5");
  });

  it("falls back to the person's own model when the firm's answer failed", () => {
    mocks.orgId = "org-1";
    mocks.firm = { settings: null, failed: true };
    const { result } = renderHook(() => useDefaultTabularModel("gpt-6.1-sol"));
    expect(result.current).toBe("gpt-6.1-sol");
  });
});
