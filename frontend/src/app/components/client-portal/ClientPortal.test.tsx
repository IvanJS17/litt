import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientPortalAnswer, ClientPortalPiece, ClientPortalQuestion, ClientPortalRequest } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import { ClientPortal } from "./ClientPortal";
import { ClientPortalAsk } from "./ClientPortalAsk";

// What a signed-in client does in the portal (docs/client-accounts.md, C7-5): asks Donna (one id per send, the same one on a retry),
// reads their own questions and what they were told, opens a piece as text, and what each failure looks like. The calls are mocked; the
// server's own checks are in the backend suites.
const mocks = vi.hoisted(() => ({ ask: vi.fn(), questions: vi.fn(), pieces: vi.fn(), piece: vi.fn(), requests: vi.fn(), connections: vi.fn(), notifyError: vi.fn(), end: vi.fn(), signOut: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    askClientDonna: mocks.ask,
    getClientQuestions: mocks.questions,
    getClientPieces: mocks.pieces,
    getClientRequests: mocks.requests,
    getClientConnections: mocks.connections,
    getClientPieceText: mocks.piece,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: mocks.notifyError,
}));

const SELF = { firm_name: "Despacho Aurora", name: "Ana Pérez" };
const ANSWER: ClientPortalAnswer = { result: "answered", text: "El apoderado recibe las notificaciones.", citations: [{ kind: "document", piece_id: "d1", title: "poder.docx", version_number: 1 }] };
const question = (n: number, over: Partial<ClientPortalQuestion> = {}): ClientPortalQuestion => ({
    id: `q${n}`, seq: n, at: "2026-12-13T16:00:00Z", question: `Pregunta ${n}`, answer: ANSWER, ...over,
});
const PIECE: ClientPortalPiece = { piece_id: "d1", kind: "document", title: "poder.docx", version_number: 1, marked_at: "2026-12-12T16:00:00Z" };
const ANSWER_PIECE: ClientPortalPiece = { piece_id: "a1", kind: "answer", title: "Visitas", version_number: null, marked_at: "2026-12-13T12:00:00Z" };

const renderPortal = (locale: "en-US" | "es-MX" = "en-US") => {
    const tree = (
        <ClientPortal self={SELF} busy={false} onSignOut={mocks.signOut} onAccessEnd={mocks.end} />
    );
    return render(locale === "es-MX" ? <IntlClientProvider locale="es-MX" messages={esMX as never}>{tree}</IntlClientProvider> : tree);
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.questions.mockResolvedValue({ questions: [], next_before: null });
    mocks.pieces.mockResolvedValue({ pieces: [PIECE] });
    mocks.requests.mockResolvedValue({ requests: [], next_before: null });
    mocks.connections.mockResolvedValue({ connections: [], server_url: "https://mcp.litt.example/client-mcp" });
    mocks.ask.mockResolvedValue(ANSWER);
    mocks.piece.mockResolvedValue({ ...PIECE, text: "PODER GENERAL. El apoderado puede recibir notificaciones." });
});

