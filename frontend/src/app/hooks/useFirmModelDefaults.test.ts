import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OrgModelDefaults } from "@/app/lib/mikeApi";
import { useFirmModelDefaults } from "./useFirmModelDefaults";

const get = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/mikeApi", () => ({ getOrgModelDefaults: get }));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: notify }));

const SETTINGS = {
  models: { title_model: "claude-haiku-4-5", tabular_model: null, memory_curator_model: null },
  donna_model: null,
  donna_status: "no_model",
  web_search: { enabled: false, backend: null },
  can_manage: false,
  effective_tabular_model: null,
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

  it("says when the firm's settings could not be read, and reads them again on «Retry»", async () => {
    get.mockReset();
    get.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(SETTINGS);
    const { result } = renderHook(() => useFirmModelDefaults("org-1"));
    await settle();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe(true);
    expect(result.current.settings).toBeNull();
    act(() => notify.mock.calls[0][1].onRetry());
    await settle();
    expect(result.current.settings).toEqual(SETTINGS);
    expect(result.current.failed).toBe(false);
  });
});
