import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RetainerReport, RetainerReportSentList } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MatterReport } from "./MatterReport";
import { isReportDays } from "./reportOptions";

const mocks = vi.hoisted(() => ({
  getRetainerReport: vi.fn(),
  getReportSentHistory: vi.fn(),
  markReportSent: vi.fn(),
  downloadRetainerReport: vi.fn(),
  downloadBlob: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getRetainerReport: mocks.getRetainerReport,
  getReportSentHistory: mocks.getReportSentHistory,
  markReportSent: mocks.markReportSent,
  downloadRetainerReport: mocks.downloadRetainerReport,
}));
vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob: mocks.downloadBlob }));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const DISCLAIMER = "Planning aid. The date is not a legal deadline and LiTT does not calculate procedural deadlines.";
const SCOPE = "It only includes the facts the firm confirmed in the documents it reviewed; some deadlines may not appear.";

const report = (over: Partial<RetainerReport> = {}): RetainerReport => ({
  locale: "en-US",
  matter_name: "Iguala",
  period: { kind: "days", days: 90, start: "2026-08-20", end: "2026-11-17", time_zone: "America/Mexico_City", has_data: true, quarter: null },
  horizon: { start: "2026-11-17", end: "2027-02-15" },
  requests: {
    total: 3,
    by_type: [{ type_id: "t1", seed_key: "contracts_clients", name: null, count: 2 }, { type_id: "t2", seed_key: null, name: "Poderes", count: 1 }],
    by_status: { received: 0, in_review: 1, with_client: 0, with_counterparty: 0, closed: 2, cancelled: 0 },
    closed: [
      { id: "r1", title: "Contrato Patito", type_id: "t1", seed_key: "contracts_clients", type_name: null, status: "closed", received_on: "2026-10-01", closed_on: "2026-10-11", calendar_days: 10 },
    ],
    open: [
      { id: "r2", title: "Poder para Ana", type_id: "t2", seed_key: null, type_name: "Poderes", status: "in_review", received_on: "2026-11-10", closed_on: null, calendar_days: 7 },
    ],
    closed_average_calendar_days: 10,
  },
  profile: {
    confirmed_total: 4,
    by_kind: { contract: 1, date: 3, power_of_attorney: 0, obligation: 0, other: 0 },
    confirmed_in_period: [{ id: "f1", kind: "date", label: "Vigencia del arrendamiento", confirmed_on: "2026-10-05" }],
  },
  radar: { upcoming: [{ key: "f1:notice", type: "notice", label: "Vigencia del arrendamiento", due_on: "2026-12-01", days_left: 14, state: "open" }] },
  figures: {
    total: 3, received: 3, closed: 2, open_at_end: 1, average_calendar_days: 10, median_calendar_days: 10,
  },
  comparison: null,
  disclaimer: DISCLAIMER,
  scope_note: SCOPE,
  ...over,
});
const emptyReport = () =>
  report({
    requests: {
      total: 0, by_type: [],
      by_status: { received: 0, in_review: 0, with_client: 0, with_counterparty: 0, closed: 0, cancelled: 0 },
      closed: [], open: [], closed_average_calendar_days: null,
    },
    profile: { confirmed_total: 0, by_kind: { contract: 0, date: 0, power_of_attorney: 0, obligation: 0, other: 0 }, confirmed_in_period: [] },
    radar: { upcoming: [] },
  });
const history = (over: Partial<RetainerReportSentList> = {}): RetainerReportSentList => ({
  retainer: true,
  can_write: true,
  in_training: false,
  sent: [
    { id: "s1", period_start: "2026-08-20", period_end: "2026-11-17", period_days: 90, period_kind: "days", note: "Por correo a Patito", sent_by: "u1", sent_by_name: "Elena Editora", created_at: "2026-11-17T18:00:00Z" },
    { id: "s2", period_start: "2026-07-20", period_end: "2026-10-17", period_days: 90, period_kind: "days", note: null, sent_by: null, sent_by_name: null, created_at: "2026-10-17T18:00:00Z" },
  ],
  ...over,
});

const auth = vi.hoisted(() => ({ userId: "user-1" }));
vi.mock("@/app/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: auth.userId, email: "abogado@example.test" } }),
}));

