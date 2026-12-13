import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WhatsappGroup, WhatsappStatus } from "@mike/contracts";
import { MikeApiError } from "@/app/lib/mikeApi";
import { GROUPS_REFRESH_LOOK_MS, WAITING_POLL_MS, WhatsappSettings } from "./WhatsappSettings";

const mocks = vi.hoisted(() => ({
  getWhatsappStatus: vi.fn(),
  getWhatsappQr: vi.fn(),
  startWhatsappLink: vi.fn(),
  unlinkWhatsapp: vi.fn(),
  assignWhatsappGroup: vi.fn(),
  unassignWhatsappGroup: vi.fn(),
  refreshWhatsappGroups: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getWhatsappStatus: mocks.getWhatsappStatus,
  getWhatsappQr: mocks.getWhatsappQr,
  startWhatsappLink: mocks.startWhatsappLink,
  unlinkWhatsapp: mocks.unlinkWhatsapp,
  assignWhatsappGroup: mocks.assignWhatsappGroup,
  unassignWhatsappGroup: mocks.unassignWhatsappGroup,
  refreshWhatsappGroups: mocks.refreshWhatsappGroups,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({ open, onVerified, onCancel }: { open: boolean; onVerified: () => void; onCancel: () => void }) =>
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
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const MATTER = { matter_id: "m-1", project_id: "p-1", name: "Iguala Acme" };
const LITIGATION = { matter_id: null, project_id: "p-3", name: "Litigio Acme (no es iguala)" };
const SECOND = { matter_id: "m-2", project_id: "p-2", name: "Iguala Beta" };
const group = (n: number, extra: Partial<WhatsappGroup> = {}): WhatsappGroup => ({
  id: `g-${n}`,
  subject: ["Acme - asuntos", "Beta - contratos", "Gamma - cobranza"][n - 1]!,
  participant_count: [4, 9, 1][n - 1]!,
  matter_id: null,
  project_id: null,
  matter_name: null,
  assigned_at: null,
  last_message_at: null,
  donna_not_run: null,
  ...extra,
});
const session = (extra: Record<string, unknown> = {}) => ({
  status: "connected",
  closed_reason: null,
  last_error: null,
  account_tail: "5678",
  linked_at: "2026-12-08T15:00:00Z",
  last_seen_at: "2026-12-08T16:00:00Z",
  closed_at: null,
  worker_stale: false,
  intake_problem: null,
  ...extra,
});
const status = (extra: Partial<WhatsappStatus> = {}): WhatsappStatus => ({
  available: true,
  session: null,
  groups: [],
  projects: [MATTER],
  ...extra,
});
const load = (value: WhatsappStatus) => mocks.getWhatsappStatus.mockResolvedValue(value);
const mfaRequired = () => new MikeApiError({ message: "mfa", status: 403, code: "mfa_verification_required" });

beforeEach(() => {
  vi.clearAllMocks();
  load(status());
  mocks.getWhatsappQr.mockResolvedValue({ status: "starting", qr_svg: null, expires_at: null });
  for (const name of ["startWhatsappLink", "unlinkWhatsapp", "assignWhatsappGroup", "unassignWhatsappGroup", "refreshWhatsappGroups"] as const) mocks[name].mockResolvedValue(undefined);
});

describe("WhatsappSettings", () => {
  it("says the server does not offer WhatsApp when the flag is off, and offers nothing to do", async () => {
    load(status({ available: false }));
    render(<WhatsappSettings orgId="org-1" />);
    expect(await screen.findByText("This server does not offer WhatsApp")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByTestId("whatsapp-guide")).toBeNull();
    expect(mocks.getWhatsappQr).not.toHaveBeenCalled();
  });

  it("with nothing linked shows the five steps, what is read and what never is, and one button", async () => {
    render(<WhatsappSettings orgId="org-1" />);
    const guide = await screen.findByTestId("whatsapp-guide");
    expect(guide).toHaveAttribute("open");
    expect(within(guide).getAllByRole("listitem")).toHaveLength(5);
    expect(within(guide).getByText("Get a prepaid SIM in the firm's name.")).toBeInTheDocument();
    expect(within(guide).getByText(/According to WhatsApp, a linked device is closed if that phone is not used for more than 14 days/)).toBeInTheDocument();
    expect(within(guide).getByText(/^Only the groups you assign to a matter: their messages and files/)).toBeInTheDocument();
    expect(within(guide).getByText(/writes in the group only if an owner or editor of the matter/)).toBeInTheDocument();
    expect(within(guide).getByText(/Your personal chats, status updates, broadcast lists/)).toBeInTheDocument();
    expect(within(guide).getByText(/Assigning a group accepts its content/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Link number" })).toHaveLength(1);
  });

  it("asks to link and then shows the code the server drew, with what to do on the phone, and a way out", async () => {
    const user = userEvent.setup();
    // Once the link is asked for, the server shows the code.
    mocks.startWhatsappLink.mockImplementation(async () => {
      load(status({ session: session({ status: "waiting_qr", account_tail: null }) as WhatsappStatus["session"] }));
      mocks.getWhatsappQr.mockResolvedValue({ status: "waiting_qr", qr_svg: "<svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>", expires_at: "2026-12-08T16:01:00Z" });
    });
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Link number" }));
    expect(mocks.startWhatsappLink).toHaveBeenCalledWith("org-1");
    const image = await screen.findByRole("img", { name: "Code to link the WhatsApp number" });
    expect(image.getAttribute("src")).toMatch(/^data:image\/svg\+xml;utf8,/);
    expect(screen.getByText("Waiting for you to scan the code")).toBeInTheDocument();
    expect(screen.getByText(/WhatsApp › Settings › Linked devices › Link a device/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    // Nothing is linked yet, so nothing is asked.
    expect(mocks.unlinkWhatsapp).toHaveBeenCalledWith("org-1");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("looks for the code again on its own while one is shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      load(status({ session: session({ status: "waiting_qr", account_tail: null }) as WhatsappStatus["session"] }));
      render(<WhatsappSettings orgId="org-1" />);
      await waitFor(() => expect(mocks.getWhatsappQr).toHaveBeenCalledTimes(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(WAITING_POLL_MS + 100);
      });
      expect(mocks.getWhatsappQr.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a code that expired says so and offers a new one", async () => {
    load(status({ session: session({ status: "disconnected", last_error: "qr_expired", account_tail: null }) as WhatsappStatus["session"] }));
    render(<WhatsappSettings orgId="org-1" />);
    expect(await screen.findByText("The code expired without being scanned.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show a new code" })).toBeInTheDocument();
  });

  it("connected: shows the number's tail, the three groups, and which ones LiTT ignores", async () => {
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1), group(2, { project_id: "p-1", matter_name: "Iguala Acme" }), group(3, { project_id: "p-9" })] }));
    render(<WhatsappSettings orgId="org-1" />);
    expect(await screen.findByText("Connected · number ending in 5678")).toBeInTheDocument();
    const rows = screen.getAllByTestId("whatsapp-group");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Not assigned: LiTT ignores it")).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/4 people/)).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Assigned to Iguala Acme")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Assigned to another matter (no access)")).toBeInTheDocument();
    expect(within(rows[2]!).getByText(/1 person/)).toBeInTheDocument();
    // The guide is folded away once the number works.
    expect(screen.getByTestId("whatsapp-guide")).not.toHaveAttribute("open");
    expect(screen.queryByRole("button", { name: "Link number" })).toBeNull();
  });

  it("an assigned group shows when its last message arrived (or that none did); an unassigned one shows neither", async () => {
    load(
      status({
        session: session() as WhatsappStatus["session"],
        groups: [group(1), group(2, { project_id: "p-1", matter_name: "Iguala Acme", last_message_at: "2026-12-08T18:30:00Z" }), group(3, { project_id: "p-3", matter_name: "Litigio" })],
      }),
    );
    render(<WhatsappSettings orgId="org-1" />);
    await screen.findByText("Connected · number ending in 5678");
    const rows = screen.getAllByTestId("whatsapp-group");
    expect(within(rows[0]!).queryByTestId("whatsapp-group-last-message")).toBeNull();
    expect(within(rows[1]!).getByTestId("whatsapp-group-last-message")).toHaveTextContent(/^Last message: .*2026.*12:30/);
    expect(within(rows[2]!).getByTestId("whatsapp-group-last-message")).toHaveTextContent("No messages received yet");
  });

  it("says plainly, with no alarm, when Donna cannot read an iguala's group because the firm has no model or no key", async () => {
    load(
      status({
        session: session() as WhatsappStatus["session"],
        groups: [
          group(1, { project_id: "p-1", matter_name: "Iguala Acme", donna_not_run: "donna_model_missing" }),
          group(2, { project_id: "p-2", matter_name: "Iguala Beta", donna_not_run: "donna_key_missing" }),
          group(3, { project_id: "p-3", matter_name: "Litigio" }),
        ],
      }),
    );
    render(<WhatsappSettings orgId="org-1" />);
    await screen.findByText("Connected · number ending in 5678");
    const rows = screen.getAllByTestId("whatsapp-group");
    expect(within(rows[0]!).getByRole("status")).toHaveTextContent("the firm has not chosen her model");
    expect(within(rows[1]!).getByRole("status")).toHaveTextContent("no saved key");
    expect(within(rows[2]!).queryByRole("status")).toBeNull();
  });

  it("says, in a plain alert, when the server cannot save what arrives through WhatsApp", async () => {
    load(status({ session: session({ intake_problem: "storage" }) as WhatsappStatus["session"], groups: [group(1, { project_id: "p-1", matter_name: "Iguala Acme" })] }));
    render(<WhatsappSettings orgId="org-1" />);
    expect(await screen.findByTestId("whatsapp-intake-problem")).toHaveTextContent("The server cannot save what arrives through WhatsApp; tell support.");
  });

  it("assigns a group in one decision: the only matter is already chosen", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)] }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Assign the group Acme - asuntos to a matter" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Matter" })).toHaveValue("p-1");
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1, { project_id: "p-1", matter_name: "Iguala Acme" })] }));
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(mocks.assignWhatsappGroup).toHaveBeenCalledWith("org-1", "g-1", { project_id: "p-1" });
    expect(await screen.findByText("Assigned to Iguala Acme")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("with several matters nothing is chosen for you, and Assign waits for the choice", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)], projects: [MATTER, SECOND] }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: /Assign the group Acme/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Assign" })).toBeDisabled();
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Matter" }), "p-2");
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(mocks.assignWhatsappGroup).toHaveBeenCalledWith("org-1", "g-1", { project_id: "p-2" });
  });

  it("the dialog offers exactly the matters the server listed, a litigation among them", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)], projects: [MATTER, LITIGATION] }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: /Assign the group Acme/ }));
    const dialog = await screen.findByRole("dialog");
    const options = within(within(dialog).getByRole("combobox", { name: "Matter" })).getAllByRole("option").map((option) => option.textContent);
    // The first option is the placeholder; the rest are the server's list, in its order.
    expect(options.slice(1)).toEqual([MATTER.name, LITIGATION.name]);
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Matter" }), "p-3");
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(mocks.assignWhatsappGroup).toHaveBeenCalledWith("org-1", "g-1", { project_id: "p-3" });
  });

  it("opening the page with the number connected asks for the group list once, and looks again after a few seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)] }));
      render(<WhatsappSettings orgId="org-1" />);
      await waitFor(() => expect(mocks.refreshWhatsappGroups).toHaveBeenCalledWith("org-1"));
      const looks = mocks.getWhatsappStatus.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GROUPS_REFRESH_LOOK_MS + 100);
      });
      expect(mocks.getWhatsappStatus.mock.calls.length).toBeGreaterThan(looks);
      expect(mocks.refreshWhatsappGroups).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a number that is not connected does not ask; a refusal on opening is not said", async () => {
    load(status({ session: session({ status: "waiting_qr", account_tail: null }) as WhatsappStatus["session"] }));
    const { unmount } = render(<WhatsappSettings orgId="org-1" />);
    await screen.findByRole("button", { name: "Cancel" }).catch(() => undefined);
    expect(mocks.refreshWhatsappGroups).not.toHaveBeenCalled();
    unmount();
    mocks.refreshWhatsappGroups.mockRejectedValue(new Error("nope"));
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)] }));
    render(<WhatsappSettings orgId="org-1" />);
    await waitFor(() => expect(mocks.refreshWhatsappGroups).toHaveBeenCalled());
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("the Refresh the list button asks again and reads the list when the worker has had time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)] }));
      render(<WhatsappSettings orgId="org-1" />);
      await user.click(await screen.findByRole("button", { name: "Refresh the list" }));
      await waitFor(() => expect(mocks.refreshWhatsappGroups).toHaveBeenCalledTimes(2));
      const looks = mocks.getWhatsappStatus.mock.calls.length;
      load(status({ session: session() as WhatsappStatus["session"], groups: [group(1), group(2)] }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GROUPS_REFRESH_LOOK_MS + 100);
      });
      expect(mocks.getWhatsappStatus.mock.calls.length).toBeGreaterThan(looks);
      expect(await screen.findAllByTestId("whatsapp-group")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("changing the matter starts at the current one; stopping reading takes the matter away", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1, { project_id: "p-2", matter_name: "Iguala Beta" })], projects: [MATTER, SECOND] }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: /Change the matter of the group Acme/ }));
    expect(within(await screen.findByRole("dialog")).getByRole("combobox", { name: "Matter" })).toHaveValue("p-2");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Stop reading the group Acme - asuntos" }));
    expect(mocks.unassignWhatsappGroup).toHaveBeenCalledWith("org-1", "g-1");
  });

  it("with no matter to choose says so instead of an empty list", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)], projects: [] }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: /Assign the group Acme/ }));
    expect(await screen.findByText(/There are no firm matters that you can edit/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("asks before unlinking a number that works, then unlinks", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"] }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Unlink" }));
    expect(mocks.unlinkWhatsapp).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Unlink the number?" });
    await user.click(within(dialog).getByRole("button", { name: "Unlink" }));
    expect(mocks.unlinkWhatsapp).toHaveBeenCalledWith("org-1");
  });

  it.each([
    ["logged_out", /LiTT was removed from “Linked devices” on the phone/],
    ["banned", /WhatsApp may have blocked the number/],
    ["other", /WhatsApp closed the session\. Link the number again/],
  ])("when WhatsApp closes the session (%s) an alert says what happened and what to do", async (reason, text) => {
    load(status({ session: session({ status: "closed", closed_reason: reason, closed_at: "2026-12-08T17:00:00Z", account_tail: "5678" }) as WhatsappStatus["session"] }));
    render(<WhatsappSettings orgId="org-1" />);
    const alert = await screen.findByTestId("whatsapp-closed");
    expect(alert).toHaveAttribute("role", "alert");
    expect(within(alert).getByText("WhatsApp closed this number's session")).toBeInTheDocument();
    expect(within(alert).getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Link again" })).toBeInTheDocument();
    expect(screen.getByTestId("whatsapp-guide")).toHaveAttribute("open");
  });

  it("a dropped connection says LiTT is reconnecting and asks for nothing; a silent service is called out", async () => {
    load(status({ session: session({ status: "disconnected", last_error: "connection", worker_stale: true }) as WhatsappStatus["session"] }));
    render(<WhatsappSettings orgId="org-1" />);
    expect(await screen.findByText(/No connection for now\. LiTT keeps trying on its own/)).toBeInTheDocument();
    expect(screen.getByTestId("whatsapp-stale")).toHaveTextContent("The WhatsApp service is not responding");
    expect(screen.queryByRole("button", { name: /Link/ })).toBeNull();
  });

  it("declining the second-factor prompt is silent and leaves the screen as it was", async () => {
    const user = userEvent.setup();
    mocks.startWhatsappLink.mockRejectedValueOnce(mfaRequired());
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Link number" }));
    await user.click(await screen.findByRole("button", { name: "Cancel MFA" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Link number" })).toBeEnabled());
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.startWhatsappLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("after the second factor is verified the action is done once more", async () => {
    const user = userEvent.setup();
    mocks.startWhatsappLink.mockRejectedValueOnce(mfaRequired());
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Link number" }));
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
    await waitFor(() => expect(mocks.startWhatsappLink).toHaveBeenCalledTimes(2));
  });

  it("a known answer is a plain sentence, not an error popup", async () => {
    const user = userEvent.setup();
    load(status({ session: session() as WhatsappStatus["session"], groups: [group(1)] }));
    mocks.assignWhatsappGroup.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 422, code: "whatsapp_matter_not_eligible" }));
    render(<WhatsappSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: /Assign the group Acme/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Assign" }));
    expect(await screen.findByText("That matter cannot take WhatsApp groups. Choose another.")).toBeInTheDocument();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("an unknown failure to load is said once", async () => {
    mocks.getWhatsappStatus.mockRejectedValue(new Error("boom"));
    render(<WhatsappSettings orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not load WhatsApp. Reload the page.");
    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
  });
});
