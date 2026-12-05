import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { useTrainingStage } from "@/app/hooks/useTrainingStage";
import { putFoundationAnswer } from "@/app/lib/mikeApi";
import { ChatInput } from "./ChatInput";
import { TrainingResultStrip } from "./TrainingResultStrip";

const NO_MODES = vi.hoisted(() => ({
    modes: [] as import("@mike/contracts").TrainingTurnMode[],
    nextHintLevel: null as 1 | 2 | 3 | null,
    counterpartNextStep: null as 1 | 2 | 3 | null,
}));

vi.mock("@/app/lib/mikeApi", () => ({
    listWorkflows: vi.fn(async () => []),
    getChatCredentialOptions: vi.fn(async () => ({ provider: "openai", options: [], default: null })),
    uploadProjectDocument: vi.fn(),
    uploadStandaloneDocument: vi.fn(),
    putFoundationAnswer: vi.fn(async () => ({})),
}));
vi.mock("@/app/hooks/useTrainingStage", () => ({
    useTrainingStage: vi.fn(() => ({
        attemptRequired: false,
        confidenceRequired: false,
        urgencyPassExpiresAt: null,
        ...NO_MODES,
    })),
}));
vi.mock("@/app/contexts/UserProfileContext", () => ({ useUserProfile: vi.fn() }));
vi.mock("@/app/hooks/useConfiguredModels", () => ({ useConfiguredModels: () => [] }));
vi.mock("@/app/lib/modelAvailability", () => ({
    getModelProvider: vi.fn(),
    isModelAvailable: vi.fn(() => true),
}));
vi.mock("./ModelToggle", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./ModelToggle")>()),
    ModelToggle: () => null,
}));
vi.mock("./AddDocButton", () => ({ AddDocButton: () => null }));
vi.mock("./UploadOverlay", () => ({ UploadOverlay: () => null }));
vi.mock("../shared/FileTypeIcon", () => ({ FileTypeIcon: () => null }));
vi.mock("../modals/AddDocumentsModal", () => ({
    AddDocumentsModal: ({ onSelect }: { onSelect: (docs: unknown[]) => void }) => (
        <button
            type="button"
            onClick={() =>
                onSelect([
                    { id: "d1", filename: "Estatutos.pdf" },
                    { id: "d2", filename: "Titulos.pdf" },
                ])
            }
        >
            Attach test files
        </button>
    ),
}));
vi.mock("./AssistantWorkflowModal", () => ({ AssistantWorkflowModal: () => null }));
vi.mock("../popups/ApiKeyMissingPopup", () => ({ ApiKeyMissingPopup: () => null }));

class ResizeObserverMock {
    observe() {}
    disconnect() {}
}

const ATTEMPT = "Creo que procede la rescisión por incumplimiento de la cláusula quinta.";

// As on every chat surface, the parent holds the messages: a chat has one
// from the moment the first is sent.
function Composer({ onSubmit }: { onSubmit: (message: unknown) => void }) {
    const [hasMessages, setHasMessages] = useState(false);
    return (
        <ChatInput
            trainingTurns
            hasMessages={hasMessages}
            projectId="p1"
            chatKey="chat-1"
            chatId="chat-1"
            chatModel="gpt-6-luna"
            onSubmit={(message) => {
                setHasMessages(true);
                onSubmit(message);
            }}
            onCancel={vi.fn()}
            isLoading={false}
        />
    );
}

function renderComposer(onSubmit = vi.fn()) {
    render(<Composer onSubmit={onSubmit} />);
    return onSubmit;
}

function send(text: string) {
    const box = screen.getByPlaceholderText("How can I help?");
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
}

