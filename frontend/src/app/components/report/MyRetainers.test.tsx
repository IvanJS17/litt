import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MyRetainer, MyRetainers } from "@mike/contracts";
import { MyRetainersList } from "./MyRetainers";

const mocks = vi.hoisted(() => ({ getMyRetainers: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getMyRetainers: mocks.getMyRetainers,
}));

const row = (over: Partial<MyRetainer> = {}): MyRetainer => ({
  project_id: "project-1",
  matter_id: "matter-1",
  name: "Patito · Iguala 2026",
  quarter: { year: 2026, number: 3, start: "2026-07-01", end: "2026-09-30", in_progress: false, has_data: true },
  figures: { total: 10, received: 10, closed: 9, open_at_end: 1, average_calendar_days: 4, median_calendar_days: 3 },
  observations: [{ kind: "received", direction: "down", from: 14, to: 6 }],
  upcoming_90_days: 2,
  ...over,
});
const list = (over: Partial<MyRetainers> = {}): MyRetainers => ({
  time_zone: "America/Mexico_City",
  retainers: [row(), row({ matter_id: "matter-2", project_id: "project-2", name: "Mapache", observations: [], upcoming_90_days: 0, figures: null })],
  truncated: false,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMyRetainers.mockResolvedValue(list());
});

describe("MyRetainersList", () => {
  it("lists my retainers with the quarter's figures, what changed and the deadlines ahead, each linking to its panel", async () => {
    render(<MyRetainersList orgId="org-1" />);
    const links = await screen.findAllByRole("link");
    expect(mocks.getMyRetainers).toHaveBeenCalledWith("org-1");
    expect(screen.getByRole("heading", { name: "My retainers" })).toBeInTheDocument();
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/projects/project-1/matters/matter-1/panel",
      "/projects/project-2/matters/matter-2/panel",
    ]);
    expect(links[0]).toHaveAccessibleName("Open the panel of Patito · Iguala 2026");
    expect(screen.getByText(/Requests received fell from 14 to 6 compared with the previous quarter\./)).toBeInTheDocument();
    expect(screen.getByText(/Q3 2026/)).toBeInTheDocument();
    expect(screen.getByText(/2 deadlines in the next 90 days/)).toBeInTheDocument();
    expect(screen.getByText(/· No data ·/)).toBeInTheDocument();
  });

  it("says the figures are the retainer's, not anybody's performance", async () => {
    render(<MyRetainersList orgId="org-1" />);
    await screen.findAllByRole("link");
    expect(screen.getByText("These are the retainer's figures, not a performance review of anyone.")).toBeInTheDocument();
  });

  it("shows nothing for a person with no retainers", async () => {
    mocks.getMyRetainers.mockResolvedValue(list({ retainers: [] }));
    const { container } = render(<MyRetainersList orgId="org-1" />);
    await vi.waitFor(() => expect(mocks.getMyRetainers).toHaveBeenCalled());
    await vi.waitFor(() => expect(screen.queryByLabelText("Loading my retainers")).not.toBeInTheDocument());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing to a person in training: it is for the responsible lawyer", async () => {
    mocks.getMyRetainers.mockRejectedValue(Object.assign(new Error("no"), { code: "report_trainee", status: 403 }));
    const { container } = render(<MyRetainersList orgId="org-1" />);
    await vi.waitFor(() => expect(screen.queryByLabelText("Loading my retainers")).not.toBeInTheDocument());
    expect(container).toBeEmptyDOMElement();
  });

  it("says when the list failed, with a retry, and says when retainers were left out", async () => {
    mocks.getMyRetainers.mockRejectedValueOnce(new Error("boom"));
    render(<MyRetainersList orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("My retainers could not be loaded.");
    mocks.getMyRetainers.mockResolvedValue(list({ truncated: true }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findAllByRole("link")).toHaveLength(2);
    expect(screen.getByText(/Some retainers are not shown here/)).toBeInTheDocument();
  });

  it("holds no level, person or hours", async () => {
    const { container } = render(<MyRetainersList orgId="org-1" />);
    await screen.findAllByRole("link");
    expect(container.textContent ?? "").not.toMatch(/level|junior|senior|apprentice|hours?|minutes?/i);
  });
});
