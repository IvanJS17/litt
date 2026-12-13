import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientWhatsappDoorSwitch } from "@mike/contracts";
import { ClientWhatsappSwitch } from "./ClientWhatsappSwitch";

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getClientWhatsappSwitch: mocks.get,
  setClientWhatsappSwitch: mocks.set,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const value = (over: Partial<ClientWhatsappDoorSwitch> = {}): ClientWhatsappDoorSwitch => ({ retainer: true, can_write: true, enabled: false, changed_at: null, changed_by: null, ...over });
const renderSwitch = () => render(<ClientWhatsappSwitch projectId="project-1" />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(value());
  mocks.set.mockImplementation(async (_project: string, enabled: boolean) => value({ enabled, changed_at: "2026-12-12T18:00:00Z" }));
});

describe("ClientWhatsappSwitch", () => {
  it("is off by default, says that everyone in the group reads what Donna writes, and turns on with one click", async () => {
    const user = userEvent.setup();
    renderSwitch();
    const toggle = await screen.findByRole("switch");
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/Off \(default\)/)).toBeInTheDocument();
    expect(screen.getByText(/Everyone in the group, authorized or not, reads what Donna writes there\./)).toBeInTheDocument();
    await user.click(toggle);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith("project-1", true));
    expect(await screen.findByRole("status")).toHaveTextContent("Donna will answer in the group.");
    expect(screen.getByRole("switch")).toBeChecked();
  });

  it("a person who may only read sees it disabled with the reason", async () => {
    mocks.get.mockResolvedValue(value({ can_write: false }));
    renderSwitch();
    expect(await screen.findByRole("switch")).toBeDisabled();
    expect(screen.getByText(/Only the matter's owners and editors, or a firm administrator/)).toBeInTheDocument();
  });

  it("is hidden for a matter that is not a retainer and for a person in training; a failure shows a retry", async () => {
    mocks.get.mockResolvedValueOnce(value({ retainer: false }));
    const first = renderSwitch();
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    mocks.get.mockRejectedValueOnce({ code: "client_library_trainee" });
    const second = renderSwitch();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(second.container).toBeEmptyDOMElement();
    second.unmount();
    mocks.get.mockRejectedValueOnce(new Error("down"));
    renderSwitch();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the switch.");
  });

  it("reports a change that failed and keeps showing the state it had", async () => {
    mocks.set.mockRejectedValueOnce(new Error("mfa"));
    const user = userEvent.setup();
    renderSwitch();
    await user.click(await screen.findByRole("switch"));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled());
    expect(screen.getByRole("switch")).not.toBeChecked();
  });
});