describe("the portal's box to ask Donna", () => {
    it("says in one short line what Donna answers from, and sends the question with its id, the language and nothing else", async () => {
        const user = userEvent.setup();
        renderPortal();
        expect(screen.getByText("Donna answers only from what your firm marked for you. If she can't, she passes your question to the lawyer.")).toBeInTheDocument();
        const submit = screen.getByRole("button", { name: "Ask" });
        expect(submit).toBeDisabled();
        await user.type(screen.getByLabelText("Your question"), "  ¿Quién recibe las notificaciones?  ");
        await user.click(submit);
        await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(1));
        expect(mocks.ask).toHaveBeenCalledWith({ question: "¿Quién recibe las notificaciones?", clientMessageId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/), locale: "en-US" });
        // The box is emptied and the list is read again.
        await waitFor(() => expect(screen.getByLabelText("Your question")).toHaveValue(""));
        await waitFor(() => expect(mocks.questions).toHaveBeenCalledTimes(2));
    });

    it("speaks Spanish, and sends the language it speaks", async () => {
        const user = userEvent.setup();
        renderPortal("es-MX");
        expect(screen.getByRole("heading", { name: "Pregúntale a Donna" })).toBeInTheDocument();
        expect(screen.getByText(/Donna responde solo con lo que tu despacho marcó para ti/)).toBeInTheDocument();
        await user.type(screen.getByLabelText("Tu pregunta"), "Hola");
        await user.click(screen.getByRole("button", { name: "Preguntar" }));
        await waitFor(() => expect(mocks.ask).toHaveBeenCalledWith(expect.objectContaining({ locale: "es-MX" })));
    });

    it("sends the SAME id when the same text is sent again after a failure, and a new one for a new text or after an answer", async () => {
        const user = userEvent.setup();
        mocks.ask.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        renderPortal();
        await user.type(screen.getByLabelText("Your question"), "Primera");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
        expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Could not send your question." });
        // The text stays, so the person can send it again (or use the notice's retry): the same send.
        expect(screen.getByLabelText("Your question")).toHaveValue("Primera");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(2));
        expect(mocks.ask.mock.calls[1][0].clientMessageId).toBe(mocks.ask.mock.calls[0][0].clientMessageId);
        // Another question is another send.
        await user.type(screen.getByLabelText("Your question"), "Segunda");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(3));
        expect(mocks.ask.mock.calls[2][0].clientMessageId).not.toBe(mocks.ask.mock.calls[0][0].clientMessageId);
        // The retry the notice offers sends the same text with the same id.
        mocks.ask.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await user.type(screen.getByLabelText("Your question"), "Tercera");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(2));
        const retry = mocks.notifyError.mock.calls[1][1].onRetry as () => void;
        retry();
        await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(5));
        expect(mocks.ask.mock.calls[4][0].clientMessageId).toBe(mocks.ask.mock.calls[3][0].clientMessageId);
    });

    it("cuts a question at 1,500 characters and says so when the server says it is too long", async () => {
        const user = userEvent.setup();
        mocks.ask.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 400, code: "client_question_too_long" }));
        renderPortal();
        const box = screen.getByLabelText("Your question");
        await user.click(box);
        await user.paste("a".repeat(1600));
        expect([...(box as HTMLTextAreaElement).value]).toHaveLength(1500);
        await user.click(screen.getByRole("button", { name: "Ask" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Your question can't be longer than 1500 characters.");
        expect(mocks.notifyError).not.toHaveBeenCalled();
        await user.type(box, "b");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("tells the page when the access ended (signed out, terms moved) and shows nothing of its own; a second click while asking does nothing", async () => {
        const user = userEvent.setup();
        let release!: (value: ClientPortalAnswer) => void;
        mocks.ask.mockReturnValueOnce(new Promise((done) => (release = done)));
        const onAsked = vi.fn();
        render(<ClientPortalAsk onAsked={onAsked} onAccessEnd={mocks.end} />);
        await user.type(screen.getByLabelText("Your question"), "Hola");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        expect(screen.getByRole("button", { name: "Asking…" })).toBeDisabled();
        release(ANSWER);
        await waitFor(() => expect(onAsked).toHaveBeenCalledTimes(1));
        mocks.ask.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        await user.type(screen.getByLabelText("Your question"), "Otra");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
        mocks.ask.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 403, code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } }));
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "terms", version: "2027-01-15" }));
        mocks.ask.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 403, code: "client_terms_acceptance_required" }));
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "terms", version: "" }));
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });
});

