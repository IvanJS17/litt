import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MikeApiError, type OrgMember } from "@/app/lib/mikeApi";
import { isAbortError } from "@mike/client";

const mocks = vi.hoisted(() => ({
  listOrgMembers: vi.fn(),
  getFirmKeyUsage: vi.fn(),
  setMemberFirmKeyLimit: vi.fn(),
  notifyError: vi.fn(),
}));

vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({
    open,
    onVerified,
    onCancel,
  }: {
    open: boolean;
    onVerified: () => void;
    onCancel: () => void;
  }) =>
    open ? (
      <div>
        <button type="button" onClick={onVerified}>
          Verify MFA
        </button>
        <button type="button" onClick={onCancel}>
          Cancel MFA
        </button>
      </div>
    ) : null,
  needsMfaVerification: vi.fn().mockResolvedValue(false),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  listOrgMembers: mocks.listOrgMembers,
  getFirmKeyUsage: mocks.getFirmKeyUsage,
  setMemberFirmKeyLimit: mocks.setMemberFirmKeyLimit,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
  notifyError: mocks.notifyError,
}));

import { OrganizationMemberKeyLimits } from "./OrganizationMemberKeyLimits";

const members = [
  { id: "m1", user_id: "u1", role: "owner", email: "ana@example.com", display_name: "Ana Pérez" },
  { id: "m2", user_id: "u2", role: "member", email: "luis@example.com", display_name: null },
  { id: "m3", user_id: "u3", role: "member", email: null, display_name: null },
] as OrgMember[];

const usage = {
  month: "2026-12",
  members: [
    { user_id: "u1", monthly_limit: null, jobs: 4 },
    { user_id: "u2", monthly_limit: 10, jobs: 1 },
    { user_id: "u3", monthly_limit: 0, jobs: 0 },
  ],
};

const row = (name: string) => screen.getByRole("listitem", { name });
const mfaRequired = () =>
  new MikeApiError({ message: "mfa", status: 403, code: "mfa_verification_required" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listOrgMembers.mockResolvedValue(members);
  mocks.getFirmKeyUsage.mockResolvedValue(usage);
  mocks.setMemberFirmKeyLimit.mockImplementation(
    async (_org: string, userId: string, monthly_limit: number | null) => ({
      user_id: userId,
      monthly_limit,
    }),
  );
});

