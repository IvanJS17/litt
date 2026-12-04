import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LegalSourcesSwitch } from "./LegalSourcesSwitch";

const mocks = vi.hoisted(() => ({
  getLegalSourceSettings: vi.fn(),
  setLegalSourcesEnabled: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getLegalSourceSettings: mocks.getLegalSourceSettings,
  setLegalSourcesEnabled: mocks.setLegalSourcesEnabled,
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notifyError }));

const offered = (extra: Record<string, unknown> = {}) => ({
  sources: [{ id: "contextlex-mx", name: "ContextLex MX", url: "https://contextlex.test/mcp" }],
  enabled: false,
  can_manage: true,
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.setLegalSourcesEnabled.mockResolvedValue(undefined);
});

describe("LegalSourcesSwitch", () => {
  it("is off until someone turns it on, and turning it on saves it for the workspace", async () => {
    mocks.getLegalSourceSettings.mockResolvedValue(offered());
    render(<LegalSourcesSwitch workspace="org-1" firmName="Despacho Aurora" />);
    const toggle = await screen.findByRole("switch", { name: "Use legal sources" });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/Lets the assistant of Despacho Aurora consult legal sources/)).toBeInTheDocument();
    await userEvent.click(toggle);
    await waitFor(() => expect(mocks.setLegalSourcesEnabled).toHaveBeenCalledWith("org-1", true));
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("has a «What is this?» button that opens the legal sources guide", async () => {
    mocks.getLegalSourceSettings.mockResolvedValue(offered());
    render(<LegalSourcesSwitch workspace="org-1" firmName="Despacho Aurora" />);
    await userEvent.click(await screen.findByRole("button", { name: /What is this/ }));
    expect(await screen.findByRole("dialog", { name: "Legal sources: ContextLex MX" })).toBeInTheDocument();
  });

  it("is the person's own in their personal space", async () => {
    mocks.getLegalSourceSettings.mockResolvedValue(offered({ enabled: true }));
    render(<LegalSourcesSwitch />);
    expect(await screen.findByRole("switch", { name: "Use legal sources" })).toBeChecked();
    expect(screen.getByText(/Lets your assistant consult legal sources/)).toBeInTheDocument();
    expect(mocks.getLegalSourceSettings).toHaveBeenCalledWith(undefined);
  });

  it("is not drawn where the deployment offers no source or the person cannot change it", async () => {
    mocks.getLegalSourceSettings.mockResolvedValue({ sources: [], enabled: false, can_manage: false });
    const none = render(<LegalSourcesSwitch workspace="org-1" />);
    await waitFor(() => expect(mocks.getLegalSourceSettings).toHaveBeenCalled());
    expect(none.container).toBeEmptyDOMElement();
    none.unmount();
    mocks.getLegalSourceSettings.mockResolvedValue(offered({ can_manage: false }));
    const member = render(<LegalSourcesSwitch workspace="org-1" />);
    await waitFor(() => expect(mocks.getLegalSourceSettings).toHaveBeenCalledTimes(2));
    expect(member.container).toBeEmptyDOMElement();
  });
});
