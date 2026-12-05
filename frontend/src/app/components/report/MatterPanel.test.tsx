import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RetainerPanel, RetainerReportSentList } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MatterPanel } from "./MatterPanel";
import { panelQuarterOptions } from "./panelQuarters";

const mocks = vi.hoisted(() => ({
  getRetainerPanel: vi.fn(),
  getReportSentHistory: vi.fn(),
  setRetainerCap: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getRetainerPanel: mocks.getRetainerPanel,
  getReportSentHistory: mocks.getReportSentHistory,
  setRetainerCap: mocks.setRetainerCap,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const figures = (over: Partial<NonNullable<RetainerPanel["selected"]["figures"]>> = {}) => ({
  total: 9, received: 6, closed: 5, open_at_end: 2, median_calendar_days: 9, average_calendar_days: 10.5, ...over,
});
const quarter = (number: 1 | 2 | 3 | 4, extra: Partial<RetainerPanel["selected"]["quarter"]> = {}) => ({
  year: 2026, number, start: "2026-01-01", end: "2026-03-31", in_progress: false, has_data: true, ...extra,
});
const panel = (over: Partial<RetainerPanel> = {}): RetainerPanel => ({
  matter_name: "Iguala",
  time_zone: "America/Mexico_City",
  series: [
    { quarter: quarter(4, { year: 2025, has_data: false }), figures: null },
    { quarter: quarter(1), figures: figures({ received: 14, median_calendar_days: 3 }) },
    { quarter: quarter(2), figures: figures({ median_calendar_days: null }) },
    { quarter: quarter(3), figures: figures() },
  ],
  selected: {
    quarter: quarter(3),
    figures: figures(),
    by_type: [{ type_id: "t1", seed_key: "contracts_clients", name: null, count: 6 }, { type_id: "t2", seed_key: null, name: "Poderes", count: 3 }],
    by_complexity: { routine: 6, standard: 1, complex: 2 },
    rounds_total: 7,
    rounds_by_type: [{ type_id: "t1", seed_key: "contracts_clients", name: null, rounds: 7 }],
    by_level: { apprentice: 1, junior: 2, senior: 3, partner: 0, unassigned: 3 },
    repeated_routine_types: [{ type_id: "t1", seed_key: "contracts_clients", name: null, count: 5 }],
  },
  watch: { confirmed_facts: 4, upcoming_90_days: 2 },
  cap: { included_requests: 40, used_requests: 6, can_set: true },
  observations: [
    { kind: "received", direction: "down", from: 14, to: 6 },
    { kind: "median_days", direction: "up", from: 3, to: 9 },
    { kind: "type", direction: "down", from: 8, to: 3, type_id: "t2", seed_key: null, name: "Poderes" },
    { kind: "complexity", direction: "up", from: 5, to: 9, complexity: "complex" },
  ],
  min_requests: 5,
  ...over,
});
const history = (over: Partial<RetainerReportSentList> = {}): RetainerReportSentList => ({
  retainer: true, can_write: true, in_training: false, sent: [], ...over,
});

const renderPage = () => render(<MatterPanel projectId="project-1" matterId="matter-1" />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getReportSentHistory.mockResolvedValue(history());
  mocks.getRetainerPanel.mockResolvedValue(panel());
});

describe("MatterPanel", () => {
  it("shows the legend on screen, the series and the detail of the last full quarter", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "The last four quarters" });
    expect(screen.getByText("These are the retainer's figures, not a performance review of anyone.")).toBeVisible();
    expect(mocks.getRetainerPanel).toHaveBeenCalledWith("project-1", "matter-1", undefined);
    const series = screen.getByRole("table", { name: "The last four quarters" });
    const rows = within(series).getAllByRole("row");
    expect(rows).toHaveLength(5);
    // A quarter with no data says so in every cell, never zero.
    expect(rows[1]).toHaveTextContent("Q4 2025");
    expect(rows[1].textContent?.match(/No data/g)).toHaveLength(5);
    expect(rows[3]).toHaveTextContent("No data");
    expect(screen.getByRole("heading", { name: "Quarter Q3 2026" })).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "By type" })).getByText("Poderes")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "By complexity" })).toBeInTheDocument();
    expect(screen.getByText(/Negotiation rounds of the requests closed in the quarter: 7/)).toBeInTheDocument();
    expect(screen.getByText("Confirmed facts in the client profile: 4.")).toBeInTheDocument();
    expect(screen.getByText("Deadlines with a confirmed date in the next 90 days: 2.")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Matter sections" })).toBeInTheDocument();
  });

  it("states each observation with its two numbers, and none about a level or a person", async () => {
    renderPage();
    const heading = await screen.findByRole("heading", { name: "What changed" });
    const list = within(heading.closest("section")!).getAllByRole("listitem").map((item) => item.textContent);
    expect(list).toEqual([
      "Requests received fell from 14 to 6 compared with the previous quarter.",
      "The median calendar days to close rose from 3 to 9 compared with the previous quarter.",
      "Requests of type Poderes fell from 8 to 3 compared with the previous quarter.",
      "Requests of complexity Complex rose from 5 to 9 compared with the previous quarter.",
    ]);
    expect(heading.closest("section")!.textContent).not.toMatch(/level|apprentice|junior|senior|partner/i);
  });

  it("shows the level as bare counts of the quarter, with no days, rounds or comparison next to it", async () => {
    renderPage();
    const table = await screen.findByRole("table", { name: "By level" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["By level", "Requests"]);
    expect(within(table).getByText("Unassigned").closest("tr")).toHaveTextContent("3");
    expect(screen.getByText(/They are not compared with other quarters/)).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /person|name/i })).not.toBeInTheDocument();
  });

  it("leaves the level out with fewer requests than the minimum, and says nothing is compared", async () => {
    mocks.getRetainerPanel.mockResolvedValue(
      panel({ observations: [], selected: { ...panel().selected, figures: figures({ total: 4 }), by_level: null } }),
    );
    renderPage();
    await screen.findByText("With fewer than 5 requests the level is not shown.");
    expect(screen.queryByRole("table", { name: "By level" })).not.toBeInTheDocument();
    expect(screen.getByText(/nothing is compared/)).toBeInTheDocument();
  });

  it("says no data for a quarter before the first request", async () => {
    mocks.getRetainerPanel.mockResolvedValue(
      panel({ observations: [], selected: { ...panel().selected, quarter: quarter(3, { has_data: false }), figures: null, by_complexity: null, by_level: null, rounds_total: null, rounds_by_type: [] } }),
    );
    renderPage();
    await screen.findByText(/No data: in this quarter the retainer had no requests recorded/);
    expect(screen.getByText("No data for this quarter.")).toBeInTheDocument();
  });

  it("asks for another quarter by its name", async () => {
    const user = userEvent.setup();
    renderPage();
    const select = await screen.findByLabelText("Quarter");
    const names = within(select).getAllByRole("option").map((option) => option.textContent);
    expect(names[0]).toMatch(/^Last full quarter \(Q\d \d{4}\)$/);
    expect(names[1]).toBe("Current quarter (so far)");
    await user.selectOptions(select, "current");
    await waitFor(() => expect(mocks.getRetainerPanel).toHaveBeenLastCalledWith("project-1", "matter-1", "current"));
    await user.selectOptions(select, within(select).getAllByRole("option")[4]);
    await waitFor(() => expect(mocks.getRetainerPanel).toHaveBeenLastCalledWith("project-1", "matter-1", expect.stringMatching(/^\d{4}-Q[1-4]$/)));
  });

  it("offers no download, export or link to a person, and names no hours", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "The last four quarters" });
    expect(screen.queryByRole("button", { name: /download|export|csv|word/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /download|export/i })).not.toBeInTheDocument();
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links.every((href) => !/members|people|users|assignee/.test(href ?? ""))).toBe(true);
    expect(document.body.textContent).not.toMatch(/\bhours?\b|\bhrs?\b|saving/i);
  });

  it("shows a person who cannot read it why, and does not ask for the panel", async () => {
    mocks.getReportSentHistory.mockResolvedValue(history({ can_write: false, in_training: true }));
    renderPage();
    await screen.findByText(/People in training do not see the panel/);
    mocks.getReportSentHistory.mockResolvedValue(history({ can_write: false }));
    expect(mocks.getRetainerPanel).not.toHaveBeenCalled();
  });

  it("explains that a matter that is not a retainer has no panel", async () => {
    mocks.getReportSentHistory.mockResolvedValue({ retainer: false, can_write: false, in_training: false, sent: [] });
    renderPage();
    await screen.findByText("The panel lives in retainer matters.");
    expect(mocks.getRetainerPanel).not.toHaveBeenCalled();
  });

  it("offers a retry when the panel cannot be loaded", async () => {
    const user = userEvent.setup();
    mocks.getRetainerPanel.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("The panel could not be loaded.");
    expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "The panel could not be loaded." });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "The last four quarters" });
  });

  it("shows a loading state first", async () => {
    let resolve!: (value: RetainerReportSentList) => void;
    mocks.getReportSentHistory.mockReturnValue(new Promise((done) => (resolve = done)));
    renderPage();
    expect(screen.getByLabelText("Loading the panel")).toHaveAttribute("aria-busy", "true");
    resolve(history());
    await screen.findByRole("heading", { name: "The last four quarters" });
  });

  it("shows used / included of the quarter, and reads the panel again after the owner saves the cap", async () => {
    mocks.setRetainerCap.mockResolvedValue({ included_requests: 50, previous_requests: 40, changed: true });
    renderPage();
    await screen.findByRole("heading", { name: "Included requests" });
    expect(screen.getByText("6 of 40 requests included this quarter")).toBeInTheDocument();
    mocks.getRetainerPanel.mockResolvedValue(panel({ cap: { included_requests: 50, used_requests: 6, can_set: true } }));
    const input = screen.getByLabelText("Requests included per quarter");
    await userEvent.clear(input);
    await userEvent.type(input, "50");
    await userEvent.click(screen.getByRole("button", { name: "Save cap" }));
    expect(mocks.setRetainerCap).toHaveBeenCalledWith("project-1", "matter-1", 50);
    expect(await screen.findByText("6 of 50 requests included this quarter")).toBeInTheDocument();
    expect(mocks.getRetainerPanel).toHaveBeenCalledTimes(2);
  });

  it("is written in Spanish too, with the same legend as the capacity screens", async () => {
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <MatterPanel projectId="project-1" matterId="matter-1" />
      </IntlClientProvider>,
    );
    await screen.findByRole("heading", { name: "Los últimos cuatro trimestres" });
    expect(screen.getByText("Son cifras de la iguala, no una evaluación de desempeño de nadie.")).toBeVisible();
    expect(screen.getByText("6 de 40 solicitudes incluidas este trimestre")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar tope" })).toBeInTheDocument();
    expect(screen.getByText("Las solicitudes recibidas bajaron de 14 a 6 frente al trimestre anterior.")).toBeInTheDocument();
    expect(screen.getByText("La mediana de días naturales hasta el cierre subió de 3 a 9 frente al trimestre anterior.")).toBeInTheDocument();
  });
});

describe("panelQuarterOptions", () => {
  it("lists the last full quarter, the one in progress and six before it, without a future one", () => {
    const options = panelQuarterOptions(new Date(2026, 10, 17));
    expect(options.map((option) => option.value)).toEqual(["", "current", "2026-Q2", "2026-Q1", "2025-Q4", "2025-Q3", "2025-Q2", "2025-Q1"]);
    expect(options[0]).toMatchObject({ kind: "last", year: 2026, number: 3 });
    expect(panelQuarterOptions(new Date(2027, 0, 5))[0]).toMatchObject({ year: 2026, number: 4 });
    expect(panelQuarterOptions(new Date(2027, 0, 5)).map((option) => option.value)[2]).toBe("2026-Q3");
  });
});

describe("the guide of the panel", () => {
  it("opens «Donna: retainer report and panel» from «What is this?» next to the title", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "The last four quarters" });
    await user.click(screen.getByRole("button", { name: "What is this?" }));
    expect(await screen.findByRole("dialog", { name: "Donna: retainer report and panel" })).toBeInTheDocument();
  });
});