describe("the person's own questions", () => {
    it("shows what they asked and exactly what they were told, newest first, with the pieces an answer rests on; each result says what it was", async () => {
        mocks.questions.mockResolvedValue({
            questions: [
                question(3, { answer: { result: "unavailable", text: "Donna no puede responder por ahora. Comunícate con tu despacho.", citations: [] } }),
                question(2, { answer: { result: "escalated", text: "No tengo una respuesta aprobada para eso. Lo turno al abogado.", citations: [] } }),
                question(1, { answer: { result: "answered", text: "Respuesta.", citations: [{ kind: "answer", piece_id: "a1", title: "Visitas", approved_at: "2026-12-13T12:00:00Z" }, { kind: "answer", piece_id: "a2", title: null, approved_at: null }, { kind: "document", piece_id: "d2", title: null, version_number: null }, { kind: "document", piece_id: "d3", title: "contrato.docx", version_number: 2 }, { kind: "document", piece_id: "d4", title: null, version_number: 3 }] } }),
            ],
            next_before: null,
        });
        renderPortal();
        const rows = await screen.findAllByTestId("portal-question");
        expect(rows).toHaveLength(3);
        expect(within(rows[0]).getByText("Pregunta 3")).toBeInTheDocument();
        expect(rows[0]).toHaveTextContent("Donna could not answer");
        expect(rows[0]).toHaveTextContent("Donna no puede responder por ahora. Comunícate con tu despacho.");
        expect(rows[1]).toHaveTextContent("Donna passed it to the lawyer");
        expect(rows[2]).toHaveTextContent("Donna answered");
        expect(within(rows[2]).getByRole("button", { name: /^The lawyer's answer of .*2026$/ })).toBeInTheDocument();
        expect(within(rows[2]).getByRole("button", { name: "The lawyer's answer" })).toBeInTheDocument();
        expect(within(rows[2]).getByRole("button", { name: "Piece without a name" })).toBeInTheDocument();
        expect(within(rows[2]).getByRole("button", { name: "contrato.docx · version 2" })).toBeInTheDocument();
        expect(within(rows[2]).getByRole("button", { name: "Piece without a name · version 3" })).toBeInTheDocument();
        expect(within(rows[0]).queryByText("Sources")).not.toBeInTheDocument();
    });

    it("says there is nothing yet, and shows the loading state first", async () => {
        let resolve!: (value: unknown) => void;
        mocks.questions.mockReturnValue(new Promise((done) => (resolve = done)));
        renderPortal();
        expect(screen.getByText("Loading your questions")).toBeInTheDocument();
        resolve({ questions: [], next_before: null });
        expect(await screen.findByText("You haven't asked anything yet.")).toBeInTheDocument();
    });

    it("loads the older page with the cursor, appends it once (no repeats), and keeps the list when that fails, offering a retry", async () => {
        const user = userEvent.setup();
        mocks.questions.mockResolvedValueOnce({ questions: [question(3), question(2)], next_before: 2 });
        renderPortal();
        await screen.findAllByTestId("portal-question");
        mocks.questions.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await user.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
        expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Could not load more questions." });
        expect(screen.getAllByTestId("portal-question")).toHaveLength(2);
        mocks.questions.mockResolvedValueOnce({ questions: [question(2), question(1)], next_before: null });
        await user.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(screen.getAllByTestId("portal-question")).toHaveLength(3));
        expect(mocks.questions).toHaveBeenLastCalledWith(2);
        expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    });

    it("after a question is sent, the list is read again and the newest one takes the focus", async () => {
        const user = userEvent.setup();
        mocks.questions.mockResolvedValueOnce({ questions: [question(1)], next_before: null });
        renderPortal();
        await screen.findAllByTestId("portal-question");
        mocks.questions.mockResolvedValue({ questions: [question(2, { question: "La nueva" }), question(1)], next_before: null });
        await user.type(screen.getByLabelText("Your question"), "La nueva");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        // Read the list again on each try: a row list captured once is the old one when the reread has not landed yet.
        await waitFor(() => expect(screen.getAllByTestId("portal-question")).toHaveLength(2));
        await waitFor(() => expect(within(screen.getAllByTestId("portal-question")[0]).getByRole("heading", { level: 3 })).toHaveFocus());
        expect(screen.getAllByTestId("portal-question")[0]).toHaveTextContent("La nueva");
    });

    it("reports a failure to load once, with a retry that reads again; a lost access is the page's to handle", async () => {
        const user = userEvent.setup();
        mocks.questions.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        renderPortal();
        expect(await screen.findByText("Could not load your questions.")).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
        expect(await screen.findByText("You haven't asked anything yet.")).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    });

    it("hands a lost session or moved terms to the page, with no message of its own", async () => {
        mocks.questions.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        mocks.pieces.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 403, code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } }));
        renderPortal();
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "terms", version: "2027-01-15" }));
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("hands moved terms or a lost session met while loading more to the page", async () => {
        const user = userEvent.setup();
        mocks.questions.mockResolvedValueOnce({ questions: [question(2)], next_before: 2 });
        renderPortal();
        await screen.findAllByTestId("portal-question");
        mocks.questions.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        await user.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });
});