describe("OrganizationMemberKeyLimits", () => {
  it("shows the meaning once and each member's jobs and limit", async () => {
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    expect(
      await screen.findByRole("heading", { name: "Monthly limit per member" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/the 1st of next month/)).toHaveLength(1);
    expect(mocks.getFirmKeyUsage).toHaveBeenCalledWith("org-1");
    expect(mocks.listOrgMembers).toHaveBeenCalledWith("org-1");

    const ana = row("Ana Pérez");
    expect(within(ana).getByText("ana@example.com")).toBeInTheDocument();
    expect(within(ana).getByText("4 jobs this month")).toBeInTheDocument();
    expect(within(ana).getByText("No limit")).toBeInTheDocument();
    expect(within(row("luis@example.com")).getByText("1 job this month")).toBeInTheDocument();
    expect(within(row("luis@example.com")).getByText("Limit: 10 jobs")).toBeInTheDocument();
    // Zero is a limit, not «no limit».
    expect(within(row("u3")).getByText("Limit: 0 jobs")).toBeInTheDocument();
  });

  it("hides the edit of the owner's row from an administrator; count and limit stay visible", async () => {
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner={false} />);
    const ana = await screen.findByRole("listitem", { name: "Ana Pérez" });
    expect(within(ana).getByText("4 jobs this month")).toBeInTheDocument();
    expect(within(ana).getByText("No limit")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change the limit of Ana Pérez" })).toBeNull();
    expect(within(ana).getByText("Only the owner changes their own limit.")).toBeInTheDocument();
    // Members and other administrators are still the administrator's to limit.
    expect(screen.getByRole("button", { name: "Change the limit of luis@example.com" })).toBeInTheDocument();
    expect(within(row("luis@example.com")).queryByText("Only the owner changes their own limit.")).toBeNull();
  });

  it("shows a skeleton of the same layout while it loads", () => {
    mocks.getFirmKeyUsage.mockReturnValue(new Promise(() => {}));
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    expect(screen.getByRole("heading", { name: "Monthly limit per member" })).toBeInTheDocument();
    expect(screen.getByTestId("member-key-limits-loading")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("says why it could not load and loads again on request", async () => {
    mocks.getFirmKeyUsage.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the use of the firm's key by member.");
    expect(alert).not.toHaveTextContent("boom");
    expect(within(alert).getByText(/Couldn't load/)).toHaveClass("text-red-600");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("listitem", { name: "Ana Pérez" })).toBeInTheDocument();
  });

  it("lists owners, then administrators, then members, each by name, whatever order the server answers in", async () => {
    mocks.listOrgMembers.mockResolvedValue([
      { id: "a", user_id: "u9", role: "member", email: "zoe@example.com", display_name: "Zoe" },
      { id: "b", user_id: "u8", role: "member", email: "b@example.com", display_name: null },
      { id: "c", user_id: "u7", role: "admin", email: "adm@example.com", display_name: "Beto" },
      { id: "d", user_id: "u6", role: "owner", email: "own@example.com", display_name: "Óscar" },
      { id: "e", user_id: "u5", role: "member", email: "ana2@example.com", display_name: "Ana" },
    ] as OrgMember[]);
    mocks.getFirmKeyUsage.mockResolvedValue({
      month: "2026-12",
      members: ["u9", "u8", "u7", "u6", "u5"].map((user_id) => ({ user_id, monthly_limit: null, jobs: 0 })),
    });
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Óscar" });
    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Óscar",
      "Beto",
      "Ana",
      "b@example.com",
      "Zoe",
    ]);
  });

  it("keeps a row where it was after its limit is saved and the screen loads again", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    const before = (await screen.findAllByRole("listitem")).map((item) => item.getAttribute("aria-label"));
    await user.click(within(row("luis@example.com")).getByRole("button", { name: /change/i }));
    await user.type(screen.getByRole("textbox"), "2");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalled());
    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual(before);
  });

  it("says when the firm has no members", async () => {
    mocks.listOrgMembers.mockResolvedValue([]);
    mocks.getFirmKeyUsage.mockResolvedValue({ month: "2026-12", members: [] });
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    expect(await screen.findByText("The firm has no members.")).toBeInTheDocument();
  });

  it("sets a limit and shows the stored value", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
    await user.type(screen.getByLabelText("Monthly limit of Ana Pérez"), "25");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalledWith("org-1", "u1", 25),
    );
    expect(await within(row("Ana Pérez")).findByText("Limit: 25 jobs")).toBeInTheDocument();
    expect(screen.queryByLabelText("Monthly limit of Ana Pérez")).toBeNull();
  });

  it("changes a limit to zero", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of luis@example.com" }));
    const input = screen.getByLabelText("Monthly limit of luis@example.com");
    expect(input).toHaveValue("10");
    await user.clear(input);
    await user.type(input, "0");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await within(row("luis@example.com")).findByText("Limit: 0 jobs")).toBeInTheDocument();
    expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalledWith("org-1", "u2", 0);
  });

  it("removes a limit", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of luis@example.com" }));
    await user.click(screen.getByRole("button", { name: "Remove limit" }));
    await waitFor(() =>
      expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalledWith("org-1", "u2", null),
    );
    expect(await within(row("luis@example.com")).findByText("No limit")).toBeInTheDocument();
  });

  it("offers no removal where there is no limit, and an empty box means none", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
    expect(screen.queryByRole("button", { name: "Remove limit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalledWith("org-1", "u1", null),
    );
  });

  it.each(["abc", "-1", "1.5", "1000001", "1e3", "12 3"])(
    "does not send %s and says why",
    async (typed) => {
      const user = userEvent.setup();
      render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
      await screen.findByRole("listitem", { name: "Ana Pérez" });
      await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
      const input = screen.getByLabelText("Monthly limit of Ana Pérez");
      await user.type(input, typed);
      expect(screen.getByText("Enter a whole number from 0 to 1,000,000, or remove the limit.")).toBeInTheDocument();
      expect(input).toBeInvalid();
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      expect(mocks.setMemberFirmKeyLimit).not.toHaveBeenCalled();
    },
  );

  it("accepts the largest limit and cancels an edit without saving", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
    await user.type(screen.getByLabelText("Monthly limit of Ana Pérez"), "1000000");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Monthly limit of Ana Pérez")).toBeNull();
    expect(mocks.setMemberFirmKeyLimit).not.toHaveBeenCalled();
    expect(within(row("Ana Pérez")).getByText("No limit")).toBeInTheDocument();
  });

  it("asks for the second factor and repeats the save after the code", async () => {
    mocks.setMemberFirmKeyLimit.mockRejectedValueOnce(mfaRequired());
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
    await user.type(screen.getByLabelText("Monthly limit of Ana Pérez"), "7");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
    expect(await within(row("Ana Pérez")).findByText("Limit: 7 jobs")).toBeInTheDocument();
    expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalledTimes(2);
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("changes nothing when the second factor is declined, and does not call it a failure", async () => {
    const declined = mfaRequired();
    mocks.setMemberFirmKeyLimit.mockRejectedValueOnce(declined);
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of luis@example.com" }));
    const input = screen.getByLabelText("Monthly limit of luis@example.com");
    await user.clear(input);
    await user.type(input, "3");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Cancel MFA" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    // The person's choice: the notifier gets a cancellation, which it passes over in silence.
    expect(isAbortError(mocks.notifyError.mock.calls[0][0])).toBe(true);
    expect(mocks.setMemberFirmKeyLimit).toHaveBeenCalledTimes(1);
    // The editor stays open with what was typed; the stored value is unchanged.
    expect(screen.getByLabelText("Monthly limit of luis@example.com")).toHaveValue("3");
  });

  it("reports a refused save through the error notice and keeps the stored value", async () => {
    const refused = new MikeApiError({ message: "no", status: 400, code: "bad_request" });
    mocks.setMemberFirmKeyLimit.mockRejectedValueOnce(refused);
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
    await user.type(screen.getByLabelText("Monthly limit of Ana Pérez"), "5");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][0]).toBe(refused);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(within(row("Ana Pérez")).getByText("No limit")).toBeInTheDocument();
  });

  it("opens one editor at a time", async () => {
    const user = userEvent.setup();
    render(<OrganizationMemberKeyLimits orgId="org-1" viewerIsOwner />);
    await screen.findByRole("listitem", { name: "Ana Pérez" });
    await user.click(screen.getByRole("button", { name: "Change the limit of Ana Pérez" }));
    await user.click(screen.getByRole("button", { name: "Change the limit of luis@example.com" }));
    expect(screen.queryByLabelText("Monthly limit of Ana Pérez")).toBeNull();
    expect(screen.getByLabelText("Monthly limit of luis@example.com")).toBeInTheDocument();
  });
});
