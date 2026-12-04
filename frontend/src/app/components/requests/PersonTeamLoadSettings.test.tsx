import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PersonTeamLoadSettings } from "./PersonTeamLoadSettings";

const mocks = vi.hoisted(() => ({ getTeamLoad: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getTeamLoad: mocks.getTeamLoad,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const row = (over: object) => ({
  user_id: "u-1",
  display_name: "Ana Admin",
  email: "ana@firm.test",
  open_count: 4,
  count_hidden: false,
  open_cap: 5,
  status: "near",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PersonTeamLoadSettings", () => {
  it("shows a number, \"fewer than 3\" when it is hidden, the capacity and where each stands", async () => {
    mocks.getTeamLoad.mockResolvedValue({
      people: [
        row({}),
        row({ user_id: "u-2", display_name: null, email: "bea@firm.test", open_count: null, count_hidden: true, open_cap: 10, status: "within" }),
        row({ user_id: "u-3", display_name: "Carlos", open_count: 0, open_cap: null, status: null }),
      ],
    });
    render(<PersonTeamLoadSettings orgId="org-1" />);
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => Array.from(r.querySelectorAll("th,td")).map((c) => c.textContent))).toEqual([
      ["Ana Admin", "4", "5", "Near capacity"],
      ["bea@firm.test", "fewer than 3", "10", "Within capacity"],
      ["Carlos", "0", "Not set", "No capacity set"],
    ]);
    expect(screen.getByText(/not for assessing anyone/i)).toBeInTheDocument();
    expect(screen.getByText(/Every view is logged/i)).toBeInTheDocument();
    expect(mocks.getTeamLoad).toHaveBeenCalledTimes(1);
  });

  it("shows the load error in the section", async () => {
    mocks.getTeamLoad.mockRejectedValue(new Error("boom"));
    render(<PersonTeamLoadSettings orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the team load");
    expect(mocks.notifyError).toHaveBeenCalled();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
