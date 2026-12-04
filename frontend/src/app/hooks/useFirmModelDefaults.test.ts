import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OrgModelDefaults } from "@/app/lib/mikeApi";
import { useFirmModelDefaults } from "./useFirmModelDefaults";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/mikeApi", () => ({ getOrgModelDefaults: get }));

const SETTINGS = {
  models: { title_model: "claude-haiku-4-5", tabular_model: null, memory_curator_model: null, subagent_model: null },
  web_search: { enabled: false, backend: null },
  can_manage: false,
} satisfies OrgModelDefaults;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("useFirmModelDefaults", () => {
  it("reads the firm's settings, claims nothing without a firm, and keeps what a save returned", async () => {
    get.mockResolvedValue(SETTINGS);
    const none = renderHook(() => useFirmModelDefaults(null));
    none.result.current.setSettings(SETTINGS);
    await settle();
    expect(get).not.toHaveBeenCalled();
    expect(none.result.current.settings).toBeNull();

    const { result } = renderHook(() => useFirmModelDefaults("org-1"));
    expect(result.current.settings).toBeNull();
    await settle();
    expect(get).toHaveBeenCalledWith("org-1", expect.anything());
    expect(result.current.settings).toEqual(SETTINGS);

    result.current.setSettings({ ...SETTINGS, can_manage: true });
    await settle();
    expect(result.current.settings?.can_manage).toBe(true);
  });
});
