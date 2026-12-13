import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientAssistantResult } from "@mike/contracts";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { CLIENT_QUESTION_MAX_CHARS, ClientAssistantTry } from "./ClientAssistantTry";

const mocks = vi.hoisted(() => ({ tryClientAssistant: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  tryClientAssistant: mocks.tryClientAssistant,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const answered: ClientAssistantResult = {
  kind: "answered",
  text: "La renta se paga en las oficinas del arrendador.",
  urgent: false,
  citations: [{ document_id: "d1", version_id: "v2", title: "Contrato.docx", version_number: 2 }],
};
const escalated = (over: Partial<Extract<ClientAssistantResult, { kind: "escalated" }>> = {}): ClientAssistantResult => ({
  kind: "escalated",
  reason: "no_piece",
  urgent: false,
  client_reply: "No tengo una respuesta aprobada para eso. Lo turno al abogado.",
  ...over,
});
const ask = async (question = "Where is the rent paid?") => {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Client's question"), question);
  await user.click(screen.getByRole("button", { name: "Ask" }));
  return user;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tryClientAssistant.mockResolvedValue(answered);
});

describe("ClientAssistantTry", () => {
  it("asks nothing until there is a question, and says nothing is sent", () => {
    render(<ClientAssistantTry projectId="project-1" />);
    expect(screen.getByRole("heading", { name: "Try as the client", level: 2 })).toBeInTheDocument();
    expect(screen.getByText(/Nothing is sent and no request is created/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("shows the answer with the document and version it rests on, and moves focus to the answer", async () => {
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    expect(mocks.tryClientAssistant).toHaveBeenCalledWith("project-1", "Where is the rent paid?");
    const line = await screen.findByText("La renta se paga en las oficinas del arrendador.");
    expect(screen.getByText("Contrato.docx · version 2")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "What the client would see" })).toBeInTheDocument();
    await waitFor(() => expect(line).toHaveFocus());
  });

  it("shows a loading state shaped like the result and keeps the button from asking twice", async () => {
    let resolve!: (value: ClientAssistantResult) => void;
    mocks.tryClientAssistant.mockReturnValue(new Promise((done) => (resolve = done)));
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    expect(screen.getByRole("button", { name: "Donna is reading…" })).toBeDisabled();
    expect(screen.getByLabelText("Client's question")).toBeDisabled();
    expect(mocks.tryClientAssistant).toHaveBeenCalledTimes(1);
    resolve(answered);
    await screen.findByText("La renta se paga en las oficinas del arrendador.");
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
  });

  it.each([
    ["no_piece", undefined, "It would be handed to the lawyer: the documents allowed for the client do not answer this question."],
    ["excluded_topic", undefined, /It would be handed to the lawyer: it is a topic Donna does not answer/],
    ["action", undefined, /It would be handed to the lawyer: it asks for something to be done/],
    ["urgent", undefined, /It would be handed to the lawyer: it is urgent/],
    ["unavailable", undefined, /It would be handed to the lawyer: Donna could not answer right now/],
    ["cap_reached", undefined, "It would be handed to the lawyer: this month's cap of Donna's answers has been used."],
    ["no_key", "donna_model_missing", /the firm has not chosen Donna's model yet/],
    ["no_key", "donna_key_missing", /the firm has no key of its own saved for Donna's model/],
    ["no_key", undefined, /the firm does not have Donna's model ready/],
  ] as const)("says it would hand the question to the lawyer, and why (%s %s)", async (reason, keyIssue, text) => {
    mocks.tryClientAssistant.mockResolvedValue(escalated({ reason, ...(keyIssue ? { key_issue: keyIssue } : {}) }));
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    const line = await screen.findByText(text);
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.queryByText("Based on")).not.toBeInTheDocument();
  });

  it("says an urgent question looks urgent, and that no time is promised", async () => {
    mocks.tryClientAssistant.mockResolvedValue(escalated({ reason: "excluded_topic", urgent: true }));
    render(<ClientAssistantTry projectId="project-1" />);
    await ask("When does it expire?");
    expect(await screen.findByText("The question looks urgent. Donna promises no response time.")).toBeInTheDocument();
  });

  it("reports a failure once, through the notifier, with no raw error, and offers the question again", async () => {
    mocks.tryClientAssistant.mockRejectedValue(Object.assign(new Error("secret db detail"), { status: 500 }));
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "The question could not be tried." });
    expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "What the client would see" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
    expect(screen.getByLabelText("Client's question")).toHaveValue("Where is the rent paid?");
  });

  it("says a question that is too long in the form, not in the notifier", async () => {
    mocks.tryClientAssistant.mockRejectedValue(Object.assign(new Error("long"), { status: 400, code: "client_question_too_long" }));
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    expect(await screen.findByRole("alert")).toHaveTextContent("The question is too long. Shorten it to 1500 characters or fewer.");
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("reads in Spanish", async () => {
    mocks.tryClientAssistant.mockResolvedValue(escalated({ reason: "action" }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientAssistantTry projectId="project-1" />
      </IntlClientProvider>,
    );
    const user = userEvent.setup();
    expect(screen.getByRole("heading", { name: "Probar como cliente", level: 2 })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Pregunta del cliente"), "Agenda una llamada");
    await user.click(screen.getByRole("button", { name: "Preguntar" }));
    expect(await screen.findByText(/Se turnaría al abogado: pide que se haga algo/)).toBeInTheDocument();
  });

  it("shows the fixed phrase the client would receive when the question goes to the lawyer, and says no request is made", async () => {
    mocks.tryClientAssistant.mockResolvedValue(escalated({ reason: "action" }));
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    expect(await screen.findByText(/It would be handed to the lawyer: it asks for something to be done/)).toBeInTheDocument();
    expect(screen.getByText("The client would receive: “No tengo una respuesta aprobada para eso. Lo turno al abogado.”")).toBeInTheDocument();
    expect(screen.getByText(/Nothing is sent and no request is created/)).toBeInTheDocument();
  });

  it("cites an answer a lawyer saved as «Lawyer's answer of <date>», not as a document", async () => {
    mocks.tryClientAssistant.mockResolvedValue({
      kind: "answered",
      text: "Se renueva automáticamente.",
      urgent: false,
      citations: [
        { kind: "answer", answer_id: "ans-1", title: "¿Se renueva?", approved_at: "2026-12-13T18:00:00Z" },
        { document_id: "d1", version_id: "v2", title: "Contrato.docx", version_number: 2 },
      ],
    });
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    expect(await screen.findByText("Lawyer's answer of December 13, 2026")).toBeInTheDocument();
    expect(screen.getByText("Contrato.docx · version 2")).toBeInTheDocument();
  });

  it("shows the same fixed phrase in Spanish for an urgent question", async () => {
    const reply = "No tengo una respuesta aprobada para eso. Lo turno al abogado.";
    mocks.tryClientAssistant.mockResolvedValue(escalated({ reason: "excluded_topic", urgent: true, client_reply: reply }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientAssistantTry projectId="project-1" />
      </IntlClientProvider>,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Pregunta del cliente"), "¿Cuándo vence?");
    await user.click(screen.getByRole("button", { name: "Preguntar" }));
    expect(await screen.findByText(`El cliente recibiría: “${reply}”`)).toBeInTheDocument();
  });

  it("does not show a phrase for an answer", async () => {
    render(<ClientAssistantTry projectId="project-1" />);
    await ask();
    await screen.findByText("La renta se paga en las oficinas del arrendador.");
    expect(screen.queryByText(/The client would receive/)).not.toBeInTheDocument();
  });

  it("counts the limit in characters as the server does, not in UTF-16 units: the maximum fits in emoji", async () => {
    render(<ClientAssistantTry projectId="project-1" />);
    const field = screen.getByLabelText("Client's question") as HTMLTextAreaElement;
    const user = userEvent.setup();
    await user.click(field);
    await user.paste("😀".repeat(CLIENT_QUESTION_MAX_CHARS));
    expect([...field.value]).toHaveLength(CLIENT_QUESTION_MAX_CHARS);
    // One more character is cut, and never half of a pair.
    await user.paste("😀");
    expect([...field.value]).toHaveLength(CLIENT_QUESTION_MAX_CHARS);
    expect(field.value.includes("\ud83d") && !field.value.endsWith("😀")).toBe(false);
  });
});

describe("the texts of the client assistant", () => {
  const leaves = (value: unknown, prefix = ""): string[] =>
    typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([key, one]) => leaves(one, prefix ? `${prefix}.${key}` : key))
      : [prefix];
  const source = readFileSync(resolve(process.cwd(), "src/app/components/report/ClientAssistantTry.tsx"), "utf8");

  it("has no key that nothing reads, in either language, and both have the same keys", () => {
    const es = leaves((esMX as { clientAssistant: unknown }).clientAssistant).sort();
    const en = leaves((enUS as { clientAssistant: unknown }).clientAssistant).sort();
    expect(es).toEqual(en);
    // `reason.*` is read through a computed key.
    const unused = es.filter((key) => !key.startsWith("reason.") && !source.includes(`"${key}"`));
    expect(unused).toEqual([]);
  });
});
