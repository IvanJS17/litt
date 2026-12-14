import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MikeApiError } from "@/app/lib/mikeApi";
import { ClientAccountsSetting } from "./ClientAccountsSetting";

const mocks = vi.hoisted(() => ({
  getOrgClientAccounts: vi.fn(),
  setOrgClientAccounts: vi.fn(),
  notifyError: vi.fn(),
  isMfaRequiredError: vi.fn(() => false),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getOrgClientAccounts: mocks.getOrgClientAccounts,
  setOrgClientAccounts: mocks.setOrgClientAccounts,
  isMfaRequiredError: mocks.isMfaRequiredError,
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notifyError }));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({ open, onVerified, onCancel }: { open: boolean; onVerified: () => void; onCancel: () => void }) =>
    open ? (
      <>
        <button type="button" onClick={onVerified}>Verify MFA</button>
        <button type="button" onClick={onCancel}>Cancel MFA</button>
      </>
    ) : null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isMfaRequiredError.mockReturnValue(false);
  mocks.getOrgClientAccounts.mockResolvedValue({ client_accounts: false });
  mocks.setOrgClientAccounts.mockResolvedValue({ client_accounts: true });
});

describe("ClientAccountsSetting", () => {
  it("shows the switch off by default with an explanation that says accounts are by invitation and need the client terms", async () => {
    render(<ClientAccountsSetting orgId="org-1" />);
    const toggle = await screen.findByRole("switch", { name: "Client accounts" });
    expect(toggle).not.toBeChecked();
    expect(mocks.getOrgClientAccounts).toHaveBeenCalledWith("org-1");
    expect(screen.getByText(/by invitation/)).toBeInTheDocument();
    expect(screen.getByText(/cannot be turned on while the client terms are pending legal review/)).toBeInTheDocument();
  });

  it("draws no switch before the server has answered", () => {
    mocks.getOrgClientAccounts.mockReturnValue(new Promise(() => {}));
    render(<ClientAccountsSetting orgId="org-1" />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByTestId("client-accounts-loading")).toBeInTheDocument();
  });

  it("turns it on and shows what the server answered", async () => {
    render(<ClientAccountsSetting orgId="org-1" />);
    await userEvent.click(await screen.findByRole("switch"));
    expect(mocks.setOrgClientAccounts).toHaveBeenCalledWith("org-1", true);
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
  });

  it("says why it stays off when the client terms are pending (409 client_terms_pending), and reports nothing as a failure", async () => {
    mocks.setOrgClientAccounts.mockRejectedValueOnce(new MikeApiError({ message: "pending", status: 409, code: "client_terms_pending" }));
    render(<ClientAccountsSetting orgId="org-1" />);
    await userEvent.click(await screen.findByRole("switch"));
    expect(await screen.findByRole("alert")).toHaveTextContent("It cannot be turned on yet: the client terms are pending legal review.");
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("turns it off from on", async () => {
    mocks.getOrgClientAccounts.mockResolvedValue({ client_accounts: true });
    mocks.setOrgClientAccounts.mockResolvedValue({ client_accounts: false });
    render(<ClientAccountsSetting orgId="org-1" />);
    const toggle = await screen.findByRole("switch");
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(mocks.setOrgClientAccounts).toHaveBeenCalledWith("org-1", false);
    await waitFor(() => expect(screen.getByRole("switch")).not.toBeChecked());
  });

  it("asks for a second factor and sends the change again after it", async () => {
    mocks.isMfaRequiredError.mockReturnValue(true);
    mocks.setOrgClientAccounts.mockRejectedValueOnce(new MikeApiError({ message: "mfa", status: 403, code: "mfa_verification_required" }));
    render(<ClientAccountsSetting orgId="org-1" />);
    await userEvent.click(await screen.findByRole("switch"));
    mocks.isMfaRequiredError.mockReturnValue(false);
    await userEvent.click(await screen.findByRole("button", { name: "Verify MFA" }));
    await waitFor(() => expect(mocks.setOrgClientAccounts).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
  });

  it("reports a failed change with describeError/notifyError, keeps the switch as it was and offers to retry", async () => {
    mocks.setOrgClientAccounts.mockRejectedValueOnce(new Error("boom"));
    render(<ClientAccountsSetting orgId="org-1" />);
    await userEvent.click(await screen.findByRole("switch"));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Could not change the client accounts switch", onRetry: expect.any(Function) });
    expect(screen.getByRole("switch")).not.toBeChecked();
  });

  it("reports a failed load and draws no switch", async () => {
    mocks.getOrgClientAccounts.mockRejectedValueOnce(new Error("down"));
    render(<ClientAccountsSetting orgId="org-1" />);
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
