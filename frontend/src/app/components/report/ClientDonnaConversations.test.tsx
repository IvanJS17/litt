import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientDonnaConversation, ClientDonnaConversations as Page } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { ClientDonnaConversations } from "./ClientDonnaConversations";

const mocks = vi.hoisted(() => ({ get: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getClientDonnaConversations: mocks.get,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  describeError: (_error: unknown, options: { action?: string } = {}) => ({ message: `Classified: ${options.action}` }),
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const NOT_SENT_LONG = "Esto es una pregunta muy larga ".repeat(20) + "https://ejemplo.mx/" + "a".repeat(180);
const conversation = (over: Partial<ClientDonnaConversation> = {}): ClientDonnaConversation => ({
  id: "c1",
  seq: 3,
  at: "2026-12-12T18:00:00Z",
  door: "whatsapp",
  asker: { kind: "client_person", name: "Carlos Cliente", role_title: "Director" },
  recorded_texts: true,
  question: "¿Dónde se paga la renta?",
  answer: "En las oficinas del arrendador.",
  result: "answered",
  reason: null,
  key_issue: null,
  urgent: false,
  request_id: null,
  citations: [{ kind: "document", document_id: "d1", version_id: "v2", version_number: 2, title: "Contrato.docx" }],
  delivery: { state: "sent", at: "2026-12-12T18:00:05Z", text: "En las oficinas del arrendador.\n\nFuente: Contrato.docx (versión 2)" },
  ...over,
});
const page = (items: ClientDonnaConversation[], next: number | null = null): Page => ({ retainer: true, conversations: items, next_before: next });
const renderSection = (locale: "es-MX" | "en-US" = "es-MX") =>
  render(
    <IntlClientProvider locale={locale} messages={locale === "es-MX" ? esMX : enUS}>
      <ClientDonnaConversations projectId="project-1" matterId="matter-1" />
    </IntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(page([conversation()]));
});

describe("ClientDonnaConversations", () => {
  it("lists a WhatsApp answer: when, door, who with role, the question, the answer, the cited piece with its version and that it was sent", async () => {
    renderSection();
    const row = await screen.findByTestId("conversation");
    expect(screen.getByRole("heading", { name: "Conversaciones con Donna" })).toBeInTheDocument();
    expect(row).toHaveTextContent("WhatsApp");
    expect(row).toHaveTextContent("Carlos Cliente, Director");
    expect(within(row).getByText("¿Dónde se paga la renta?")).toBeInTheDocument();
    expect(within(row).getByText("En las oficinas del arrendador.")).toBeInTheDocument();
    expect(within(row).getByText("Contrato.docx · versión 2")).toBeInTheDocument();
    expect(row).toHaveTextContent(/Enviada por WhatsApp el/);
    // What was sent differs from what Donna composed (it carries the source line): it is shown too.
    expect(within(row).getByText("Texto enviado")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith("project-1", { limit: 25 });
  });

  it("an answer that was not sent never calls its text «sent», in either language, whatever the reason it was not sent", async () => {
    for (const [locale, notSentLabel, sentLabel, notSentLine] of [
      ["es-MX", "Texto que no se envió", "Texto enviado", /No enviada:/],
      ["en-US", "Text that was not sent", "Text sent", /Not sent:/],
    ] as const) {
      for (const [reason, reasonLine] of [
        ["send_failed", locale === "es-MX" ? /WhatsApp no la entregó tras varios intentos/ : /WhatsApp failed to deliver it after several tries/],
        ["switch_off", locale === "es-MX" ? /Donna ya no estaba activada en el grupo/ : /Donna was no longer turned on in the group/],
      ] as const) {
        // The text that was not sent differs from the answer Donna composed (it carries the source line).
        mocks.get.mockResolvedValue(page([conversation({
          delivery: { state: "not_sent", reason, at: "2026-12-12T18:00:05Z", text: "En las oficinas del arrendador.\n\nFuente: Contrato.docx" },
        })]));
        const { unmount } = renderSection(locale);
        const row = await screen.findByTestId("conversation");
        expect(row, `${locale} ${reason}`).toHaveTextContent(notSentLine);
        expect(row, `${locale} ${reason}`).toHaveTextContent(reasonLine);
        expect(within(row).getByText(notSentLabel)).toBeInTheDocument();
        expect(within(row).getByText(/Fuente: Contrato\.docx/)).toBeInTheDocument();
        expect(within(row).queryByText(sentLabel)).not.toBeInTheDocument();
        expect(row).not.toHaveTextContent(/Enviada por WhatsApp el|Sent by WhatsApp on/);
        unmount();
      }
    }
  });

  it("is titled «Conversaciones con Donna» in both languages, never the cap's «Respuestas de Donna»", async () => {
    const view = renderSection("en-US");
    expect(await screen.findByRole("heading", { name: "Conversations with Donna" })).toBeInTheDocument();
    expect(screen.queryByText(/Donna's answers this month/)).not.toBeInTheDocument();
    view.unmount();
    renderSection("es-MX");
    expect(await screen.findByRole("heading", { name: "Conversaciones con Donna" })).toBeInTheDocument();
    expect(screen.queryByText(/Respuestas de Donna este mes/)).not.toBeInTheDocument();
  });

  it("a hand-over says «Turnada al abogado», why, the fixed phrase, and links to the matter's requests; the test door is marked", async () => {
    mocks.get.mockResolvedValue(
      page([
        conversation({
          id: "c2", door: "whatsapp", result: "escalated", reason: "excluded_topic", answer: "No tengo una respuesta aprobada para eso. Lo turno al abogado.", question: "¿Cuánto cuestan los honorarios?",
          request_id: "r1", citations: [], urgent: true, delivery: { state: "not_sent", reason: "switch_off", at: "2026-12-12T18:00:05Z", text: "No tengo una respuesta aprobada para eso. Lo turno al abogado." },
        }),
        conversation({
          id: "c3", door: "prueba", asker: { kind: "member", name: "Elena Editora", role_title: null }, result: "escalated", reason: "no_key", key_issue: "donna_model_missing",
          answer: "No tengo una respuesta aprobada para eso. Lo turno al abogado.", citations: [], delivery: { state: "not_applicable" },
        }),
      ]),
    );
    renderSection();
    const [handed, test] = await screen.findAllByTestId("conversation");
    expect(within(handed!).getByText("Turnada al abogado")).toBeInTheDocument();
    expect(handed).toHaveTextContent("Motivo: es un tema que Donna no responde");
    expect(handed).toHaveTextContent("Frase para el cliente: “No tengo una respuesta aprobada para eso. Lo turno al abogado.”");
    expect(handed).toHaveTextContent("La pregunta parecía urgente.");
    expect(handed).toHaveTextContent("No enviada: Donna ya no estaba activada en el grupo.");
    expect(within(handed!).getByRole("link", { name: "Ver las solicitudes del asunto" })).toHaveAttribute("href", "/projects/project-1/matters/matter-1/requests");
    expect(test).toHaveTextContent("Probar como cliente");
    expect(test).toHaveTextContent("Elena Editora");
    expect(test).toHaveTextContent("todavía no había elegido el Modelo de Donna");
    expect(within(test!).queryByRole("link")).not.toBeInTheDocument();
    expect(test).not.toHaveTextContent(/Enviada|No enviada/);
  });

  it("a portal question is marked «Portal» with the name of the person; one the lawyer who invited them could not take says so, with no request and the text sent", async () => {
    mocks.get.mockResolvedValue(
      page([
        conversation({ id: "p1", door: "portal", asker: { kind: "client_person", name: "Ana Pérez", role_title: "Gerente" }, delivery: { state: "not_applicable" }, citations: [] }),
        conversation({
          id: "p2", door: "portal", asker: { kind: "client_person", name: "Ana Pérez", role_title: "Gerente" }, delivery: { state: "not_applicable" }, citations: [],
          result: "escalated", reason: "unavailable", request_id: null, question: "¿Dónde se paga la renta?", answer: "Donna no puede responder por ahora. Comunícate con tu despacho.",
        }),
      ]),
    );
    renderSection();
    const rows = await screen.findAllByTestId("conversation");
    expect(rows[0]).toHaveTextContent("Portal");
    expect(rows[0]).toHaveTextContent("Ana Pérez, Gerente");
    expect(rows[0]).not.toHaveTextContent("Enviada por WhatsApp");
    expect(rows[1]).toHaveTextContent("Sin respuesta y sin solicitud");
    expect(rows[1]).toHaveTextContent("ya no tiene acceso al asunto");
    expect(rows[1]).toHaveTextContent("Texto enviado al cliente: “Donna no puede responder por ahora. Comunícate con tu despacho.”");
    expect(rows[1]).not.toHaveTextContent("Turnada al abogado");
    expect(within(rows[1]).queryByRole("link")).not.toBeInTheDocument();
  });

  it("an unconfirmed send and a person with no name are said plainly; a row from before the texts says so and shows none", async () => {
    mocks.get.mockResolvedValue(
      page([
        conversation({ id: "c4", asker: { kind: "client_person", name: null, role_title: null }, delivery: { state: "unconfirmed" } }),
        conversation({ id: "c5", recorded_texts: false, question: null, answer: null, result: "answered", delivery: { state: "unconfirmed" } }),
      ]),
    );
    renderSection();
    const [unconfirmed, old] = await screen.findAllByTestId("conversation");
    expect(unconfirmed).toHaveTextContent("Persona autorizada");
    expect(unconfirmed).toHaveTextContent("Envío sin confirmar");
    expect(old).toHaveTextContent("Se registró antes de que se guardara el texto");
    expect(within(old!).queryByText("Pregunta")).not.toBeInTheDocument();
  });

  it("long text and an unbroken value wrap instead of overflowing; the question keeps its line breaks", async () => {
    mocks.get.mockResolvedValue(page([conversation({ question: NOT_SENT_LONG, answer: "Línea uno\nLínea dos" })]));
    renderSection();
    const question = await screen.findByText(NOT_SENT_LONG.trim(), { exact: false });
    expect(question.className).toContain("[overflow-wrap:anywhere]");
    expect(question.className).toContain("whitespace-pre-wrap");
  });

  it("shows a loading state with the section's layout, then an empty state", async () => {
    let resolve!: (value: Page) => void;
    mocks.get.mockReturnValue(new Promise((done) => (resolve = done)));
    const { container } = renderSection();
    expect(screen.getByLabelText("Cargando las conversaciones")).toHaveAttribute("aria-busy", "true");
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(3);
    resolve(page([]));
    expect(await screen.findByTestId("conversations-empty")).toHaveTextContent("Donna todavía no ha recibido ninguna pregunta en este asunto.");
  });

  it("loads the earlier page with the cursor and appends it; a failure there is reported with a retry, and the list stays", async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValueOnce(page([conversation({ id: "c9", seq: 9 })], 9));
    renderSection();
    await screen.findByTestId("conversation");
    mocks.get.mockRejectedValueOnce(new Error("down"));
    await user.click(screen.getByRole("button", { name: "Ver conversaciones anteriores" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0]![1]).toMatchObject({ action: "cargar las conversaciones anteriores" });
    expect(screen.getAllByTestId("conversation")).toHaveLength(1);
    mocks.get.mockResolvedValueOnce(page([conversation({ id: "c5", seq: 5, question: "Pregunta anterior" })], null));
    await user.click(screen.getByRole("button", { name: "Ver conversaciones anteriores" }));
    expect(await screen.findByText("Pregunta anterior")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenLastCalledWith("project-1", { limit: 25, before: 9 });
    expect(screen.getAllByTestId("conversation")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Ver conversaciones anteriores" })).not.toBeInTheDocument();
  });

  it("is hidden for a matter that is not a retainer and for a person in training; a failure to load is classified and offers a retry", async () => {
    mocks.get.mockResolvedValueOnce({ retainer: false, conversations: [], next_before: null });
    const first = renderSection();
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    mocks.get.mockRejectedValueOnce({ code: "client_library_trainee" });
    const second = renderSection();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(second.container).toBeEmptyDOMElement();
    second.unmount();
    mocks.get.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    renderSection();
    expect(await screen.findByRole("alert")).toHaveTextContent("Classified: No se pudieron cargar las conversaciones.");
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByTestId("conversation")).toBeInTheDocument();
  });
});