describe("ChatInput — «Tu turno primero»", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        vi.mocked(useUserProfile).mockReturnValue({
            profile: {
                openRouterModels: [],
                vercelModels: [],
                openCodeGoModels: [],
                lastSelectedChatModel: "gpt-6-luna",
                apiKeys: {},
            },
            loading: false,
            apiKeysDegraded: false,
            persistChatModelSelection: vi.fn(async () => true),
            persistChatReasoningSelection: vi.fn(async () => true),
        } as unknown as ReturnType<typeof useUserProfile>);
    });

    const owed = { attemptRequired: true, confidenceRequired: true, urgencyPassExpiresAt: null, ...NO_MODES };

    it("asks a pasante for their approach and their mark, and holds the send until both are there", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        expect(vi.mocked(useTrainingStage)).toHaveBeenCalledWith(
            expect.objectContaining({ projectId: "p1", enabled: true }),
        );
        const field = screen.getByLabelText("Your approach (2–3 lines)");
        expect(field).toBeRequired();
        const group = screen.getByRole("radiogroup", { name: "How sure are you of your approach?" });
        expect(within(group).getAllByRole("radio")).toHaveLength(4);

        fireEvent.change(field, { target: { value: "Muy corto" } });
        send("¿Procede la rescisión?");
        expect(onSubmit).not.toHaveBeenCalled();
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(screen.getByText(/51 characters to go/)).toBeInTheDocument();

        // A long enough approach is still not a send without the mark.
        fireEvent.change(field, { target: { value: `  ${ATTEMPT}  ` } });
        send("¿Procede la rescisión?");
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("Mark how sure you are before sending.");
        expect(group).toHaveAttribute("aria-invalid", "true");

        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        expect(screen.queryByRole("alert")).toBeNull();
        send("¿Procede la rescisión?");
        expect(onSubmit).toHaveBeenCalledWith(
            expect.objectContaining({
                content: "¿Procede la rescisión?",
                attempt: ATTEMPT,
                confidence: 3,
            }),
        );
        // The block folds away while the answer is read; the next approach
        // starts empty and without a mark when it opens again.
        expect(screen.queryByRole("radio", { name: "Fairly sure" })).toBeNull();
        expect(screen.queryByLabelText("Your approach for the next question (2–3 lines)")).toBeNull();
        const line = screen.getByRole("button", { name: /approach will be asked for/ });
        expect(line).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(line);
        expect(screen.getByRole("radio", { name: "Fairly sure" })).not.toBeChecked();
        expect(screen.getByLabelText("Your approach for the next question (2–3 lines)")).toHaveValue("");
    });

    it("asks for the approach alone from a server that does not ask for a mark", () => {
        vi.mocked(useTrainingStage).mockReturnValue({ ...owed, confidenceRequired: false });
        const onSubmit = renderComposer();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        fireEvent.change(screen.getByLabelText("Your approach (2–3 lines)"), { target: { value: ATTEMPT } });
        send("¿Procede la rescisión?");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("attempt", ATTEMPT);
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("confidence");
    });

    // The pupil's words: «al picarle en responder, me sale como si fuera a
    // iniciar otra consulta (con lo del planteamiento y demás)» and «solo
    // quería contestar».
    it("answers the basis question in its note without touching the composer or sending a turn", async () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = vi.fn();
        render(
            <>
                <Composer onSubmit={onSubmit} />
                <TrainingResultStrip
                    note={{
                        id: "note-1",
                        chat_id: "chat-1",
                        attempt: ATTEMPT,
                        contrast: "Coincide.",
                        contrast_status: "ready",
                        foundation: "weak",
                        effective_verdict: "coincide",
                        foundation_question: "¿En qué precepto se apoya?",
                    }}
                />
            </>,
        );
        // The basis question is in the folded detail of the strip under the answer.
        fireEvent.click(screen.getByRole("button", { name: "See where" }));
        const approach = screen.getByLabelText("Your approach (2–3 lines)");
        const question = screen.getByPlaceholderText("How can I help?");
        fireEvent.change(approach, { target: { value: "Mi idea." } });

        fireEvent.click(screen.getByRole("button", { name: "Answer the question about your basis here" }));
        // No approach field, no mark and no question are added or filled: the answer has its own box.
        expect(screen.getAllByLabelText("Your approach (2–3 lines)")).toHaveLength(1);
        expect(approach).toHaveValue("Mi idea.");
        expect(question).toHaveValue("");
        expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
        const box = screen.getByRole("textbox", { name: "Your answer to this question" });
        await waitFor(() => expect(box).toHaveFocus());

        fireEvent.change(box, { target: { value: "En el artículo 47 de la ley." } });
        fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
        await screen.findByText("Answer saved. Your mentor will see it in your review.");
        // Only the answer was saved: no turn, nothing in the composer.
        expect(putFoundationAnswer).toHaveBeenCalledWith("note-1", "En el artículo 47 de la ley.");
        expect(onSubmit).not.toHaveBeenCalled();
        expect(approach).toHaveValue("Mi idea.");
        expect(question).toHaveValue("");
    });

    it("says in line, instead of nothing, that the question is missing when an approach is written", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        fireEvent.change(screen.getByLabelText("Your approach (2–3 lines)"), { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Sure" }));
        fireEvent.keyDown(screen.getByPlaceholderText("How can I help?"), { key: "Enter" });
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("Write your question in “How can I help?”");
        // It goes away when the person types.
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "¿Procede?" } });
        expect(screen.queryByText(/Write your question in/)).toBeNull();
    });

    it("says nothing about a missing question while no approach is written", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        renderComposer();
        fireEvent.keyDown(screen.getByPlaceholderText("How can I help?"), { key: "Enter" });
        expect(screen.queryByText(/Write your question in/)).toBeNull();
    });

    it("speaks the user's language: the field, the thermometer and the pass line in es-MX", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <ChatInput
                    trainingTurns
                    projectId="p1"
                    chatKey="chat-1"
                    chatModel="gpt-6-luna"
                    onSubmit={vi.fn()}
                    onCancel={vi.fn()}
                    isLoading={false}
                />
            </IntlClientProvider>,
        );
        expect(screen.getByLabelText("Tu planteamiento (2–3 líneas)")).toBeRequired();
        const group = screen.getByRole("radiogroup", { name: "¿Qué tan seguro estás de tu planteamiento?" });
        expect(within(group).getAllByRole("radio").map((r) => r.closest("label")?.textContent)).toEqual([
            "Casi adivino",
            "Dudo",
            "Bastante seguro",
            "Seguro",
        ]);
        expect(screen.getByText(/Faltan 60 caracteres/)).toBeInTheDocument();
    });

    it("in es-MX, a chat with messages folds the block into a line, and opens it with the next-question label", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <ChatInput
                    trainingTurns
                    hasMessages
                    projectId="p1"
                    chatKey="chat-1"
                    chatModel="gpt-6-luna"
                    onSubmit={vi.fn()}
                    onCancel={vi.fn()}
                    isLoading={false}
                />
            </IntlClientProvider>,
        );
        expect(screen.queryByRole("radiogroup")).toBeNull();
        const line = screen.getByRole("button", {
            name: "Antes de tu siguiente pregunta se te pedirá un planteamiento.",
        });
        expect(line).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(screen.getByPlaceholderText("¿En qué te ayudo?"));
        expect(screen.getByLabelText("Tu planteamiento para la siguiente pregunta (2–3 líneas)")).toBeRequired();
    });

    it("shows a pasante with an urgency pass a line instead of the field, and sends without an attempt", () => {
        const end = new Date(Date.now() + 3_600_000);
        vi.mocked(useTrainingStage).mockReturnValue({
            attemptRequired: false,
            confidenceRequired: false,
            urgencyPassExpiresAt: end.toISOString(),
            ...NO_MODES,
        });
        const onSubmit = renderComposer();
        expect(screen.queryByLabelText("Your approach (2–3 lines)")).toBeNull();
        expect(screen.getByText(/^Urgency pass in force until /)).toBeInTheDocument();
        send("¿Procede la rescisión?");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("attempt");
    });

    it("shows the composer of today when no attempt is required and there is no pass", () => {
        vi.mocked(useTrainingStage).mockReturnValue({
            attemptRequired: false,
            confidenceRequired: false,
            urgencyPassExpiresAt: null,
            ...NO_MODES,
        });
        const onSubmit = renderComposer();
        expect(screen.queryByLabelText("Your approach (2–3 lines)")).toBeNull();
        expect(screen.queryByText(/Urgency pass/)).toBeNull();
        send("¿Procede la rescisión?");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("attempt");
    });

    it("does not ask for training where the composer does not start chat turns", () => {
        render(
            <ChatInput
                chatKey="chat-1"
                chatModel="gpt-6-luna"
                onSubmit={vi.fn()}
                onCancel={vi.fn()}
                isLoading={false}
            />,
        );
        expect(vi.mocked(useTrainingStage)).toHaveBeenCalledWith(
            expect.objectContaining({ enabled: false }),
        );
    });

    it("keeps two mounted composers apart: own ids and own marks", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        render(
            <>
                {["chat-1", "chat-2"].map((chatKey) => (
                    <div key={chatKey} data-testid={chatKey}>
                        <ChatInput
                            trainingTurns
                            projectId="p1"
                            chatKey={chatKey}
                            chatId={chatKey}
                            chatModel="gpt-6-luna"
                            onSubmit={vi.fn()}
                            onCancel={vi.fn()}
                            isLoading={false}
                        />
                    </div>
                ))}
            </>,
        );
        const fields = screen.getAllByLabelText("Your approach (2–3 lines)");
        expect(fields).toHaveLength(2);
        expect(new Set(fields.map((field) => field.id)).size).toBe(2);
        // One radio group per composer: marking one must not unmark the other.
        const names = screen.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).name);
        expect(new Set(names).size).toBe(2);
    });

    describe("hints and the counterparty's lawyer", () => {
        const open = {
            ...owed,
            modes: ["hint", "counterpart"] as import("@mike/contracts").TrainingTurnMode[],
            nextHintLevel: 1 as 1 | 2 | 3 | null,
            counterpartNextStep: 1 as 1 | 2 | 3 | null,
        };
        const withClose = {
            ...open,
            modes: ["hint", "counterpart", "counterpart_close"] as import("@mike/contracts").TrainingTurnMode[],
            counterpartNextStep: 2 as 1 | 2 | 3 | null,
        };
        const writeApproach = () =>
            fireEvent.change(screen.getByLabelText("Your approach (2–3 lines)"), {
                target: { value: ATTEMPT },
            });

        it("asks the stage for this chat and reads it again when a turn ends", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            renderComposer();
            expect(vi.mocked(useTrainingStage)).toHaveBeenCalledWith(
                expect.objectContaining({ chatId: "chat-1", turnActive: false }),
            );
        });

        it("offers no help where the server opened no mode", () => {
            vi.mocked(useTrainingStage).mockReturnValue(owed);
            renderComposer();
            expect(screen.queryByRole("region", { name: "Help for this turn" })).toBeNull();
            expect(screen.queryByRole("button", { name: "Ask for a hint" })).toBeNull();
        });

        it("sends a hint unrated: the approach is required, the mark is not, and the approach stays for the next turn", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            const onSubmit = renderComposer();
            const hint = screen.getByRole("button", { name: "Ask for a hint" });
            const box = screen.getByPlaceholderText("How can I help?");
            fireEvent.change(box, { target: { value: "¿Procede la rescisión?" } });
            fireEvent.click(hint);
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByLabelText("Your approach (2–3 lines)")).toHaveAttribute("aria-invalid", "true");

            writeApproach();
            fireEvent.click(hint);
            expect(onSubmit).toHaveBeenCalledTimes(1);
            const sent = onSubmit.mock.calls[0][0];
            expect(sent).toMatchObject({
                content: "¿Procede la rescisión?",
                attempt: ATTEMPT,
                training_mode: "hint",
            });
            expect(sent).not.toHaveProperty("confidence");
            expect(box).toHaveValue("");
            expect(screen.getByLabelText("Your approach for the next question (2–3 lines)")).toHaveValue(ATTEMPT);
        });

        it("keeps a mark already given through a hint, and sends it with the full answer", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            const onSubmit = renderComposer();
            writeApproach();
            fireEvent.click(screen.getByRole("radio", { name: "Sure" }));
            send("¿Procede la rescisión?");
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ confidence: 4 });
            expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("training_mode");
        });

        it("holds a counterpart turn for the mark, like any turn, and sends it in its mode", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            const onSubmit = renderComposer();
            writeApproach();
            fireEvent.change(screen.getByPlaceholderText("How can I help?"), {
                target: { value: "Procede por el impago." },
            });
            const round = screen.getByRole("button", {
                name: "Test it against the counterparty's lawyer",
            });
            fireEvent.click(round);
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByRole("alert")).toHaveTextContent("Mark how sure you are before sending.");
            fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
            fireEvent.click(round);
            expect(onSubmit).toHaveBeenCalledWith(
                expect.objectContaining({
                    content: "Procede por el impago.",
                    attempt: ATTEMPT,
                    confidence: 3,
                    training_mode: "counterpart",
                }),
            );
            // A turn of the round is a whole turn: the approach and the mark start over.
            // Nothing is left in the block, so it folds; opened again it is empty.
            expect(screen.queryByRole("radiogroup")).toBeNull();
            fireEvent.click(screen.getByRole("button", { name: /approach will be asked for/ }));
            expect(screen.getByLabelText("Your approach for the next question (2–3 lines)")).toHaveValue("");
            expect(screen.getByRole("radio", { name: "Fairly sure" })).not.toBeChecked();
        });

        it("says a question is needed when a mode is asked for with nothing written", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            const onSubmit = renderComposer();
            writeApproach();
            fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByRole("alert")).toHaveTextContent("Write your question first.");
            fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "x" } });
            expect(screen.queryByRole("alert")).toBeNull();
        });

        it("closes the round with its own line when nothing is written, and still owes the approach and the mark", () => {
            vi.mocked(useTrainingStage).mockReturnValue(withClose);
            const onSubmit = renderComposer();
            const close = screen.getByRole("button", { name: "Close the round" });
            fireEvent.click(close);
            expect(onSubmit).not.toHaveBeenCalled();
            writeApproach();
            fireEvent.click(screen.getByRole("radio", { name: "Sure" }));
            fireEvent.click(close);
            expect(onSubmit).toHaveBeenCalledWith(
                expect.objectContaining({
                    content: "I'm closing the round with the counterparty's lawyer.",
                    attempt: ATTEMPT,
                    confidence: 4,
                    training_mode: "counterpart_close",
                }),
            );
        });

        it("keeps what the person wrote when they close the round with their own words", () => {
            vi.mocked(useTrainingStage).mockReturnValue(withClose);
            const onSubmit = renderComposer();
            writeApproach();
            fireEvent.click(screen.getByRole("radio", { name: "Sure" }));
            fireEvent.change(screen.getByPlaceholderText("How can I help?"), {
                target: { value: "Cierro, defendí la primera." },
            });
            fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ content: "Cierro, defendí la primera." });
        });

        it("does nothing while an answer is arriving", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            const onSubmit = vi.fn();
            render(
                <ChatInput
                    trainingTurns
                    projectId="p1"
                    chatKey="chat-1"
                    chatId="chat-1"
                    chatModel="gpt-6-luna"
                    onSubmit={onSubmit}
                    onCancel={vi.fn()}
                    isLoading
                />,
            );
            expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeDisabled();
            fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
            expect(onSubmit).not.toHaveBeenCalled();
        });

        it("speaks es-MX, and the rung is said in words", () => {
            vi.mocked(useTrainingStage).mockReturnValue({ ...open, nextHintLevel: 2 as 1 | 2 | 3 | null });
            render(
                <IntlClientProvider locale="es-MX" messages={esMX}>
                    <ChatInput
                        trainingTurns
                        projectId="p1"
                        chatKey="chat-1"
                        chatId="chat-1"
                        chatModel="gpt-6-luna"
                        onSubmit={vi.fn()}
                        onCancel={vi.fn()}
                        isLoading={false}
                    />
                </IntlClientProvider>,
            );
            expect(screen.getByRole("button", { name: "Pedir una pista" })).toBeInTheDocument();
            expect(screen.getByText("Sigue: pista 2 de 3, Dónde buscar.")).toBeInTheDocument();
            expect(screen.getByRole("list", { name: "Escalones de la pista" })).toBeInTheDocument();
        });
    });
});

