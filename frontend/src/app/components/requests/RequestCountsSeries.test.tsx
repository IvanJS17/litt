import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MatterRequestCounts } from "@mike/contracts";
import { RequestCountsSeries } from "./RequestCountsSeries";

const mocks = vi.hoisted(() => ({ getRequestCounts: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getRequestCounts: mocks.getRequestCounts,
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notifyError, errorCode: () => null }));

const counts = (start: string, end: string, totals: Record<number, number>): MatterRequestCounts => ({
  period: "quarter",
  period_start: start,
  period_end: end,
  totals: { received: 0, open: 0, closed: 0, cancelled: 0, open_at_end: 0, closed_in_period: 0, cancelled_in_period: 0, rounds: 7, median_days: 5 },
  by_matter: Object.entries(totals).map(([ordinal, total]) => ({ ordinal: Number(ordinal), total, open: 0, closed: total, cancelled: 0, rounds: 3, median_days: 4 })),
  by_type: [],
  by_complexity: [],
  by_level: [{ key: "junior", total: 1, open: 0, closed: 1, cancelled: 0 }],
  by_status: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T18:00:00Z"));
  mocks.getRequestCounts.mockImplementation(async (_org: string, _period: string, date: string) => {
    const by: Record<string, MatterRequestCounts> = {
      "2025-10-01": counts("2025-10-01", "2025-12-31", { 1: 2 }),
      "2026-01-01": counts("2026-01-01", "2026-03-31", { 1: 4, 2: 1 }),
      "2026-04-01": counts("2026-04-01", "2026-06-30", { 1: 6, 2: 3 }),
      "2026-07-01": counts("2026-07-01", "2026-09-30", { 1: 8, 2: 0 }),
    };
    return by[date];
  });
});

describe("RequestCountsSeries", () => {
  it("reads nothing until the owner or admin asks, and says each read is recorded in the audit log", () => {
    render(<RequestCountsSeries orgId="org-1" />);
    expect(mocks.getRequestCounts).not.toHaveBeenCalled();
    expect(screen.getByText(/Each quarter read is recorded in the firm's audit log/)).toBeInTheDocument();
  });

  it("asks the existing counts for the last four full quarters and draws received per retainer label", async () => {
    render(<RequestCountsSeries orgId="org-1" />);
    await userEvent.click(screen.getByRole("button", { name: "Show the last four quarters" }));
    const table = await screen.findByRole("table", { name: "Requests received by retainer and quarter" });
    expect(mocks.getRequestCounts.mock.calls).toEqual([
      ["org-1", "quarter", "2025-10-01"],
      ["org-1", "quarter", "2026-01-01"],
      ["org-1", "quarter", "2026-04-01"],
      ["org-1", "quarter", "2026-07-01"],
    ]);
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Retainer", "Q4 2025", "Q1 2026", "Q2 2026", "Q3 2026"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((tr) => Array.from(tr.children).map((cell) => cell.textContent))).toEqual([
      ["Retainer 1", "2", "4", "6", "8"],
      ["Retainer 2", "—", "1", "3", "0"],
    ]);
  });

  it("shows only received per retainer: no level, person, rounds or days", async () => {
    const { container } = render(<RequestCountsSeries orgId="org-1" />);
    await userEvent.click(screen.getByRole("button", { name: "Show the last four quarters" }));
    await screen.findByRole("table");
    expect(container.textContent ?? "").not.toMatch(/junior|level|rounds|median|days/i);
  });

  it("says when a read failed, with a retry, and hands over nothing partial", async () => {
    mocks.getRequestCounts.mockRejectedValueOnce(new Error("boom"));
    render(<RequestCountsSeries orgId="org-1" />);
    await userEvent.click(screen.getByRole("button", { name: "Show the last four quarters" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The quarters could not be loaded.");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(mocks.notifyError).toHaveBeenCalled();
  });

  it("says when the firm has no retainers", async () => {
    mocks.getRequestCounts.mockResolvedValue(counts("2026-07-01", "2026-09-30", {}));
    render(<RequestCountsSeries orgId="org-1" />);
    await userEvent.click(screen.getByRole("button", { name: "Show the last four quarters" }));
    expect(await screen.findByText("The firm has no retainer matters yet.")).toBeInTheDocument();
  });
});
