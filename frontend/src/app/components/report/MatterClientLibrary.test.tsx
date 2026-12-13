import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientLibrary, ClientLibraryPiece } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MatterClientLibrary } from "./MatterClientLibrary";

const mocks = vi.hoisted(() => ({
  getClientLibrary: vi.fn(),
  getClientAuthorizedPeople: vi.fn(),
  getClientAnswerCap: vi.fn(),
  getClientDonnaConversations: vi.fn(),
  markClientLibraryDocument: vi.fn(),
  unmarkClientLibraryDocument: vi.fn(),
  removeClientLibraryAnswer: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getClientLibrary: mocks.getClientLibrary,
  getClientAuthorizedPeople: mocks.getClientAuthorizedPeople,
  getClientAnswerCap: mocks.getClientAnswerCap,
  getClientDonnaConversations: mocks.getClientDonnaConversations,
  markClientLibraryDocument: mocks.markClientLibraryDocument,
  unmarkClientLibraryDocument: mocks.unmarkClientLibraryDocument,
  removeClientLibraryAnswer: mocks.removeClientLibraryAnswer,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  describeError: () => ({ message: "x" }),
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const piece = (over: Partial<ClientLibraryPiece> = {}): ClientLibraryPiece => ({
  document_id: "d1",
  filename: "Contrato.docx",
  state: "current",
  marked_version_id: "v2",
  marked_version_number: 2,
  current_version_id: "v2",
  current_version_number: 2,
  marked_by: "u1",
  marked_by_name: "Elena Editora",
  marked_at: "2026-12-12T18:00:00Z",
  ...over,
});
const library = (over: Partial<ClientLibrary> = {}): ClientLibrary => ({ retainer: true, can_write: true, pieces: [piece()], answers: [], ...over });
const renderPage = () => render(<MatterClientLibrary projectId="project-1" matterId="matter-1" />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getClientLibrary.mockResolvedValue(library());
  mocks.getClientAuthorizedPeople.mockResolvedValue({ retainer: true, can_write: true, people: [], client_accounts: { enabled: true, mail_available: true } });
  mocks.getClientDonnaConversations.mockResolvedValue({ retainer: true, conversations: [], next_before: null });
  mocks.getClientAnswerCap.mockResolvedValue({ retainer: true, can_write: true, monthly_cap: 50, is_default: true, default_cap: 50, month: "2026-12", used: 0, history: [] });
  mocks.markClientLibraryDocument.mockResolvedValue({ document_id: "d1", version_id: "v3", marked: true, changed: true });
  mocks.unmarkClientLibraryDocument.mockResolvedValue({ document_id: "d1", version_id: null, marked: false, changed: true });
});

const lawyerAnswer = { answer_id: "ans-1", request_id: "req-1", title: "¿Me conviene renovar el contrato?", approved_by: "u1", approved_by_name: "Elena Editora", approved_at: "2026-12-13T18:00:00Z" };

describe("MatterClientLibrary", () => {
  it("lists the answers a lawyer saved for the client, with who approved them, and removes one", async () => {
    const user = userEvent.setup();
    mocks.removeClientLibraryAnswer.mockResolvedValue({ answer_id: "ans-1", removed: true, changed: true });
    mocks.getClientLibrary.mockResolvedValue(library({ answers: [lawyerAnswer] }));
    renderPage();
    const section = await screen.findByTestId("client-library-answers");
    expect(within(section).getByRole("heading", { name: "Answers for the client" })).toBeInTheDocument();
    expect(within(section).getByText("Lawyer's answer · ¿Me conviene renovar el contrato?")).toBeInTheDocument();
    expect(within(section).getByText(/Approved by Elena Editora on Dec 13, 2026/)).toBeInTheDocument();
    mocks.getClientLibrary.mockResolvedValue(library({ answers: [] }));
    await user.click(within(section).getByRole("button", { name: "Remove from the client" }));
    await waitFor(() => expect(mocks.removeClientLibraryAnswer).toHaveBeenCalledWith("project-1", "ans-1"));
    expect(await screen.findByText(/No answers for the client yet/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("The answer is no longer for the client.");
  });

  it("a reader who may not change the library sees the answers and no action on them", async () => {
    mocks.getClientLibrary.mockResolvedValue(library({ can_write: false, answers: [lawyerAnswer] }));
    renderPage();
    const section = await screen.findByTestId("client-library-answers");
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a loading state shaped like the list, then each piece with its version, who and when", async () => {
    let resolve!: (value: ClientLibrary) => void;
    mocks.getClientLibrary.mockReturnValue(new Promise((done) => (resolve = done)));
    renderPage();
    expect(screen.getByLabelText("Loading \"For the client\"")).toHaveAttribute("aria-busy", "true");
    resolve(library());
    await screen.findByRole("heading", { name: "Documents for the client" });
    expect(screen.getByRole("heading", { name: "For the client", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Contrato.docx")).toBeInTheDocument();
    expect(screen.getByText("Current · Version 2")).toBeInTheDocument();
    expect(screen.getByText(/Marked by Elena Editora on Dec 12, 2026/)).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Matter sections" });
    expect(within(nav).getByRole("link", { name: "For the client" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "For the client" })).toHaveAttribute("href", "/projects/project-1/matters/matter-1/client-library");
    expect(mocks.getClientLibrary).toHaveBeenCalledWith("project-1");
  });

  it("states a piece whose document has a newer version as «New version not marked», with an action to mark the current one", async () => {
    mocks.getClientLibrary.mockResolvedValue(library({ pieces: [piece({ state: "newer_version", current_version_id: "v3", current_version_number: 3 })] }));
    renderPage();
    expect(await screen.findByText(/New version not marked · version 2 was marked and the current one is 3/)).toBeInTheDocument();
    expect(screen.queryByText(/^Current/)).not.toBeInTheDocument();
  });

  it("states a piece whose file was replaced in place as «Edited version not marked», with the action to mark it again", async () => {
    mocks.getClientLibrary.mockResolvedValue(library({ pieces: [piece({ state: "edited" })] }));
    renderPage();
    expect(await screen.findByText(/Edited version not marked · the file of version 2 changed after it was marked/)).toBeInTheDocument();
    expect(screen.queryByText(/^Current/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark the current version" })).toBeInTheDocument();
  });

  it("marking the current version asks the one line first, then marks that version and says so once", async () => {
    const user = userEvent.setup();
    mocks.getClientLibrary.mockResolvedValue(library({ pieces: [piece({ state: "newer_version", current_version_id: "v3", current_version_number: 3 })] }));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Mark the current version" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("The client will be able to read this version through Donna.")).toBeInTheDocument();
    expect(mocks.markClientLibraryDocument).not.toHaveBeenCalled();
    mocks.getClientLibrary.mockResolvedValue(library({ pieces: [piece({ marked_version_id: "v3", marked_version_number: 3, current_version_id: "v3", current_version_number: 3 })] }));
    await user.click(within(dialog).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(mocks.markClientLibraryDocument).toHaveBeenCalledWith("project-1", "d1", "v3"));
    expect(await screen.findByText("Current · Version 3")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("The current version is now allowed for the client.");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Documents for the client" })).toHaveFocus());
  });

  it("removing a piece reloads the list, says so once and puts focus on the list heading", async () => {
    const user = userEvent.setup();
    renderPage();
    const remove = await screen.findByRole("button", { name: "Remove from the client" });
    mocks.getClientLibrary.mockResolvedValue(library({ pieces: [] }));
    await user.click(remove);
    await waitFor(() => expect(mocks.unmarkClientLibraryDocument).toHaveBeenCalledWith("project-1", "d1"));
    expect(await screen.findByText(/No documents for the client yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Documents for the client" })).toHaveFocus());
  });

  it("reports a failed removal once, through the notifier, and keeps the piece", async () => {
    const user = userEvent.setup();
    mocks.unmarkClientLibraryDocument.mockRejectedValue(Object.assign(new Error("secret db detail"), { status: 500 }));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Remove from the client" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Couldn't remove the document from the client." });
    expect(screen.getByText("Contrato.docx")).toBeInTheDocument();
    expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("a reader who may not change it sees the list and no action", async () => {
    mocks.getClientLibrary.mockResolvedValue(library({ can_write: false }));
    renderPage();
    await screen.findByText("Contrato.docx");
    expect(screen.getByText(/Only the matter's owners and editors, or a firm administrator.*mark documents for the client/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove from the client" })).not.toBeInTheDocument();
  });

  it("says plainly that a person in training or a matter that is not a retainer has nothing here", async () => {
    mocks.getClientLibrary.mockRejectedValue(Object.assign(new Error("no"), { status: 403, code: "client_library_trainee" }));
    const first = renderPage();
    expect(await screen.findByText("\"For the client\" is not available here")).toBeInTheDocument();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    first.unmount();
    mocks.getClientLibrary.mockResolvedValue({ retainer: false, can_write: false, pieces: [], answers: [] });
    renderPage();
    expect(await screen.findByText("\"For the client\" is not available here")).toBeInTheDocument();
  });

  it("a failed load shows one retry on the page", async () => {
    const user = userEvent.setup();
    mocks.getClientLibrary.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 500 }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load \"For the client\".");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Contrato.docx")).toBeInTheDocument();
  });

  it("shows «Who can ask» below the list for a lawyer, and nothing of it where the library is not available", async () => {
    const first = renderPage();
    expect(await screen.findByRole("heading", { name: "Who can ask", level: 2 })).toBeInTheDocument();
    expect(mocks.getClientAuthorizedPeople).toHaveBeenCalledWith("project-1");
    first.unmount();
    mocks.getClientLibrary.mockRejectedValue(Object.assign(new Error("no"), { status: 403, code: "client_library_trainee" }));
    renderPage();
    expect(await screen.findByText("\"For the client\" is not available here")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Who can ask" })).not.toBeInTheDocument();
  });

  it("shows «Try as the client» to a lawyer who may change the library, and to nobody else", async () => {
    const first = renderPage();
    expect(await screen.findByRole("heading", { name: "Try as the client", level: 2 })).toBeInTheDocument();
    first.unmount();
    mocks.getClientLibrary.mockResolvedValue(library({ can_write: false }));
    const viewer = renderPage();
    await screen.findByText("Contrato.docx");
    expect(screen.queryByRole("heading", { name: "Try as the client" })).not.toBeInTheDocument();
    viewer.unmount();
    mocks.getClientLibrary.mockRejectedValue(Object.assign(new Error("no"), { status: 403, code: "client_library_trainee" }));
    renderPage();
    expect(await screen.findByText("\"For the client\" is not available here")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Try as the client" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Client's question")).not.toBeInTheDocument();
  });

  it("reads in Spanish", async () => {
    mocks.getClientLibrary.mockResolvedValue(library({ pieces: [piece({ state: "newer_version", current_version_id: "v3", current_version_number: 3 })] }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <MatterClientLibrary projectId="project-1" matterId="matter-1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Para el cliente", level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/Versión nueva sin marcar/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quitar del cliente" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Marcar la versión actual" })).toBeInTheDocument();
  });
});
