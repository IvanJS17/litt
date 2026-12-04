import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PersonCapacityView } from "@mike/contracts";
import { MikeApiError } from "@/app/lib/mikeApi";
import { PersonCapacitySettings } from "./PersonCapacitySettings";

const mocks = vi.hoisted(() => ({
  getPersonCapacity: vi.fn(),
  getOwnLoad: vi.fn(),
  setPersonCapacity: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getPersonCapacity: mocks.getPersonCapacity,
  getOwnLoad: mocks.getOwnLoad,
  setPersonCapacity: mocks.setPersonCapacity,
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

const AREAS = ["Mercantil", "Laboral", "Fiscal", "Civil", "Penal", "Familiar"];
const view = (over: Partial<PersonCapacityView> = {}): PersonCapacityView => ({
  mine: { open_cap: 6, practice_areas: ["Laboral"], updated_at: "2026-12-01T10:00:00Z" },
  history: [
    {
      changed_at: "2026-12-01T10:00:00Z",
      changed_by_name: "Ana Admin",
      changed_by_self: false,
      open_cap: 6,
      practice_areas: ["Laboral"],
    },
  ],
  practice_area_options: AREAS,
  people: [],
  ...over,
});
const person = (over: object = {}) => ({
  user_id: "u-2",
  display_name: "Paco Pasante",
  email: "paco@firm.test",
  open_cap: 3,
  practice_areas: [],
  updated_at: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getOwnLoad.mockResolvedValue({ open_count: 4, open_cap: 6, status: "within" });
});

describe("PersonCapacitySettings", () => {
  it("shows a member their own values, who changed them, the legend, and no way to edit", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view());
    render(<PersonCapacitySettings orgId="org-1" />);
    expect(await screen.findByText("6 open requests at a time")).toBeInTheDocument();
    expect(screen.getByText("Laboral")).toBeInTheDocument();
    expect(screen.getByText(/Ana Admin set capacity to 6 and practice areas to Laboral/)).toBeInTheDocument();
    expect(screen.getByText(/not a performance review/i)).toBeInTheDocument();
    expect(screen.getByText(/not sent to any AI/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("shows the person their own open requests and where they stand, with no other person's", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view());
    mocks.getOwnLoad.mockResolvedValue({ open_count: 5, open_cap: 6, status: "near" });
    render(<PersonCapacitySettings orgId="org-1" />);
    expect(await screen.findByText("5 open requests assigned to you · Near capacity")).toBeInTheDocument();
    expect(mocks.getOwnLoad).toHaveBeenCalledWith("org-1");
  });

  it("keeps the capacity visible when the load cannot be read", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view());
    mocks.getOwnLoad.mockRejectedValue(new Error("boom"));
    render(<PersonCapacitySettings orgId="org-1" />);
    expect(await screen.findByText("6 open requests at a time")).toBeInTheDocument();
    expect(await screen.findByText("Could not load your open requests.")).toBeInTheDocument();
  });

  it("says so when nothing is set and nobody has changed anything", async () => {
    mocks.getPersonCapacity.mockResolvedValue(
      view({ mine: { open_cap: null, practice_areas: [], updated_at: null }, history: [] }),
    );
    render(<PersonCapacitySettings orgId="org-1" />);
    expect(await screen.findByText("No capacity set")).toBeInTheDocument();
    expect(screen.getByText("No practice areas set")).toBeInTheDocument();
    expect(screen.getByText("Nobody has changed your values yet.")).toBeInTheDocument();
  });

  it("shows the load error in the section", async () => {
    mocks.getPersonCapacity.mockRejectedValue(new Error("boom"));
    render(<PersonCapacitySettings orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the capacity");
    expect(mocks.notifyError).toHaveBeenCalled();
  });

  it("lets a person who manages others set a capacity and areas, and saves exactly that", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view({ people: [person()] }));
    mocks.setPersonCapacity.mockResolvedValue(person({ open_cap: 8, practice_areas: ["Civil"] }));
    const user = userEvent.setup();
    render(<PersonCapacitySettings orgId="org-1" />);
    const input = await screen.findByRole("textbox", { name: /Capacity of Paco Pasante/ });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.clear(input);
    await user.type(input, "8");
    await user.click(screen.getByRole("checkbox", { name: "Civil" }));
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() =>
      expect(mocks.setPersonCapacity).toHaveBeenCalledWith("org-1", "u-2", { open_cap: 8, practice_areas: ["Civil"] }),
    );
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved the capacity of Paco Pasante."));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("asks for the second factor when the server requires it, then saves", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view({ people: [person()] }));
    mocks.setPersonCapacity
      .mockRejectedValueOnce(
        new MikeApiError({ message: "MFA verification required", status: 403, code: "mfa_verification_required" }),
      )
      .mockResolvedValueOnce(person({ open_cap: 8 }));
    const user = userEvent.setup();
    render(<PersonCapacitySettings orgId="org-1" />);
    const input = await screen.findByRole("textbox", { name: /Capacity of Paco Pasante/ });
    await user.clear(input);
    await user.type(input, "8");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
    await waitFor(() => expect(mocks.setPersonCapacity).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved the capacity of Paco Pasante."));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("refuses a capacity outside 1 to 50 before sending it, and sends an empty one as none", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view({ people: [person()] }));
    mocks.setPersonCapacity.mockResolvedValue(person({ open_cap: null }));
    const user = userEvent.setup();
    render(<PersonCapacitySettings orgId="org-1" />);
    const input = await screen.findByRole("textbox", { name: /Capacity of Paco Pasante/ });
    await user.clear(input);
    await user.type(input, "0");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(input).toHaveAttribute("aria-invalid", "true");
    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.setPersonCapacity).toHaveBeenCalledWith("org-1", "u-2", { open_cap: null, practice_areas: [] }),
    );
  });

  it("stops at five practice areas", async () => {
    mocks.getPersonCapacity.mockResolvedValue(
      view({ people: [person({ practice_areas: AREAS.slice(0, 5) })] }),
    );
    render(<PersonCapacitySettings orgId="org-1" />);
    const group = await screen.findByRole("group", { name: /Practice areas of Paco Pasante/ });
    expect(within(group).getByRole("checkbox", { name: "Familiar" })).toBeDisabled();
    expect(within(group).getByRole("checkbox", { name: "Penal" })).toBeEnabled();
  });

  it("reports a failed save and keeps the draft", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view({ people: [person()] }));
    mocks.setPersonCapacity.mockRejectedValue(new Error("nope"));
    const user = userEvent.setup();
    render(<PersonCapacitySettings orgId="org-1" />);
    const input = await screen.findByRole("textbox", { name: /Capacity of Paco Pasante/ });
    await user.clear(input);
    await user.type(input, "9");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled());
    expect(screen.getByRole("textbox", { name: /Capacity of Paco Pasante/ })).toHaveValue("9");
  });

  it("points an editor to the firm profile when it has no practice areas", async () => {
    mocks.getPersonCapacity.mockResolvedValue(view({ people: [person()], practice_area_options: [] }));
    render(<PersonCapacitySettings orgId="org-1" />);
    expect(await screen.findByText(/has no practice areas yet/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