describe("the pieces", () => {
    it("lists what Donna may cite with the version and date of the mark, and a lawyer's answer as such; empty says so", async () => {
        mocks.pieces.mockResolvedValue({ pieces: [ANSWER_PIECE, PIECE, { ...PIECE, piece_id: "d9", title: null }] });
        renderPortal();
        expect(await screen.findByRole("button", { name: "Read: Visitas" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Read: poder.docx" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Read: Piece without a name" })).toBeInTheDocument();
        expect(screen.getByText(/^The lawyer's answer · December 13, 2026$/)).toBeInTheDocument();
        expect(screen.getAllByText(/^Version 1 · marked on December 12, 2026$/)).toHaveLength(2);
        expect(screen.getByText("These are the pieces your firm marked for you. Donna answers only from them.")).toBeInTheDocument();
    });

    it("says when the firm has marked nothing, and reports a failure with a retry", async () => {
        const user = userEvent.setup();
        mocks.pieces.mockResolvedValueOnce({ pieces: [] });
        const { unmount } = renderPortal();
        expect(await screen.findByText("Your firm hasn't marked any piece yet.")).toBeInTheDocument();
        unmount();
        mocks.pieces.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        renderPortal();
        expect(await screen.findByText("Could not load the pieces.")).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
        expect(await screen.findByRole("button", { name: "Read: poder.docx" })).toBeInTheDocument();
    });

    it("opens a piece as TEXT (no file, no link to one), says it is the text Donna reads, and goes back", async () => {
        const user = userEvent.setup();
        renderPortal();
        await user.click(await screen.findByRole("button", { name: "Read: poder.docx" }));
        expect(mocks.piece).toHaveBeenCalledWith("d1", expect.anything());
        const heading = await screen.findByRole("heading", { name: "poder.docx" });
        await waitFor(() => expect(heading).toHaveFocus());
        expect(screen.getByTestId("portal-piece-text")).toHaveTextContent("PODER GENERAL. El apoderado puede recibir notificaciones.");
        expect(screen.getByText("This is the text Donna reads. The original file is not shown here.")).toBeInTheDocument();
        expect(screen.getByText("Version 1 · marked on December 12, 2026")).toBeInTheDocument();
        expect(screen.queryByRole("link")).not.toBeInTheDocument();
        // The rest of the portal is out of the way while a piece is read.
        expect(screen.queryByRole("heading", { name: "Ask Donna" })).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Back to your portal" }));
        expect(await screen.findByRole("heading", { name: "Ask Donna" })).toBeInTheDocument();
    });

    it("opens the piece an answer cited, and a lawyer's answer shows its own meta line", async () => {
        const user = userEvent.setup();
        mocks.questions.mockResolvedValue({ questions: [question(1)], next_before: null });
        mocks.piece.mockResolvedValue({ ...ANSWER_PIECE, text: "Las visitas se coordinan con el administrador." });
        renderPortal();
        await user.click(await screen.findByRole("button", { name: "poder.docx · version 1" }));
        expect(mocks.piece).toHaveBeenCalledWith("d1", expect.anything());
        expect(await screen.findByText("The lawyer's answer · December 13, 2026")).toBeInTheDocument();
        expect(screen.getByTestId("portal-piece-text")).toHaveTextContent("Las visitas se coordinan con el administrador.");
    });

    it("a piece that does not count any more is «no longer available» (404), nothing else is said; another failure is reported with a retry", async () => {
        const user = userEvent.setup();
        mocks.piece.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 404 }));
        renderPortal();
        await user.click(await screen.findByRole("button", { name: "Read: poder.docx" }));
        expect(await screen.findByRole("status")).toHaveTextContent("This piece is no longer available.");
        expect(mocks.notifyError).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Back to your portal" }));
        mocks.piece.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await user.click(await screen.findByRole("button", { name: "Read: poder.docx" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Could not load this piece.");
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole("button", { name: "Retry" }));
        expect(await screen.findByTestId("portal-piece-text")).toBeInTheDocument();
    });

    it("hands a lost session met while reading a piece to the page", async () => {
        const user = userEvent.setup();
        mocks.piece.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        renderPortal();
        await user.click(await screen.findByRole("button", { name: "Read: poder.docx" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
    });
});

describe("the state of the retainer's requests (C7-5b)", () => {
    const req = (n: number, over: Partial<ClientPortalRequest> = {}): ClientPortalRequest => ({
        id: `r${n}`, type_name: null, type_seed_key: "client_query", received_on: "2026-12-10", status: "received", closed_on: null, ...over,
    });

    it("lists the type, the day received and the state in plain text, and nothing else; a renamed type shows its name, an unnamed one the default's", async () => {
        mocks.requests.mockResolvedValue({
            requests: [
                req(1),
                req(2, { type_name: "Contratos de la casa", type_seed_key: "contracts_clients", status: "in_progress" }),
                req(3, { status: "answered", closed_on: "2026-12-12" }),
                req(4, { status: "cancelled", closed_on: null, type_seed_key: null }),
            ],
            next_before: null,
        });
        renderPortal();
        expect(await screen.findByRole("heading", { name: "Your requests" })).toBeInTheDocument();
        const items = await screen.findAllByTestId("portal-request");
        expect(items.map((one) => one.textContent)).toEqual([
            "Client questionReceived on December 10, 2026Status: received",
            "Contratos de la casaReceived on December 10, 2026Status: in progress",
            "Client questionReceived on December 10, 2026Status: answered on December 12, 2026",
            "RequestReceived on December 10, 2026Status: cancelled",
        ]);
        expect(screen.getByText(/You only see the type, the date and the status here\./)).toBeInTheDocument();
        // Plain text: no pill, no button, no link inside the list; no «Load more» without a next page.
        for (const item of items) expect(within(item).queryByRole("button")).toBeNull();
        expect(screen.queryAllByRole("button", { name: "Load more" })).toHaveLength(0);
    });

    it("speaks Spanish, with the glossary's words", async () => {
        mocks.requests.mockResolvedValue({ requests: [req(1, { status: "in_progress" }), req(2, { status: "answered", closed_on: "2026-12-12" })], next_before: null });
        renderPortal("es-MX");
        expect(await screen.findByRole("heading", { name: "Tus solicitudes" })).toBeInTheDocument();
        const items = await screen.findAllByTestId("portal-request");
        expect(items.map((one) => one.textContent)).toEqual([
            "Consulta del clienteRecibida el 10 de diciembre de 2026Estado: en proceso",
            "Consulta del clienteRecibida el 10 de diciembre de 2026Estado: respondida el 12 de diciembre de 2026",
        ]);
    });

    it("says there are none yet, and shows the loading state first", async () => {
        let resolve!: (value: unknown) => void;
        mocks.requests.mockReturnValue(new Promise((done) => (resolve = done)));
        renderPortal();
        expect(await screen.findByText("Loading your requests")).toBeInTheDocument();
        resolve({ requests: [], next_before: null });
        expect(await screen.findByText("There are no requests yet.")).toBeInTheDocument();
    });

    it("loads the older page with the cursor, appends it once (no repeats), and keeps the list when that fails, offering a retry", async () => {
        const user = userEvent.setup();
        mocks.requests.mockResolvedValueOnce({ requests: [req(1), req(2)], next_before: "cursor-1" });
        renderPortal();
        expect(await screen.findAllByTestId("portal-request")).toHaveLength(2);
        mocks.requests.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await user.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
        expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Could not load more requests." });
        expect(screen.getAllByTestId("portal-request")).toHaveLength(2);
        mocks.requests.mockResolvedValueOnce({ requests: [req(2), req(3)], next_before: null });
        await user.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(screen.getAllByTestId("portal-request")).toHaveLength(3));
        expect(mocks.requests).toHaveBeenLastCalledWith("cursor-1");
        expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    });

    it("reports a failure to load once, with a retry that reads again", async () => {
        const user = userEvent.setup();
        mocks.requests.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        renderPortal();
        expect(await screen.findByText("Could not load your requests.")).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        mocks.requests.mockResolvedValueOnce({ requests: [req(1)], next_before: null });
        const retry = within(screen.getByText("Could not load your requests.").closest("[role=alert]") as HTMLElement).getByRole("button", { name: "Retry" });
        await user.click(retry);
        expect(await screen.findByTestId("portal-request")).toBeInTheDocument();
    });

    it("hands a lost session or moved terms, at the first page or the next, to the page, with no message of its own", async () => {
        const user = userEvent.setup();
        mocks.requests.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        const { unmount } = renderPortal();
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
        expect(mocks.notifyError).not.toHaveBeenCalled();
        unmount();
        mocks.end.mockClear();
        mocks.requests.mockResolvedValueOnce({ requests: [req(1)], next_before: "c" });
        renderPortal();
        await screen.findByTestId("portal-request");
        mocks.requests.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 403, code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } }));
        await user.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "terms", version: "2027-01-15" }));
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });
});

describe("the header", () => {
    it("greets, names the firm and signs out; while it signs out the button says so and waits", async () => {
        const user = userEvent.setup();
        const { rerender } = renderPortal();
        expect(screen.getByRole("heading", { level: 1, name: "Hello Ana Pérez." })).toBeInTheDocument();
        expect(screen.getByText("Firm: Despacho Aurora")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Sign out" }));
        expect(mocks.signOut).toHaveBeenCalledTimes(1);
        rerender(<ClientPortal self={SELF} busy onSignOut={mocks.signOut} onAccessEnd={mocks.end} />);
        expect(screen.getByRole("button", { name: "Signing out" })).toBeDisabled();
    });
});