describe("ChatInput — tarea de revisión", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        vi.mocked(useUserProfile).mockReturnValue({
            profile: {
                openRouterModels: [],
                vercelModels: [],
                openCodeGoModels: [],
                lastSelectedChatModel: "gpt-6-luna",
                apiKeys: {},
            },
            loading: false,
            apiKeysDegraded: false,
            persistChatModelSelection: vi.fn(async () => true),
            persistChatReasoningSelection: vi.fn(async () => true),
        } as unknown as ReturnType<typeof useUserProfile>);
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
    });

    const pasante = (over: Record<string, unknown> = {}) => ({
        attemptRequired: true,
        confidenceRequired: true,
        urgencyPassExpiresAt: null,
        stage: "pasante" as const,
        verificationAllowed: true,
        ...NO_MODES,
        ...over,
    });
    const REVIEW_TEXT = "Check the spelling and the typos in the lease";
    const type = (text: string) =>
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: text } });
    const ATTEMPT_LABEL = "Your approach (2–3 lines)";

    it("proposes a review task from the text: says why, opens no attempt block and sends message_kind", () => {
        const onSubmit = renderComposer();
        expect(screen.queryByRole("status")).toBeNull();
        type(REVIEW_TEXT);
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Review task: no position needed");
        expect(line).toHaveTextContent("LiTT suggests it because of “check”, “spelling”, “typos”.");
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        send(REVIEW_TEXT);
        expect(onSubmit).toHaveBeenCalledTimes(1);
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("message_kind", "verification");
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("recomputes when documents are attached: a verb and two documents propose a review task", () => {
        const onSubmit = renderComposer();
        type("Please verify");
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        expect(screen.getByLabelText(ATTEMPT_LABEL)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Attach test files" }));
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
        expect(screen.getByRole("status")).toHaveTextContent("LiTT suggests it because of 2 documents and “verify”.");
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
        send("Please verify");
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "verification");
        expect(onSubmit.mock.calls[0][0].files).toHaveLength(2);
    });

    it("switches to a judgment question with one button and the attempt block opens again", () => {
        const onSubmit = renderComposer();
        type(REVIEW_TEXT);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        const field = screen.getByLabelText(ATTEMPT_LABEL);
        send(REVIEW_TEXT);
        expect(onSubmit).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        send(REVIEW_TEXT);
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("attempt", ATTEMPT);
        expect(sent).not.toHaveProperty("message_kind");
    });

    it("switches a judgment question to a review task the rule did not propose", () => {
        const onSubmit = renderComposer();
        type("Please look at this contract");
        fireEvent.click(screen.getByRole("button", { name: "It's a review task" }));
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
        send("Please look at this contract");
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "verification");
    });

    it("starts the next message from the rule again, and forgets the switch when the composer is emptied", () => {
        renderComposer();
        type(REVIEW_TEXT);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        type("");
        type(REVIEW_TEXT);
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
    });

    it("shows no line and keeps today's block where the mentor removed the option", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ verificationAllowed: false }));
        const onSubmit = renderComposer();
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.getByLabelText(ATTEMPT_LABEL)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText(ATTEMPT_LABEL), { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        send(REVIEW_TEXT);
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("message_kind");
    });

    it("shows no line from a server older than the message kinds, or for anybody who is not a pasante", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ verificationAllowed: undefined }));
        const { unmount } = render(<Composer onSubmit={vi.fn()} />);
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
        unmount();
        vi.mocked(useTrainingStage).mockReturnValue(
            pasante({ attemptRequired: false, confidenceRequired: false, stage: "junior" }),
        );
        render(<Composer onSubmit={vi.fn()} />);
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("names the kind in the user's language in es-MX", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <Composer onSubmit={vi.fn()} />
            </IntlClientProvider>,
        );
        fireEvent.change(screen.getByPlaceholderText("¿En qué te ayudo?"), {
            target: { value: "Revisa las faltas de ortografía y el RFC" },
        });
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Tarea de revisión: sin postura");
        expect(line).toHaveTextContent("LiTT lo propone por «revisa», «ortografía», «faltas», «rfc».");
        expect(screen.getByRole("button", { name: "Es pregunta de criterio" })).toBeInTheDocument();
    });

    it("asks level 1 for the approach on every criterion question", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ level: 1, criterionAttemptOwed: true }));
        const onSubmit = renderComposer();
        fireEvent.change(screen.getByLabelText(ATTEMPT_LABEL), { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        send("¿Procede la rescisión?");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole("button", { name: /approach will be asked for/ }));
        expect(screen.getByLabelText("Your approach for the next question (2–3 lines)")).toBeInTheDocument();
        expect(screen.queryByText(/Level 2/)).toBeNull();
    });
});