const renderPage = () => render(<MatterReport projectId="project-1" matterId="matter-1" />);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mocks.getReportSentHistory.mockResolvedValue(history());
  mocks.getRetainerReport.mockResolvedValue(report());
  mocks.downloadRetainerReport.mockResolvedValue({ blob: new Blob(["x"]), filename: "retainer-report-2026-11-17.docx" });
  mocks.markReportSent.mockResolvedValue(history().sent[0]);
});

describe("MatterReport", () => {
  it("shows a loading state, then the preview with the planning-aid text and the scope note", async () => {
    let resolve!: (value: RetainerReportSentList) => void;
    mocks.getReportSentHistory.mockReturnValue(new Promise((done) => (resolve = done)));
    renderPage();
    expect(screen.getByLabelText("Loading the report")).toHaveAttribute("aria-busy", "true");
    resolve(history());
    await screen.findByRole("heading", { name: "Requests handled" });
    expect(screen.getByRole("heading", { name: "Retainer report", level: 1 })).toBeInTheDocument();
    // The planning-aid text appears in the header and in the preview, the scope note right after it in the preview.
    expect(screen.getAllByText(DISCLAIMER).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(SCOPE)).toBeInTheDocument();
    expect(screen.getByText("From Aug 20, 2026 to Nov 17, 2026 (90 calendar days)")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Matter sections" });
    expect(within(nav).getByRole("link", { name: "Report" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Report" })).toHaveAttribute("href", "/projects/project-1/matters/matter-1/report");
    expect(mocks.getRetainerReport).toHaveBeenCalledWith("project-1", "matter-1", 90, "en-US");
  });

  it("states the results by type and state, with calendar days, and names no hours", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    expect(screen.getByText("3 requests in the period (received, closed or still open at its end).")).toBeInTheDocument();
    const byType = screen.getByRole("table", { name: "By type" });
    expect(within(byType).getByText("Contracts with clients")).toBeInTheDocument();
    expect(within(byType).getByText("Poderes")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "By state" })).getByText("In review")).toBeInTheDocument();
    const closed = screen.getAllByRole("table", { name: "Requests closed in the period" })[0];
    expect(within(closed).getByText("Contrato Patito")).toBeInTheDocument();
    expect(within(closed).getByRole("columnheader", { name: "Calendar days" })).toBeInTheDocument();
    expect(screen.getByText(/Closed: 1\. Average calendar days to close: 10\./)).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Open requests" })).getByText("Poder para Ana")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Facts confirmed in the period" })).toHaveTextContent("Vigencia del arrendamiento");
    expect(screen.getByRole("table", { name: "Upcoming deadlines" })).toHaveTextContent("Dec 1, 2026");
    expect(screen.getByRole("table", { name: "Upcoming deadlines" })).toHaveTextContent("In 14 days");
    expect(document.body.textContent).not.toMatch(/\bhours?\b|\bhrs?\b/i);
  });

  it("says plainly when there is nothing to report", async () => {
    mocks.getRetainerReport.mockResolvedValue(emptyReport());
    renderPage();
    await screen.findByText("There were no requests in this period.");
    expect(screen.getByText("No request was closed in this period.")).toBeInTheDocument();
    expect(screen.getByText("There are no open requests.")).toBeInTheDocument();
    expect(screen.getByText("No new facts were confirmed in this period.")).toBeInTheDocument();
    expect(screen.getByText("There are no confirmed deadlines in this period.")).toBeInTheDocument();
  });

  it("loads the report again when the period changes, and lists 30, 60 and 90 days and the quarters", async () => {
    const user = userEvent.setup();
    renderPage();
    const select = await screen.findByLabelText("Report period");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Last 30 days", "Last 60 days", "Last 90 days", "Last full quarter", "Current quarter (so far)"]);
    await user.selectOptions(select, "30");
    await waitFor(() => expect(mocks.getRetainerReport).toHaveBeenLastCalledWith("project-1", "matter-1", 30, "en-US"));
    expect(isReportDays(45)).toBe(false);
    expect(isReportDays("30")).toBe(false);
    expect(isReportDays(60)).toBe(true);
  });

  it("downloads the Word file for the chosen period", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByLabelText("Report period"), "60");
    await screen.findByRole("heading", { name: "Requests handled" });
    await user.click(screen.getByRole("button", { name: "Download Word" }));
    await waitFor(() => expect(mocks.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "retainer-report-2026-11-17.docx"));
    expect(mocks.downloadRetainerReport).toHaveBeenCalledWith("project-1", "matter-1", 60, "en-US", undefined);
  });

  it("falls back to a file name when the server names none, and reports a failed download", async () => {
    const user = userEvent.setup();
    mocks.downloadRetainerReport.mockResolvedValueOnce({ blob: new Blob(["x"]), filename: null });
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    await user.click(screen.getByRole("button", { name: "Download Word" }));
    await waitFor(() => expect(mocks.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "report-90d.docx"));
    mocks.downloadRetainerReport.mockRejectedValueOnce(new Error("boom"));
    await user.click(screen.getByRole("button", { name: "Download Word" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "The report could not be downloaded." }));
    expect(screen.getByRole("button", { name: "Download Word" })).toBeEnabled();
  });

  it("records the delivery, with a note, and reads the history again; nothing is sent by LiTT", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    expect(screen.getByText("LiTT sends nothing. Download the document, send it by your own means, then mark it as sent.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mark as sent" }));
    await user.type(screen.getByLabelText("Note (optional)"), "  A Patito, por correo  ");
    mocks.getReportSentHistory.mockResolvedValue(history({ sent: [history().sent[0], history().sent[0], history().sent[1]] }));
    await user.click(screen.getByRole("button", { name: "Record as sent" }));
    await waitFor(() => expect(mocks.markReportSent).toHaveBeenCalledWith("project-1", "matter-1", 90, { note: "A Patito, por correo" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Recorded as sent.");
    expect(screen.queryByLabelText("Note (optional)")).not.toBeInTheDocument();
    expect(mocks.getReportSentHistory).toHaveBeenCalledTimes(2);
    expect(within(screen.getByRole("region", { name: "Reports sent" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("records without a note, and cancelling writes nothing", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    await user.click(screen.getByRole("button", { name: "Mark as sent" }));
    await user.type(screen.getByLabelText("Note (optional)"), "borrar");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.markReportSent).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Mark as sent" }));
    expect(screen.getByLabelText("Note (optional)")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Record as sent" }));
    await waitFor(() => expect(mocks.markReportSent).toHaveBeenCalledWith("project-1", "matter-1", 90, {}));
  });

  it("reports a failed record and keeps the form", async () => {
    const user = userEvent.setup();
    mocks.markReportSent.mockRejectedValue(new Error("boom"));
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    await user.click(screen.getByRole("button", { name: "Mark as sent" }));
    await user.click(screen.getByRole("button", { name: "Record as sent" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "The delivery could not be recorded." }));
    expect(screen.getByLabelText("Note (optional)")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("reports a failed history reload after recording", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    await user.click(screen.getByRole("button", { name: "Mark as sent" }));
    mocks.getReportSentHistory.mockRejectedValue(new Error("boom"));
    await user.click(screen.getByRole("button", { name: "Record as sent" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "The sent history could not be loaded." }));
  });

  it("lists who marked a report as sent, when and for which period, newest first", async () => {
    renderPage();
    const list = await screen.findByRole("region", { name: "Reports sent" });
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Elena Editora marked it as sent on Nov 17, 2026");
    expect(items[0]).toHaveTextContent("Period from Aug 20, 2026 to Nov 17, 2026");
    expect(items[0]).toHaveTextContent("Note: Por correo a Patito");
    expect(items[1]).toHaveTextContent("A person who is no longer here marked it as sent");
    expect(items[1]).not.toHaveTextContent("Note:");
  });

  it("lets a member who cannot write read the history and offers no report", async () => {
    mocks.getReportSentHistory.mockResolvedValue(history({ can_write: false }));
    renderPage();
    await screen.findByText("Only matter owners and editors generate the report. Here you can see when it was marked as sent.");
    expect(mocks.getRetainerReport).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Download Word" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as sent" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Reports sent" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("says an empty history is empty", async () => {
    mocks.getReportSentHistory.mockResolvedValue(history({ sent: [] }));
    renderPage();
    await screen.findByText("Nobody has marked a report as sent yet.");
  });

  it("explains that a matter that is not a retainer has no report", async () => {
    mocks.getReportSentHistory.mockResolvedValue({ retainer: false, can_write: false, in_training: false, sent: [] });
    renderPage();
    await screen.findByText("This matter is not a retainer");
    expect(mocks.getRetainerReport).not.toHaveBeenCalled();
  });

  it("offers a retry when the history cannot be loaded, and a retry when the report cannot", async () => {
    const user = userEvent.setup();
    mocks.getReportSentHistory.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("The report could not be loaded.");
    expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "The report could not be loaded." });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Requests handled" });
    mocks.getRetainerReport.mockRejectedValueOnce(new Error("boom"));
    await user.selectOptions(screen.getByLabelText("Report period"), "30");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ignores an answer that arrives after the page changed matter", async () => {
    let resolve!: (value: RetainerReportSentList) => void;
    mocks.getReportSentHistory.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const view = renderPage();
    view.unmount();
    resolve(history());
    expect(mocks.getRetainerReport).not.toHaveBeenCalled();
  });
});

describe("the report in Spanish", () => {
  it("uses the same fixed texts as the document", async () => {
    mocks.getRetainerReport.mockResolvedValue(report({ locale: "es-MX" }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <MatterReport projectId="project-1" matterId="matter-1" />
      </IntlClientProvider>,
    );
    await screen.findByRole("heading", { name: "Solicitudes atendidas" });
    expect(screen.getAllByText(esMX.retainerReport.disclaimer).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Solo incluye los datos que el despacho confirmó en los documentos revisados; puede haber vencimientos que no aparezcan.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Descargar Word" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeInTheDocument();
    expect(mocks.getRetainerReport).toHaveBeenCalledWith("project-1", "matter-1", 90, "es-MX");
  });

  it("keeps the two languages' scope notes in step with the server's", () => {
    expect(enUS.retainerReport.scopeNote).toBe(SCOPE);
    expect(enUS.retainerReport.disclaimer).toBe(DISCLAIMER);
  });
});

const quarterReport = (over: Partial<RetainerReport> = {}): RetainerReport => {
  const base = report();
  const previous = { ...base.figures, total: 6, received: 6, closed: 5, open_at_end: 1, average_calendar_days: 7, median_calendar_days: null };
  return {
    ...base,
    period: { kind: "quarter", days: 92, start: "2026-07-01", end: "2026-09-30", time_zone: "America/Mexico_City", has_data: true, quarter: { year: 2026, number: 3, in_progress: false } },
    comparison: {
      previous_period: { year: 2026, number: 2, start: "2026-04-01", end: "2026-06-30" },
      compared: true,
      previous_has_data: true,
      previous,
      by_type: [{ type_id: "t1", seed_key: "contracts_clients", name: null, current: 2, previous: 5 }],
    },
    ...over,
  };
};

describe("the quarterly report", () => {
  it("is offered as a period, asked for by name and shown with the previous quarter", async () => {
    const user = userEvent.setup();
    const base = quarterReport();
    mocks.getRetainerReport.mockResolvedValue(
      quarterReport({
        requests: {
          ...base.requests,
          by_status: { ...base.requests.by_status, in_review: 0, closed: 1, open_at_end: 2 },
          open: base.requests.open.map((request) => ({ ...request, status: "open_at_end" as const })),
        },
      }),
    );
    renderPage();
    await user.selectOptions(await screen.findByLabelText("Report period"), "quarter");
    await waitFor(() => expect(mocks.getRetainerReport).toHaveBeenLastCalledWith("project-1", "matter-1", "quarter", "en-US"));
    await screen.findByRole("heading", { name: "How we responded" });
    expect(screen.getByText("Quarter Q3 2026: from Jul 1, 2026 to Sep 30, 2026")).toBeInTheDocument();
    const figures = screen.getByRole("table", { name: "How we responded" });
    expect(within(figures).getByRole("columnheader", { name: "Previous quarter" })).toBeInTheDocument();
    expect(within(figures).getByText("Median calendar days to close").closest("tr")).toHaveTextContent("No data");
    expect(within(screen.getByRole("table", { name: "By type" })).getByRole("columnheader", { name: "This quarter" })).toBeInTheDocument();
    // By state is as of the last day: what was open then is one fixed row, never today's state.
    const byState = within(screen.getByRole("table", { name: "By state" }));
    expect(byState.getByText("Open at the end of the period").closest("tr")).toHaveTextContent("2");
    expect(byState.queryByText("In review")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bhours?\b|\bhrs?\b|saving/i);
  });

  it("says no data, never zero, and does not compare, when there is nothing to compare with", async () => {
    mocks.getRetainerReport.mockResolvedValue(
      quarterReport({ comparison: { ...quarterReport().comparison!, compared: false, previous_has_data: false, previous: null, by_type: [] } }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByLabelText("Report period"), "quarter");
    await screen.findByText(/No data for the previous quarter/);
    expect(screen.queryByRole("columnheader", { name: "Previous quarter" })).not.toBeInTheDocument();
  });

  it("says no data for a quarter before the first request, and lists nothing", async () => {
    mocks.getRetainerReport.mockResolvedValue(quarterReport({ period: { ...quarterReport().period, has_data: false } }));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByLabelText("Report period"), "quarter");
    await screen.findByText(/No data: in this quarter/);
    expect(screen.queryByRole("heading", { name: "How we responded" })).not.toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Open requests" })).not.toBeInTheDocument();
  });

  it("downloads with the partner's own sentence, and records the quarter as sent", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByLabelText("Report period"), "current-quarter");
    await screen.findByRole("heading", { name: "Requests handled" });
    expect(screen.getByText(/LiTT does not save it, record it or send it to any model/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("A sentence from you for the report (optional)"), "  Proponemos renovar  ");
    await user.click(screen.getByRole("button", { name: "Download Word" }));
    await waitFor(() => expect(mocks.downloadRetainerReport).toHaveBeenCalledWith("project-1", "matter-1", "current-quarter", "en-US", "Proponemos renovar"));
    expect(mocks.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "retainer-report-2026-11-17.docx");
    await user.click(screen.getByRole("button", { name: "Mark as sent" }));
    await user.click(screen.getByRole("button", { name: "Record as sent" }));
    await waitFor(() => expect(mocks.markReportSent).toHaveBeenCalledWith("project-1", "matter-1", "current-quarter", {}));
    // The sentence is not copied into the note of the record.
    expect(JSON.stringify(mocks.markReportSent.mock.calls)).not.toContain("Proponemos");
  });

  it("shows the client no level, complexity or rounds", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Requests handled" });
    // The first-time hint names the internal counts on purpose (they are in Panel); the report itself does not.
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelectorAll("[data-guide-hint]").forEach((node) => node.remove());
    expect(body.textContent).not.toMatch(/level|complexity|rounds|apprentice|senior|junior/i);
    expect(screen.queryByRole("table", { name: /level|complexity/i })).not.toBeInTheDocument();
  });

  it("tells a person in training why there is no report, and offers no action", async () => {
    mocks.getReportSentHistory.mockResolvedValue(history({ can_write: false, in_training: true }));
    renderPage();
    await screen.findByText(/People in training do not generate the report/);
    expect(mocks.getRetainerReport).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Download Word" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as sent" })).not.toBeInTheDocument();
  });
});

describe("the first-time hint", () => {
  const NOTE = "The client’s Word file carries results only. The internal counts by type, complexity and level are in Panel.";

  it("shows once to whoever can generate the report, and the × closes it for good", async () => {
    const user = userEvent.setup();
    const first = renderPage();
    await screen.findByRole("button", { name: "Download Word" });
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: /Close|Dismiss/i }));
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    first.unmount();
    renderPage();
    await screen.findByRole("button", { name: "Download Word" });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it("is not shown to a member who can only read, nor to a person in training", async () => {
    mocks.getReportSentHistory.mockResolvedValue(history({ can_write: false }));
    const readOnly = renderPage();
    await screen.findByText(/only read|read-only|can read/i).catch(() => undefined);
    await waitFor(() => expect(mocks.getReportSentHistory).toHaveBeenCalled());
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    readOnly.unmount();
    mocks.getReportSentHistory.mockResolvedValue(history({ can_write: false, in_training: true }));
    renderPage();
    await screen.findByText(/People in training do not generate the report/);
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });
});
