import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientRequestAnswers } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { CLIENT_ANSWER_MAX_CHARS, ClientAnswerCard, limitAnswer } from "./ClientAnswerCard";

const mocks = vi.hoisted(() => ({
  getClientRequestAnswers: vi.fn(),
  saveClientAnswerDraft: vi.fn(),
  approveClientAnswer: vi.fn(),
  resendClientAnswer: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getClientRequestAnswers: mocks.getClientRequestAnswers,
  saveClientAnswerDraft: mocks.saveClientAnswerDraft,
  approveClientAnswer: mocks.approveClientAnswer,
  resendClientAnswer: mocks.resendClientAnswer,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const view = (over: Partial<ClientRequestAnswers> = {}): ClientRequestAnswers => ({
  request_id: "req-1",
  can_write: true,
  will_send: true,
  draft: null,
  answers: [],
  ...over,
});
const approvedAnswer = (over: Partial<ClientRequestAnswers["answers"][number]> = {}): ClientRequestAnswers["answers"][number] => ({
  id: "ans-1",
  body: "Sí, la renovación es automática.",
  approved_at: "2026-12-13T18:00:00Z",
  approved_by: "u1",
  approved_by_name: "Elena Editora",
  as_piece: false,
  piece_removed: false,
  delivery: { state: "queued" },
  ...over,
});
const renderCard = (canAnswer = true) => render(<ClientAnswerCard projectId="project-1" requestId="req-1" canAnswer={canAnswer} />);
const box = () => screen.getByRole("textbox", { name: "Answer for the client" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getClientRequestAnswers.mockResolvedValue(view());
  mocks.saveClientAnswerDraft.mockResolvedValue(view({ draft: { id: "ans-1", body: "x", updated_at: "2026-12-13T17:00:00Z" } }));
  mocks.approveClientAnswer.mockResolvedValue(view({ answers: [approvedAnswer()] }));
  mocks.resendClientAnswer.mockResolvedValue(view({ answers: [approvedAnswer({ delivery: { state: "queued" } })] }));
});

describe("ClientAnswerCard", () => {
  it("shows a loading state shaped like the card, then the box, with the one-line confirmation and the checkbox off", async () => {
    let resolve!: (value: ClientRequestAnswers) => void;
    mocks.getClientRequestAnswers.mockReturnValue(new Promise((done) => (resolve = done)));
    renderCard();
    expect(screen.getByLabelText("Loading the answer")).toHaveAttribute("aria-busy", "true");
    resolve(view());
    expect(await screen.findByRole("heading", { name: "Answer for the client" })).toBeInTheDocument();
    expect(screen.getByTestId("client-answer-confirmation")).toHaveTextContent("It will be sent to the client's WhatsApp group as it is.");
    expect(screen.getByRole("checkbox", { name: /Also save as an answer for the client/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Approve and send" })).toBeDisabled();
    expect(mocks.getClientRequestAnswers).toHaveBeenCalledWith("project-1", "req-1");
  });

  it("says it in Spanish with the wording of the plan", async () => {
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientAnswerCard projectId="project-1" requestId="req-1" canAnswer />
      </IntlClientProvider>,
    );
    expect(await screen.findByRole("textbox", { name: "Respuesta para el cliente" })).toBeInTheDocument();
    expect(screen.getByTestId("client-answer-confirmation")).toHaveTextContent("Se enviará al grupo de WhatsApp del cliente tal como está.");
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aprobar y enviar" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Guardar también como respuesta para el cliente/ })).not.toBeChecked();
  });

  it("loads nothing and shows nothing to a person who may not answer, nor when the server refuses a person in training", async () => {
    const first = renderCard(false);
    expect(first.container).toBeEmptyDOMElement();
    expect(mocks.getClientRequestAnswers).not.toHaveBeenCalled();
    first.unmount();
    mocks.getClientRequestAnswers.mockRejectedValue(Object.assign(new Error("no"), { status: 403, code: "client_library_trainee" }));
    const second = renderCard();
    await waitFor(() => expect(second.container).toBeEmptyDOMElement());
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("saves the draft without sending anything, and says so", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.type(await screen.findByRole("textbox", { name: "Answer for the client" }), "Primer texto");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(mocks.saveClientAnswerDraft).toHaveBeenCalledWith("project-1", "req-1", "Primer texto");
    expect(await screen.findByRole("status")).toHaveTextContent("Draft saved. Nothing was sent.");
    expect(mocks.approveClientAnswer).not.toHaveBeenCalled();
  });

  it("starts from the saved draft", async () => {
    mocks.getClientRequestAnswers.mockResolvedValue(view({ draft: { id: "ans-1", body: "Borrador guardado", updated_at: "2026-12-13T17:00:00Z" } }));
    renderCard();
    expect(await screen.findByDisplayValue("Borrador guardado")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("approves the exact text on the screen, with the choice of keeping it as a piece, then shows what became of it", async () => {
    const user = userEvent.setup();
    mocks.getClientRequestAnswers.mockResolvedValue(view({ draft: { id: "ans-1", body: "Antes", updated_at: "2026-12-13T17:00:00Z" } }));
    renderCard();
    const field = await screen.findByDisplayValue("Antes");
    await user.clear(field);
    await user.type(field, "Texto final");
    await user.click(screen.getByRole("checkbox", { name: /Also save as an answer for the client/ }));
    await user.click(screen.getByRole("button", { name: "Approve and send" }));
    await waitFor(() => expect(mocks.approveClientAnswer).toHaveBeenCalledWith("project-1", "req-1", "ans-1", { body: "Texto final", save_as_piece: true }));
    expect(mocks.saveClientAnswerDraft).not.toHaveBeenCalled();
    const list = await screen.findByTestId("client-answer-approved");
    expect(list).toHaveTextContent("Sí, la renovación es automática.");
    expect(screen.getByTestId("client-answer-delivery")).toHaveTextContent("Waiting to be sent to the client's group.");
    expect(within(list).getByText(/Approved by Elena Editora/)).toBeInTheDocument();
    // The form is empty again and the choice is back to «no».
    expect(box()).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: /Also save as an answer for the client/ })).not.toBeChecked();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Approved answers" })).toHaveFocus());
  });

  it("with no draft yet it saves the text as one first, then approves that very text; the default is not to keep it as a piece", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.type(await screen.findByRole("textbox", { name: "Answer for the client" }), "Directo");
    await user.click(screen.getByRole("button", { name: "Approve and send" }));
    await waitFor(() => expect(mocks.approveClientAnswer).toHaveBeenCalledWith("project-1", "req-1", "ans-1", { body: "Directo", save_as_piece: false }));
    expect(mocks.saveClientAnswerDraft).toHaveBeenCalledWith("project-1", "req-1", "Directo");
  });

  it("says that a question with no WhatsApp message sends nothing", async () => {
    mocks.getClientRequestAnswers.mockResolvedValue(view({ will_send: false, answers: [approvedAnswer({ delivery: { state: "no_whatsapp" } })] }));
    renderCard();
    expect(await screen.findByTestId("client-answer-confirmation")).toHaveTextContent("This question has no WhatsApp message to answer, so approving will not send anything to a group.");
    expect(screen.getByTestId("client-answer-delivery")).toHaveTextContent("Not sent: this question did not come from a WhatsApp message.");
    expect(screen.queryByRole("button", { name: "Send again" })).not.toBeInTheDocument();
  });

  it("says when it was sent, and why it was not, with a way to send it again", async () => {
    mocks.getClientRequestAnswers.mockResolvedValue(
      view({
        answers: [
          approvedAnswer({ id: "ans-2", delivery: { state: "sent", at: "2026-12-13T18:05:00Z" } }),
          approvedAnswer({ id: "ans-1", as_piece: true, delivery: { state: "not_sent", reason: "sender_not_authorized" } }),
        ],
      }),
    );
    const user = userEvent.setup();
    renderCard();
    const deliveries = await screen.findAllByTestId("client-answer-delivery");
    expect(deliveries[0]).toHaveTextContent(/Sent to the client's group on Dec 13, 2026/);
    expect(deliveries[1]).toHaveTextContent("Not sent: the person who asked is no longer authorized.");
    expect(screen.getByText("Saved as an answer for the client.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(mocks.resendClientAnswer).toHaveBeenCalledWith("project-1", "req-1", "ans-1"));
  });

  it("reports a failed approval once through the notifier and keeps the text", async () => {
    const user = userEvent.setup();
    mocks.approveClientAnswer.mockRejectedValue(Object.assign(new Error("secret db detail"), { status: 500 }));
    mocks.getClientRequestAnswers.mockResolvedValue(view({ draft: { id: "ans-1", body: "Texto", updated_at: "2026-12-13T17:00:00Z" } }));
    renderCard();
    await screen.findByDisplayValue("Texto");
    await user.click(screen.getByRole("button", { name: "Approve and send" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "The answer could not be approved." });
    expect(screen.getByDisplayValue("Texto")).toBeInTheDocument();
    expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
  });

  it("an answer approved by someone else meanwhile is read again and said so, without a failure popup", async () => {
    const user = userEvent.setup();
    mocks.approveClientAnswer.mockRejectedValue(Object.assign(new Error("x"), { status: 409, code: "client_answer_already_approved" }));
    mocks.getClientRequestAnswers.mockResolvedValue(view({ draft: { id: "ans-1", body: "Texto", updated_at: "2026-12-13T17:00:00Z" } }));
    renderCard();
    await screen.findByDisplayValue("Texto");
    mocks.getClientRequestAnswers.mockResolvedValue(view({ answers: [approvedAnswer()] }));
    await user.click(screen.getByRole("button", { name: "Approve and send" }));
    expect(await screen.findByTestId("client-answer-approved")).toBeInTheDocument();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("offers a retry when the answer cannot be loaded", async () => {
    mocks.getClientRequestAnswers.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 500 }));
    const user = userEvent.setup();
    renderCard();
    expect(await screen.findByRole("alert")).toHaveTextContent("The answer could not be loaded.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Answer for the client" })).toBeInTheDocument();
  });

  it("cuts the text to the most the server accepts, by code points", () => {
    expect(limitAnswer("a".repeat(CLIENT_ANSWER_MAX_CHARS + 5))).toHaveLength(CLIENT_ANSWER_MAX_CHARS);
    expect([...limitAnswer("😀".repeat(CLIENT_ANSWER_MAX_CHARS + 5))]).toHaveLength(CLIENT_ANSWER_MAX_CHARS);
  });
});
