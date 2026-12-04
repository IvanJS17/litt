import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MatterRequestDetail } from "@mike/contracts";
import { MikeApiError } from "@/app/lib/mikeApi";
import { AddAndAssign } from "./AddAndAssign";

const mocks = vi.hoisted(() => ({
  listRequestMemberCandidates: vi.fn(),
  addRequestMember: vi.fn(),
  updateMatterRequest: vi.fn(),
  notifyError: vi.fn(),
  onChanged: vi.fn(),
  onStale: vi.fn(),
  onMemberAdded: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  listRequestMemberCandidates: mocks.listRequestMemberCandidates,
  addRequestMember: mocks.addRequestMember,
  updateMatterRequest: mocks.updateMatterRequest,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({ open, onVerified }: { open: boolean; onVerified: () => void }) =>
    open ? (
      <button type="button" onClick={onVerified}>
        Verify MFA
      </button>
    ) : null,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const NORA = "user-nora";
const request = {
  id: "req-1", matter_id: "m-1", type_id: "t", title: "Contrato", complexity: "standard", status: "received",
  assignee_user_id: null, assignee_level: null, received_on: "2026-11-02", closed_on: null, round_count: 0, version: 3,
  created_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:00:00Z", rounds: [], events: [],
} as MatterRequestDetail;

const renderIt = () =>
  render(
    <AddAndAssign projectId="p-1" matterId="m-1" request={request} onMemberAdded={mocks.onMemberAdded} onChanged={mocks.onChanged} onStale={mocks.onStale} />,
  );

async function choose(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Add to the matter and assign" }));
  const panel = await screen.findByRole("group", { name: "Add to the matter and assign" });
  await user.selectOptions(await within(panel).findByLabelText("Person"), NORA);
  return panel;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listRequestMemberCandidates.mockResolvedValue({
    candidates: [{ user_id: NORA, display_name: "Nora Nueva", email: "nora@example.test", suggested_level: "junior" }],
  });
});

describe("AddAndAssign", () => {
  it("lists the firm's people outside the matter and asks nothing of the server until the lawyer confirms", async () => {
    const user = userEvent.setup({ delay: null });
    renderIt();
    expect(mocks.listRequestMemberCandidates).not.toHaveBeenCalled();
    const panel = await choose(user);
    expect(mocks.listRequestMemberCandidates).toHaveBeenCalledWith("p-1", "m-1", "req-1");
    expect(within(panel).getByLabelText("Cost level")).toHaveValue("junior");
    await user.click(within(panel).getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mocks.addRequestMember).not.toHaveBeenCalled();
    expect(mocks.updateMatterRequest).not.toHaveBeenCalled();
  });

  it("shows the reminder about conflicts of interest and the client's contract, and Cancel writes nothing", async () => {
    const user = userEvent.setup({ delay: null });
    renderIt();
    const panel = await choose(user);
    await user.click(within(panel).getByRole("button", { name: "Continue" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Add Nora Nueva to this matter?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/open everything in this matter/i);
    expect(dialog).toHaveTextContent(/conflict of interest/i);
    expect(dialog).toHaveTextContent(/client's contract/i);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.addRequestMember).not.toHaveBeenCalled();
    expect(mocks.updateMatterRequest).not.toHaveBeenCalled();
  });

  it("on confirming, adds the person with the confirmation flag and no role, then assigns with the request's version", async () => {
    const user = userEvent.setup({ delay: null });
    const next = { ...request, assignee_user_id: NORA, assignee_level: "junior", version: 4 } as MatterRequestDetail;
    mocks.addRequestMember.mockResolvedValue({ user_id: NORA, role: "editor" });
    mocks.updateMatterRequest.mockResolvedValue(next);
    renderIt();
    const panel = await choose(user);
    await user.click(within(panel).getByRole("button", { name: "Continue" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add and assign" }));
    await waitFor(() => expect(mocks.updateMatterRequest).toHaveBeenCalledWith("p-1", "m-1", "req-1", { version: 3, assignee_user_id: NORA, assignee_level: "junior" }));
    expect(mocks.addRequestMember).toHaveBeenCalledWith("p-1", "m-1", "req-1", { user_id: NORA, confirm: true });
    expect(mocks.addRequestMember.mock.invocationCallOrder[0]).toBeLessThan(mocks.updateMatterRequest.mock.invocationCallOrder[0]);
    expect(mocks.onMemberAdded).toHaveBeenCalled();
    expect(mocks.onChanged).toHaveBeenCalledWith(next);
    expect(await screen.findByText("Nora Nueva was added to the matter and assigned.")).toBeInTheDocument();
  });

  it("asks for the second factor when the server requires it", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.addRequestMember
      .mockRejectedValueOnce(new MikeApiError({ message: "MFA verification required", status: 403, code: "mfa_verification_required" }))
      .mockResolvedValueOnce({ user_id: NORA, role: "editor" });
    mocks.updateMatterRequest.mockResolvedValue(request);
    renderIt();
    const panel = await choose(user);
    await user.click(within(panel).getByRole("button", { name: "Continue" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add and assign" }));
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
    await waitFor(() => expect(mocks.addRequestMember).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.updateMatterRequest).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("does not assign when adding fails, and says so", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.addRequestMember.mockRejectedValue(new MikeApiError({ message: "no", status: 403, code: "add_member_forbidden" }));
    renderIt();
    const panel = await choose(user);
    await user.click(within(panel).getByRole("button", { name: "Continue" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add and assign" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled());
    expect(mocks.updateMatterRequest).not.toHaveBeenCalled();
    expect(mocks.onMemberAdded).not.toHaveBeenCalled();
  });

  it("when the request changed meanwhile, keeps the added person, refreshes and asks to assign again", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.addRequestMember.mockResolvedValue({ user_id: NORA, role: "editor" });
    mocks.updateMatterRequest.mockRejectedValue(new MikeApiError({ message: "x", status: 409, code: "request_version_conflict" }));
    renderIt();
    const panel = await choose(user);
    await user.click(within(panel).getByRole("button", { name: "Continue" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add and assign" }));
    expect(await screen.findByText(/Nora Nueva was added to the matter, but the request changed/)).toBeInTheDocument();
    expect(mocks.onMemberAdded).toHaveBeenCalled();
    expect(mocks.onStale).toHaveBeenCalled();
  });

  it("says so when everybody in the firm is already on the matter", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.listRequestMemberCandidates.mockResolvedValue({ candidates: [] });
    renderIt();
    await user.click(screen.getByRole("button", { name: "Add to the matter and assign" }));
    expect(await screen.findByText("Everybody in the firm is already on this matter.")).toBeInTheDocument();
  });
});
