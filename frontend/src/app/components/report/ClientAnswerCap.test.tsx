import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientAssistantCap } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { ClientAnswerCap } from "./ClientAnswerCap";

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getClientAnswerCap: mocks.get,
  setClientAnswerCap: mocks.set,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const value = (over: Partial<ClientAssistantCap> = {}): ClientAssistantCap => ({
  retainer: true,
  can_write: true,
  monthly_cap: 50,
  is_default: true,
  default_cap: 50,
  month: "2026-12",
  used: 7,
  history: [],
  ...over,
});
const renderCap = () => render(<ClientAnswerCap projectId="project-1" />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(value());
  mocks.set.mockImplementation(async (_project: string, cap: number) =>
    value({ monthly_cap: cap, is_default: false, history: [{ monthly_cap: cap, changed_at: "2026-12-12T18:00:00Z", changed_by: "u1", changed_by_name: "Elena Editora" }], changed: true } as never),
  );
});

describe("ClientAnswerCap", () => {
  it("shows a loading state, then «Donna's answers this month: N of M» and says it is Donna's own cap, apart from the requests", async () => {
    let resolve!: (cap: ClientAssistantCap) => void;
    mocks.get.mockReturnValue(new Promise((done) => (resolve = done)));
    renderCap();
    expect(screen.getByLabelText("Loading the answers cap")).toHaveAttribute("aria-busy", "true");
    resolve(value());
    expect(await screen.findByTestId("answer-cap-usage")).toHaveTextContent("Donna's answers this month: 7 of 50");
    expect(screen.getByText(/apart from the retainer's cap of requests/)).toBeInTheDocument();
    expect(screen.getByText("Nobody has set a cap: 50 answers a month are used.")).toBeInTheDocument();
    expect(screen.getByText("Nobody has changed the cap yet.")).toBeInTheDocument();
  });

  it("a lawyer sets the cap, sees it saved and the history with who and when", async () => {
    const user = userEvent.setup();
    renderCap();
    const input = await screen.findByLabelText("Donna's answers per month");
    await user.clear(input);
    await user.type(input, "12");
    await user.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith("project-1", 12));
    expect(await screen.findByRole("status")).toHaveTextContent("Cap saved.");
    expect(screen.getByTestId("answer-cap-usage")).toHaveTextContent("of 12");
    expect(screen.getByText(/12 a month · Elena Editora · /)).toBeInTheDocument();
  });

  it("0 is allowed and says Donna then never answers; a number that is not whole or too large is refused in the form, with nothing sent", async () => {
    const user = userEvent.setup();
    renderCap();
    const input = await screen.findByLabelText("Donna's answers per month");
    for (const bad of ["2001", "1.5", ""]) {
      await user.clear(input);
      if (bad) await user.type(input, bad);
      await user.click(screen.getByRole("button", { name: "Save cap" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Enter a whole number from 0 to 2000.");
    }
    expect(mocks.set).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, "0");
    await user.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith("project-1", 0));
    expect(await screen.findByText("With 0, Donna never answers: she hands every question to you.")).toBeInTheDocument();
  });

  it("a person who may only read sees the number and no way to change it", async () => {
    mocks.get.mockResolvedValue(value({ can_write: false }));
    renderCap();
    expect(await screen.findByText(/Only the matter's owners and editors, or a firm administrator.*can change the cap/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save cap" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Donna's answers per month")).not.toBeInTheDocument();
  });

  it("is hidden for a matter that is not a retainer and for a person in training; a failure to load shows a retry", async () => {
    mocks.get.mockResolvedValueOnce(value({ retainer: false }));
    const first = renderCap();
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    mocks.get.mockRejectedValueOnce({ code: "client_library_trainee" });
    const second = renderCap();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(second.container).toBeEmptyDOMElement();
    second.unmount();
    mocks.get.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    renderCap();
    expect(await screen.findByRole("alert")).toHaveTextContent("The answers cap could not be loaded.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("answer-cap-usage")).toBeInTheDocument();
  });

  it("reports a failed save through the notifier and keeps what it showed", async () => {
    mocks.set.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    renderCap();
    const input = await screen.findByLabelText("Donna's answers per month");
    await user.clear(input);
    await user.type(input, "9");
    await user.click(screen.getByRole("button", { name: "Save cap" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("answer-cap-usage")).toHaveTextContent("7 of 50");
  });

  it("reads in Spanish", async () => {
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientAnswerCap projectId="project-1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByTestId("answer-cap-usage")).toHaveTextContent("Respuestas de Donna este mes: 7 de 50");
    expect(screen.getByRole("button", { name: "Guardar tope" })).toBeInTheDocument();
  });
});

describe("the texts of the answer cap panel", () => {
  const leaves = (node: unknown, prefix = ""): string[] =>
    typeof node === "object" && node !== null ? Object.entries(node).flatMap(([key, one]) => leaves(one, prefix ? `${prefix}.${key}` : key)) : [prefix];
  it("both languages have the same keys, and the Spanish and English reasons for a handed-over question match", () => {
    const es = (esMX as unknown as { clientAnswerCap: unknown }).clientAnswerCap;
    const en = (enUS as unknown as { clientAnswerCap: unknown }).clientAnswerCap;
    expect(leaves(es).sort()).toEqual(leaves(en).sort());
    expect((esMX as unknown as { clientAssistant: { reason: object } }).clientAssistant.reason).toHaveProperty("cap_reached");
    expect((enUS as unknown as { clientAssistant: { reason: object } }).clientAssistant.reason).toHaveProperty("cap_reached");
  });
});