describe("ChatInput — nivel 2", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        vi.mocked(useUserProfile).mockReturnValue({
            profile: {
                openRouterModels: [],
                vercelModels: [],
                openCodeGoModels: [],
                lastSelectedChatModel: "gpt-6-luna",
                apiKeys: {},
            },
            loading: false,
            apiKeysDegraded: false,
            persistChatModelSelection: vi.fn(async () => true),
            persistChatReasoningSelection: vi.fn(async () => true),
        } as unknown as ReturnType<typeof useUserProfile>);
    });

    const level2 = (over: Record<string, unknown> = {}) => ({
        attemptRequired: true,
        confidenceRequired: true,
        urgencyPassExpiresAt: null,
        stage: "pasante" as const,
        verificationAllowed: true,
        level: 2 as const,
        criterionAttemptOwed: false,
        ...NO_MODES,
        ...over,
    });
    const LINE = "Level 2: you already stated your position in this chat, so LiTT answers right away.";
    const type = (text: string) =>
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: text } });

    it("opens no block and says why when level 2 already holds a position in this chat", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(screen.queryByLabelText("Your approach (2–3 lines)")).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        send("¿Y si el arrendatario subarrendó?");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("«Fijar mi postura de todos modos» opens the block, and the voluntary position goes with the turn", async () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        const field = screen.getByLabelText("Your approach (2–3 lines)");
        await waitFor(() => expect(field).toHaveFocus());
        expect(screen.queryByText(LINE)).toBeNull();
        send("¿Y si el arrendatario subarrendó?");
        expect(onSubmit).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        send("¿Y si el arrendatario subarrendó?");
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ attempt: ATTEMPT, confidence: 3 });
    });

    it("is voluntary once: the next question after a voluntary position is direct again", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        fireEvent.change(screen.getByLabelText("Your approach (2–3 lines)"), { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        send("Primera");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(screen.queryByRole("radiogroup")).toBeNull();
    });

    it("asks level 2 for the position on the chat's first criterion question", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2({ criterionAttemptOwed: true }));
        renderComposer();
        expect(screen.queryByText(LINE)).toBeNull();
        expect(screen.getByLabelText("Your approach (2–3 lines)")).toBeInTheDocument();
    });

    it("asks level 1 for it on every question and says nothing about level 2", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2({ level: 1, criterionAttemptOwed: true }));
        renderComposer();
        expect(screen.queryByText(LINE)).toBeNull();
        expect(screen.getByLabelText("Your approach (2–3 lines)")).toBeInTheDocument();
    });

    it("reads a server older than the levels as owed: today's behaviour", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2({ level: undefined, criterionAttemptOwed: undefined }));
        renderComposer();
        expect(screen.queryByText(LINE)).toBeNull();
        expect(screen.getByLabelText("Your approach (2–3 lines)")).toBeInTheDocument();
    });

    it("lets a review task through at level 2 without the level line", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        type("Check the spelling and the typos in the lease");
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
        expect(screen.queryByText(LINE)).toBeNull();
        send("Check the spelling and the typos in the lease");
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "verification");
    });

    it("says it in es-MX", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <Composer onSubmit={vi.fn()} />
            </IntlClientProvider>,
        );
        expect(screen.getByRole("status")).toHaveTextContent(
            "Nivel 2: ya fijaste tu postura en este chat, así que LiTT responde directo.",
        );
        expect(screen.getByRole("button", { name: "Fijar mi postura de todos modos" })).toBeInTheDocument();
    });
});
