import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { askTrainingHint } from "@/app/lib/mikeApi";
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
    askTrainingHint: vi.fn(),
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

const ATTEMPT = "Procede la rescisión por incumplimiento de la cláusula quinta del contrato.";
const QUESTION = "¿Procede la rescisión?";
const POSITION = "Your position";
const REVEAL = "See the answer";

function Composer({
    onSubmit,
    kindSurface,
    counterpartOffer,
}: {
    onSubmit: (message: unknown) => void;
    kindSurface?: "tabular";
    counterpartOffer?: boolean;
}) {
    return (
        <ChatInput
            trainingTurns
            trainingKindSurface={kindSurface}
            counterpartOffer={counterpartOffer}
            projectId="p1"
            chatKey="chat-1"
            chatId="chat-1"
            chatModel="gpt-6-luna"
            onSubmit={(message) => onSubmit(message)}
            onCancel={vi.fn()}
            isLoading={false}
        />
    );
}

function renderComposer(onSubmit = vi.fn(), counterpartOffer?: boolean) {
    render(<Composer onSubmit={onSubmit} counterpartOffer={counterpartOffer} />);
    return onSubmit;
}

function send(text: string) {
    const box = screen.getByPlaceholderText("How can I help?");
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
}

// «Tu postura»: the card that opens when a question is sent. The send is held
// there until the position is given.
const positionField = () => screen.getByRole("textbox", { name: POSITION });
const writePosition = (text: string) => fireEvent.change(positionField(), { target: { value: text } });
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const reveal = () => fireEvent.click(screen.getByRole("button", { name: REVEAL }));
const card = () => screen.queryByRole("region", { name: /Before you see the answer|Your position, because|Answer the objection/ });
/** Types the question, sends it, and gives a complete position with its starter. */
function sendWithPosition(question = QUESTION, starter = "Pretty sure…") {
    send(question);
    choose(starter);
    writePosition(ATTEMPT);
    reveal();
}

const profile = () =>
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

type Modes = import("@mike/contracts").TrainingTurnMode[];

describe("ChatInput — «Tu postura»", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
    });

    const owed = { attemptRequired: true, confidenceRequired: true, urgencyPassExpiresAt: null, ...NO_MODES };

    it("is a normal composer until the question is sent: no field, no thermometer, no counter, no fixed line", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        renderComposer();
        expect(vi.mocked(useTrainingStage)).toHaveBeenCalledWith(
            expect.objectContaining({ projectId: "p1", enabled: true }),
        );
        expect(screen.queryByRole("textbox", { name: POSITION })).toBeNull();
        expect(screen.queryByLabelText(/Your position \(2/)).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        expect(screen.queryByRole("progressbar")).toBeNull();
        expect(document.body.textContent).not.toMatch(/\d+\/60|characters to go/);
        // The kind line says it once there is a message; the empty composer says nothing fixed.
        expect(screen.queryByText("When you send, LiTT will ask for your position before it answers.")).toBeNull();
        expect(card()).toBeNull();
    });

    it("holds the send when the question is sent: the card opens, the question stays and nothing is sent", async () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        send(QUESTION);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        expect(screen.getByPlaceholderText("How can I help?")).toHaveValue(QUESTION);
        await waitFor(() => expect(positionField()).toHaveFocus());
        // One decision: the starters, the field, one bar and one button. No counter.
        expect(within(screen.getByRole("radiogroup")).getAllByRole("radio")).toHaveLength(4);
        expect(screen.getByRole("progressbar")).toBeInTheDocument();
        expect(screen.queryByText(/characters to go/)).toBeNull();
    });

    it("holds the send until the position is complete, and says what is missing instead of failing in silence", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        send(QUESTION);
        reveal();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("To see the answer, write your full position");
        writePosition(`  ${ATTEMPT}  `);
        reveal();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("Pick how you say it");
        choose("Pretty sure…");
        expect(screen.queryByRole("alert")).toBeNull();
        reveal();
        expect(onSubmit).toHaveBeenCalledWith(
            // Choosing the starter wrote it at the start of the position.
            expect.objectContaining({ content: QUESTION, attempt: `Pretty sure ${ATTEMPT}`, confidence: 3 }),
        );
        expect(card()).toBeNull();
        expect(screen.getByPlaceholderText("How can I help?")).toHaveValue("");
    });

    it("the starters are the confidence: «Sin duda,» sends 4, and the starter is part of the position", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        send(QUESTION);
        choose("No doubt,");
        expect(positionField()).toHaveValue("No doubt, ");
        writePosition("No doubt, la rescisión procede porque la cláusula quinta lo prevé y la renta no se pagó.");
        reveal();
        expect(onSubmit.mock.calls[0][0]).toMatchObject({
            confidence: 4,
            attempt: "No doubt, la rescisión procede porque la cláusula quinta lo prevé y la renta no se pagó.",
        });
    });

    it("sends from the composer's own Enter once the position is complete, and holds it before", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        send(QUESTION);
        fireEvent.keyDown(screen.getByPlaceholderText("How can I help?"), { key: "Enter" });
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toBeInTheDocument();
        choose("I think…");
        writePosition(ATTEMPT);
        fireEvent.keyDown(screen.getByPlaceholderText("How can I help?"), { key: "Enter" });
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ attempt: ATTEMPT, confidence: 2 });
    });

    it("asks for the position alone from a server that does not ask for a mark", () => {
        vi.mocked(useTrainingStage).mockReturnValue({ ...owed, confidenceRequired: false });
        const onSubmit = renderComposer();
        send(QUESTION);
        expect(screen.queryByRole("radiogroup")).toBeNull();
        writePosition(ATTEMPT);
        reveal();
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("attempt", ATTEMPT);
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("confidence");
    });

    it("can go back to the question: the card closes and nothing is sent", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        send(QUESTION);
        fireEvent.click(screen.getByRole("button", { name: "Change my question" }));
        expect(card()).toBeNull();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByPlaceholderText("How can I help?")).toHaveValue(QUESTION);
    });

    it("says nothing and opens no card when Enter is pressed on an empty question", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        renderComposer();
        fireEvent.keyDown(screen.getByPlaceholderText("How can I help?"), { key: "Enter" });
        expect(card()).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("says in line that the question is missing when the position is written and the question was cleared", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        send(QUESTION);
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "" } });
        reveal();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("Write your question in “How can I help?”");
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: QUESTION } });
        expect(screen.queryByText(/Write your question in/)).toBeNull();
    });

    it("asks again at the next question: a fresh, empty card each time", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const onSubmit = renderComposer();
        sendWithPosition();
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(card()).toBeNull();
        send("¿Y si hay subarrendamiento?");
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(positionField()).toHaveValue("");
        expect(screen.getByRole("radio", { name: "Pretty sure…" })).not.toBeChecked();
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
        const question = screen.getByPlaceholderText("How can I help?");
        fireEvent.click(screen.getByRole("button", { name: "Answer the question about your basis here" }));
        // No card, no starters and no question are added or filled: the answer has its own box.
        expect(card()).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        expect(question).toHaveValue("");
        const box = screen.getByRole("textbox", { name: "Your answer to this question" });
        await waitFor(() => expect(box).toHaveFocus());

        fireEvent.change(box, { target: { value: "En el artículo 47 de la ley." } });
        fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
        await screen.findByText("Answer saved. Your mentor will see it in your review.");
        expect(putFoundationAnswer).toHaveBeenCalledWith("note-1", "En el artículo 47 de la ley.");
        expect(onSubmit).not.toHaveBeenCalled();
        expect(question).toHaveValue("");
    });

    it("speaks the user's language: the card, the starters and the bar in es-MX", () => {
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
        expect(screen.queryByText("Al enviar, LiTT te pedirá tu postura antes de responder.")).toBeNull();
        const box = screen.getByPlaceholderText("¿En qué te ayudo?");
        fireEvent.change(box, { target: { value: "¿Procede la rescisión?" } });
        fireEvent.keyDown(box, { key: "Enter" });
        expect(screen.getByRole("region", { name: "Antes de ver la respuesta: ¿tú qué dirías?" })).toBeInTheDocument();
        const group = screen.getByRole("radiogroup", { name: "Cómo lo dices (qué tan seguro estás)" });
        expect(within(group).getAllByRole("radio").map((r) => r.closest("label")?.textContent)).toEqual([
            "Ni idea, pero…",
            "Creo que…",
            "Casi seguro que…",
            "Sin duda,",
        ]);
        expect(screen.getByRole("textbox", { name: "Tu postura" })).toBeRequired();
        expect(screen.getByRole("progressbar", { name: "Qué tan completa está tu postura" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Ver la respuesta" })).toBeInTheDocument();
        expect(screen.queryByText(/Faltan 60 caracteres|0\/60/)).toBeNull();
    });

    it("shows a pasante with an urgency pass a line instead of the card, and sends without an attempt", () => {
        const end = new Date(Date.now() + 3_600_000);
        vi.mocked(useTrainingStage).mockReturnValue({
            attemptRequired: false,
            confidenceRequired: false,
            urgencyPassExpiresAt: end.toISOString(),
            ...NO_MODES,
        });
        const onSubmit = renderComposer();
        expect(screen.getByText(/^Urgency pass in force until /)).toBeInTheDocument();
        send(QUESTION);
        expect(card()).toBeNull();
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
        expect(screen.queryByText(/Urgency pass|ask for your position/)).toBeNull();
        send(QUESTION);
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
        expect(vi.mocked(useTrainingStage)).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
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
        for (const box of screen.getAllByPlaceholderText("How can I help?")) {
            fireEvent.change(box, { target: { value: QUESTION } });
            fireEvent.keyDown(box, { key: "Enter" });
        }
        const fields = screen.getAllByRole("textbox", { name: POSITION });
        expect(fields).toHaveLength(2);
        expect(new Set(fields.map((field) => field.id)).size).toBe(2);
        const names = screen.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).name);
        expect(new Set(names).size).toBe(2);
    });

    describe("the hint, inside the card", () => {
        const open = {
            ...owed,
            modes: ["hint", "counterpart"] as Modes,
            nextHintLevel: 1 as 1 | 2 | 3 | null,
            counterpartNextStep: 1 as 1 | 2 | 3 | null,
        };
        const withClose = {
            ...open,
            modes: ["hint", "counterpart", "counterpart_close"] as Modes,
            counterpartNextStep: 2 as 1 | 2 | 3 | null,
        };

        it("asks the stage for this chat and reads it again when a turn ends", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            renderComposer();
            expect(vi.mocked(useTrainingStage)).toHaveBeenCalledWith(
                expect.objectContaining({ chatId: "chat-1", turnActive: false }),
            );
        });

        it("offers no hint where the server opened none", () => {
            vi.mocked(useTrainingStage).mockReturnValue(owed);
            renderComposer();
            send(QUESTION);
            expect(screen.queryByRole("button", { name: "Ask for a hint" })).toBeNull();
            expect(screen.queryByRole("region", { name: "Help for this turn" })).toBeNull();
        });

        it("the composer no longer holds the hint or the ladder", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            renderComposer();
            expect(screen.queryByRole("button", { name: "Ask for a hint" })).toBeNull();
            expect(screen.queryByRole("list", { name: "Rungs of the hint ladder" })).toBeNull();
        });

        it("level 1 offers it in the card with a sentence; asked before the position is written it says what to do", () => {
            vi.mocked(useTrainingStage).mockReturnValue({ ...open, level: 1 as const });
            const onSubmit = renderComposer();
            send(QUESTION);
            expect(screen.getByText("If you don't know where to start, there's a hint.")).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByRole("alert")).toHaveTextContent("To ask for a hint, first write your position");
        });

        it("level 2 has it on request only: no offer sentence, the same button", () => {
            vi.mocked(useTrainingStage).mockReturnValue({ ...open, level: 2 as const, criterionAttemptOwed: true });
            renderComposer();
            send(QUESTION);
            expect(screen.queryByText("If you don't know where to start, there's a hint.")).toBeNull();
            expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeInTheDocument();
        });

        it("asks a hint from the card with no turn: the question and the position stay, and the hint shows in the card", async () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            vi.mocked(askTrainingHint).mockResolvedValue({ id: "h1", step: 1, text: "Piensa en la figura.", next_hint_level: 2 });
            const onSubmit = renderComposer();
            send(QUESTION);
            writePosition(ATTEMPT);
            fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
            expect(await screen.findByText("Piensa en la figura.")).toBeInTheDocument();
            expect(askTrainingHint).toHaveBeenCalledWith({ chat_id: "chat-1", attempt: ATTEMPT, question: QUESTION });
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByPlaceholderText("How can I help?")).toHaveValue(QUESTION);
            expect(positionField()).toHaveValue(ATTEMPT);
            expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
        });

        it("says the three hints are used when the server keeps the round open but no longer offers a hint", () => {
            vi.mocked(useTrainingStage).mockReturnValue({ ...open, modes: ["counterpart"] as Modes, nextHintLevel: null });
            renderComposer();
            send(QUESTION);
            expect(screen.getByText("You've used all 3 hints.")).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
        });

        it("names the next rung once one was given", () => {
            vi.mocked(useTrainingStage).mockReturnValue({ ...open, nextHintLevel: 2 });
            renderComposer();
            send(QUESTION);
            expect(screen.getByText("Want another one?")).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
        });

        it("keeps a mark already given through a hint, and sends it with the full answer", async () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            vi.mocked(askTrainingHint).mockResolvedValue({ id: "h1", step: 1, text: "Piensa en la figura.", next_hint_level: 2 });
            const onSubmit = renderComposer();
            send(QUESTION);
            writePosition(ATTEMPT);
            choose("No doubt,");
            fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
            await screen.findByText("Piensa en la figura.");
            expect(onSubmit).not.toHaveBeenCalled();
            reveal();
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ confidence: 4 });
            expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("training_mode");
        });

        it("says a question is needed when a hint is asked for with nothing written", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open);
            const onSubmit = renderComposer();
            send(QUESTION);
            writePosition(ATTEMPT);
            fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "" } });
            fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
            expect(onSubmit).not.toHaveBeenCalled();
            // Guidance, not a refusal: neutral words and colour, and not an alert.
            expect(screen.queryByRole("alert")).toBeNull();
            const guidance = screen.getByText("Write your question and press it again.");
            expect(guidance.className).not.toMatch(/destructive|red-/);
            fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "x" } });
            expect(screen.queryByText("Write your question and press it again.")).toBeNull();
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
                    counterpartOffer
                />,
            );
            expect(screen.getByRole("button", { name: "Optional: test your position against the counterparty's lawyer" })).toBeDisabled();
            fireEvent.click(screen.getByRole("button", { name: "Optional: test your position against the counterparty's lawyer" }));
            expect(onSubmit).not.toHaveBeenCalled();
        });

        it("speaks es-MX, and says the rung in words", () => {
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
            const box = screen.getByPlaceholderText("¿En qué te ayudo?");
            fireEvent.change(box, { target: { value: "¿Procede?" } });
            fireEvent.keyDown(box, { key: "Enter" });
            expect(screen.getByText("¿Te sirve otra?")).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Ver pista 2 de 3" })).toBeInTheDocument();
        });

        describe("the counterparty's lawyer: offered below a criterion answer, outside the card", () => {
            const BUTTON = { name: "Test it against the counterparty's lawyer" };
            const NONE = { name: /counterparty's lawyer/ };
            const OFFER = { name: "Optional: test your position against the counterparty's lawyer" };

            it("is not offered in the empty composer, with or without a stage that opens it", () => {
                vi.mocked(useTrainingStage).mockReturnValue(open);
                renderComposer();
                expect(screen.queryByRole("button", NONE)).toBeNull();
                send(QUESTION);
                expect(screen.queryByRole("button", NONE)).toBeNull();
            });

            it("is not offered below a review task or a consultation (nothing to defend yet)", () => {
                vi.mocked(useTrainingStage).mockReturnValue({ ...open, stage: "pasante" as const, verificationAllowed: true });
                renderComposer(vi.fn(), true);
                fireEvent.change(screen.getByPlaceholderText("How can I help?"), {
                    target: { value: "Check the spelling and the typos in the lease" },
                });
                expect(screen.getByRole("status")).toHaveTextContent("Review task");
                expect(screen.queryByRole("button", NONE)).toBeNull();
            });

            it("is offered below a criterion answer, with what it is and its turn, outside the composer sheet", () => {
                vi.mocked(useTrainingStage).mockReturnValue(open);
                renderComposer(vi.fn(), true);
                const round = screen.getByRole("button", OFFER);
                expect(round).toBeEnabled();
                // One quiet line: the explanation is folded behind «What is this?».
                expect(screen.queryByText(/The AI plays the other side/)).toBeNull();
                fireEvent.click(screen.getByRole("button", { name: "What is this?" }));
                expect(screen.getByText(/The AI plays the other side/)).toBeInTheDocument();
                send(QUESTION);
                expect(card()?.contains(round)).toBe(false);
            });

            it("is not offered where the server opens no round", () => {
                vi.mocked(useTrainingStage).mockReturnValue({ ...owed, modes: ["hint"] as Modes, nextHintLevel: 1 });
                renderComposer(vi.fn(), true);
                expect(screen.queryByRole("button", NONE)).toBeNull();
            });

            it("holds a round turn for the position, then sends it in its mode with the mark", () => {
                vi.mocked(useTrainingStage).mockReturnValue(open);
                const onSubmit = renderComposer(vi.fn(), true);
                fireEvent.change(screen.getByPlaceholderText("How can I help?"), {
                    target: { value: "Procede por el impago." },
                });
                fireEvent.click(screen.getByRole("button", OFFER));
                expect(onSubmit).not.toHaveBeenCalled();
                expect(card()).toBeInTheDocument();
                // A round turn asks for the answer to the objection, not for a position before an answer.
                expect(screen.getByRole("heading", { name: /Answer the objection/ })).toBeInTheDocument();
                choose("Pretty sure…");
                writePosition(ATTEMPT);
                fireEvent.click(screen.getByRole("button", { name: "Send my answer" }));
                expect(onSubmit).toHaveBeenCalledWith(
                    expect.objectContaining({
                        content: "Procede por el impago.",
                        attempt: ATTEMPT,
                        confidence: 3,
                        training_mode: "counterpart",
                    }),
                );
                // A turn of the round is a whole turn: the position and the mark start over.
                expect(card()).toBeNull();
                send("Siguiente");
                expect(positionField()).toHaveValue("");
                expect(screen.getByRole("radio", { name: "Pretty sure…" })).not.toBeChecked();
            });

            it("asked with nothing written it opens the composer with neutral guidance: never red, never an alert", () => {
                vi.mocked(useTrainingStage).mockReturnValue(open);
                const onSubmit = renderComposer(vi.fn(), true);
                fireEvent.click(screen.getByRole("button", OFFER));
                expect(onSubmit).not.toHaveBeenCalled();
                expect(screen.queryByRole("alert")).toBeNull();
                const guidance = screen.getByText("Write how you want to defend your position and press Send.");
                expect(guidance.className).not.toMatch(/destructive|red-/);
                expect(screen.getByPlaceholderText("How can I help?")).toHaveFocus();
                expect(screen.queryByText("Write your question first.")).toBeNull();
            });

            it("then a plain Send is the round turn, and the guidance can be taken back", () => {
                vi.mocked(useTrainingStage).mockReturnValue(open);
                const onSubmit = renderComposer(vi.fn(), true);
                fireEvent.click(screen.getByRole("button", OFFER));
                fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "Sostengo que procede." } });
                fireEvent.keyDown(screen.getByPlaceholderText("How can I help?"), { key: "Enter" });
                expect(card()).toBeInTheDocument();
                choose("Pretty sure…");
                writePosition(ATTEMPT);
                fireEvent.click(screen.getByRole("button", { name: "Send my answer" }));
                expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ content: "Sostengo que procede.", training_mode: "counterpart" }));
            });

            it("«Never mind» takes the offer back and sends nothing in the round", () => {
                vi.mocked(useTrainingStage).mockReturnValue(open);
                renderComposer(vi.fn(), true);
                fireEvent.click(screen.getByRole("button", OFFER));
                fireEvent.click(screen.getByRole("button", { name: "Never mind" }));
                expect(screen.queryByText("Write how you want to defend your position and press Send.")).toBeNull();
            });

            it("a round already open keeps its next turn and its close beside the composer, offer or not", () => {
                vi.mocked(useTrainingStage).mockReturnValue(withClose);
                renderComposer();
                // The button names the turn it answers (F3), and plain Send answers inside the round.
                expect(screen.getByRole("button", { name: "Reply to opposing counsel (turn 2 of 3)" })).toBeInTheDocument();
                expect(screen.queryByRole("button", BUTTON)).toBeNull();
                expect(screen.getByRole("button", { name: "Close the round" })).toBeInTheDocument();
            });

            it("plain Send, with a round open, answers inside the round", () => {
                vi.mocked(useTrainingStage).mockReturnValue(withClose);
                const onSubmit = renderComposer();
                fireEvent.change(screen.getByPlaceholderText("Answer opposing counsel's objection…"), { target: { value: "Respondo la objeción." } });
                fireEvent.keyDown(screen.getByPlaceholderText("Answer opposing counsel's objection…"), { key: "Enter" });
                expect(card()).toBeInTheDocument();
                choose("Pretty sure…");
                writePosition(ATTEMPT);
                fireEvent.click(screen.getByRole("button", { name: "Send my answer" }));
                expect(onSubmit.mock.calls[0][0]).toMatchObject({ content: "Respondo la objeción.", training_mode: "counterpart" });
            });

            it("closes the round with its own line when nothing is written, and asks for no position and no mark", () => {
                vi.mocked(useTrainingStage).mockReturnValue(withClose);
                const onSubmit = renderComposer();
                fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
                expect(card()).toBeNull();
                expect(onSubmit).toHaveBeenCalledTimes(1);
                expect(onSubmit.mock.calls[0][0]).toMatchObject({
                    content: "I'm closing the round with the counterparty's lawyer.",
                    training_mode: "counterpart_close",
                });
                expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("attempt");
                expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("confidence");
            });

            it("keeps what the person wrote when they close the round with their own words", () => {
                vi.mocked(useTrainingStage).mockReturnValue(withClose);
                const onSubmit = renderComposer();
                fireEvent.change(screen.getByPlaceholderText("Answer opposing counsel's objection…"), {
                    target: { value: "Cierro, defendí la primera." },
                });
                fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
                expect(onSubmit.mock.calls[0][0]).toMatchObject({ content: "Cierro, defendí la primera.", training_mode: "counterpart_close" });
            });
        });
    });
});

describe("ChatInput — tarea de revisión", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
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

    it("proposes a review task from the text: says why, opens no card and sends message_kind", () => {
        const onSubmit = renderComposer();
        expect(screen.queryByRole("status")).toBeNull();
        type(REVIEW_TEXT);
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Review task: no position needed");
        expect(line).toHaveTextContent("LiTT suggests it because of “check”, “spelling”, “typos”.");
        expect(screen.queryByText(/ask for your position before/)).toBeNull();
        send(REVIEW_TEXT);
        expect(card()).toBeNull();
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
        fireEvent.click(screen.getByRole("button", { name: "Attach test files" }));
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
        expect(screen.getByRole("status")).toHaveTextContent("LiTT suggests it because of 2 documents and “verify”.");
        send("Please verify");
        expect(card()).toBeNull();
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "verification");
        expect(onSubmit.mock.calls[0][0].files).toHaveLength(2);
    });

    it("switches to a judgment question with one button and the card opens when it is sent", () => {
        const onSubmit = renderComposer();
        type(REVIEW_TEXT);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        send(REVIEW_TEXT);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("attempt", ATTEMPT);
        expect(sent).not.toHaveProperty("message_kind");
    });

    it("switches a judgment question to a review task the rule did not propose", () => {
        const onSubmit = renderComposer();
        type("Please look at this contract");
        fireEvent.click(screen.getByRole("button", { name: "It's a review task" }));
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
        send("Please look at this contract");
        expect(card()).toBeNull();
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

    it("shows no line and keeps the card where the mentor removed the option", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ verificationAllowed: false }));
        const onSubmit = renderComposer();
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
        send(REVIEW_TEXT);
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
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

    describe("work marked as review by a mentor, owner or admin", () => {
        const JUDGMENT_Q = "Is the payment term risky?";

        it("says so in one plain line, before anything is typed", () => {
            vi.mocked(useTrainingStage).mockReturnValue(pasante({ reviewMarked: true }));
            renderComposer();
            expect(screen.getByTestId("training-review-marked")).toHaveTextContent(
                "In this matter, your mentor marked the work as review.",
            );
        });

        it("says nothing where nothing is marked", () => {
            vi.mocked(useTrainingStage).mockReturnValue(pasante());
            renderComposer();
            expect(screen.queryByTestId("training-review-marked")).toBeNull();
        });

        it("makes even a judgment question a review task by default: no card, and the kind is named to the server", () => {
            vi.mocked(useTrainingStage).mockReturnValue(pasante({ reviewMarked: true }));
            const onSubmit = renderComposer();
            type(JUDGMENT_Q);
            expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
            // The line above already said why; the kind line does not repeat a reason.
            expect(screen.getByRole("status")).not.toHaveTextContent("LiTT suggests it because");
            send(JUDGMENT_Q);
            expect(card()).toBeNull();
            const sent = onSubmit.mock.calls[0][0];
            expect(sent).toHaveProperty("message_kind", "verification");
            expect(sent).not.toHaveProperty("attempt");
        });

        it("lets the pasante switch to a judgment question with one click, and then the card opens and the server is told", () => {
            vi.mocked(useTrainingStage).mockReturnValue(pasante({ reviewMarked: true }));
            const onSubmit = renderComposer();
            type(JUDGMENT_Q);
            fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
            expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
            send(JUDGMENT_Q);
            expect(card()).toBeInTheDocument();
            choose("Pretty sure…");
            writePosition(ATTEMPT);
            reveal();
            // Without this the server's default (review) would apply to a message the pupil chose to think through.
            expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "criterion");
        });

        it("in es-MX says it as the owner wrote it", () => {
            vi.mocked(useTrainingStage).mockReturnValue(pasante({ reviewMarked: true }));
            render(
                <IntlClientProvider locale="es-MX" messages={esMX as never}>
                    <Composer onSubmit={vi.fn()} />
                </IntlClientProvider>,
            );
            expect(screen.getByTestId("training-review-marked")).toHaveTextContent(
                "En este asunto, tu mentor marcó el trabajo como revisión.",
            );
        });
    });

    it("asks level 1 for the position on every criterion question", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ level: 1, criterionAttemptOwed: true }));
        const onSubmit = renderComposer();
        sendWithPosition();
        expect(onSubmit).toHaveBeenCalledTimes(1);
        send("Otra pregunta");
        expect(card()).toBeInTheDocument();
        expect(screen.queryByText(/Level 2/)).toBeNull();
    });
});

// The tabular review's chat: a consultation by default, a judgment question
// only when the words ask for judgment (docs/training.md, "Tabular review").
describe("ChatInput — consulta de la revisión tabular", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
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
    const LOOKUP = "Which contracts have an arbitration clause?";
    const JUDGMENT = "Is the payment term risky?";
    const type = (text: string) =>
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: text } });
    const tabular = (onSubmit = vi.fn()) => {
        render(<Composer onSubmit={onSubmit} kindSurface="tabular" />);
        return onSubmit;
    };

    it("a question about the table is a consultation: names it, opens no card and sends message_kind consultation", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        const onSubmit = tabular();
        type(LOOKUP);
        expect(screen.getByRole("status")).toHaveTextContent("Consultation: no position needed");
        send(LOOKUP);
        expect(card()).toBeNull();
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("message_kind", "consultation");
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("a question that asks for judgment owes the position: the card opens, and no kind is sent", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        const onSubmit = tabular();
        type(JUDGMENT);
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        expect(screen.getByRole("status")).toHaveTextContent("“risky”");
        send(JUDGMENT);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("attempt", ATTEMPT);
        expect(sent).not.toHaveProperty("message_kind");
    });

    it("one click turns a consultation into a judgment question and back", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        tabular();
        type(LOOKUP);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question");
        fireEvent.click(screen.getByRole("button", { name: "It's a consultation" }));
        expect(screen.getByRole("status")).toHaveTextContent("Consultation: no position needed");
    });

    it("where the mentor removed the option, a judgment question cannot be turned into a consultation, but a consultation is still one", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ verificationAllowed: false }));
        const onSubmit = tabular();
        type(JUDGMENT);
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question");
        expect(screen.queryByRole("button", { name: "It's a consultation" })).toBeNull();
        type(LOOKUP);
        expect(screen.getByRole("status")).toHaveTextContent("Consultation: no position needed");
        send(LOOKUP);
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "consultation");
    });

    it("shows nothing for a junior, or from a server that does not know the kinds", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ verificationAllowed: undefined }));
        const { unmount } = render(<Composer onSubmit={vi.fn()} kindSurface="tabular" />);
        type(LOOKUP);
        expect(screen.queryByRole("status")).toBeNull();
        unmount();
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ attemptRequired: false, confidenceRequired: false, stage: "junior" }));
        render(<Composer onSubmit={vi.fn()} kindSurface="tabular" />);
        type(LOOKUP);
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("the other surfaces keep their review task and judgment question", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        render(<Composer onSubmit={vi.fn()} />);
        type(LOOKUP);
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        expect(screen.queryByText(/Consultation/)).toBeNull();
    });

    it("names the kinds in es-MX", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <Composer onSubmit={vi.fn()} kindSurface="tabular" />
            </IntlClientProvider>,
        );
        const box = screen.getByPlaceholderText("¿En qué te ayudo?");
        fireEvent.change(box, { target: { value: "¿Qué plazo dice cada contrato?" } });
        expect(screen.getByRole("status")).toHaveTextContent("Consulta: sin postura");
        expect(screen.getByRole("button", { name: "Es pregunta de criterio" })).toBeInTheDocument();
        fireEvent.change(box, { target: { value: "¿Es riesgoso el plazo de pago?" } });
        expect(screen.getByRole("status")).toHaveTextContent("Pregunta de criterio: LiTT te pedirá tu postura");
        expect(screen.getByRole("status")).toHaveTextContent("«riesgoso»");
        expect(screen.getByRole("button", { name: "Es una consulta" })).toBeInTheDocument();
    });
});

describe("ChatInput — nivel 2", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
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

    it("opens no card and says why when level 2 already holds a position in this chat", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(screen.queryByText(/ask for your position before/)).toBeNull();
        send("¿Y si el arrendatario subarrendó?");
        expect(card()).toBeNull();
        expect(onSubmit).toHaveBeenCalledTimes(1);
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    // Audit G1: the second judgment question of a level-2 chat used to show two
    // lines at once, «LiTT te pedirá tu postura» and «LiTT responde directo».
    it("shows ONE coherent line for a later judgment question: LiTT answers right away, never that it will ask", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        renderComposer();
        type("¿Y si el arrendatario subarrendó?");
        const lines = screen.getAllByRole("status");
        expect(lines).toHaveLength(1);
        expect(lines[0]).toHaveTextContent("Judgment question: at level 2 LiTT answers right away");
        expect(screen.queryByText(/LiTT will ask for your position/)).toBeNull();
        expect(screen.queryByText(LINE)).toBeNull();
        // It still has its two ways out: state a position, or call it a review task.
        expect(screen.getByRole("button", { name: "State my position anyway" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "It's a review task" })).toBeInTheDocument();
    });

    it("«Fijar mi postura de todos modos» opens the card, and the voluntary position goes with the turn", async () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        expect(screen.getByRole("region", { name: "Your position, because you chose to state it" })).toBeInTheDocument();
        await waitFor(() => expect(positionField()).toHaveFocus());
        expect(screen.queryByText(LINE)).toBeNull();
        type("¿Y si el arrendatario subarrendó?");
        reveal();
        expect(onSubmit).not.toHaveBeenCalled();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ attempt: ATTEMPT, confidence: 3 });
    });

    it("is voluntary once: the next question after a voluntary position is direct again", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2());
        const onSubmit = renderComposer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        type("Primera");
        reveal();
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(card()).toBeNull();
    });

    it("asks level 2 for the position on the chat's first criterion question", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2({ criterionAttemptOwed: true }));
        const onSubmit = renderComposer();
        expect(screen.queryByText(LINE)).toBeNull();
        send(QUESTION);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
    });

    it("offers the counterparty's round below the answer that followed the chat's first position, with no position owed now", () => {
        vi.mocked(useTrainingStage).mockReturnValue(
            level2({ modes: ["counterpart"] as Modes, counterpartNextStep: 1 as 1 | 2 | 3 | null }),
        );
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
                isLoading={false}
                counterpartOffer
            />,
        );
        const offer = screen.getByRole("button", {
            name: "Optional: test your position against the counterparty's lawyer",
        });
        // The round is a mode turn: it needs a question but no new position.
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: "Procede por el impago." } });
        fireEvent.click(offer);
        expect(card()).toBeNull();
        expect(onSubmit.mock.calls[0][0]).toMatchObject({ training_mode: "counterpart" });
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("attempt");
    });

    describe("a round already open at level 2 (no position owed now)", () => {
        const open2 = () =>
            level2({
                modes: ["counterpart", "counterpart_close"] as Modes,
                counterpartNextStep: 2 as 1 | 2 | 3 | null,
            });

        it("keeps «Turno 2 de 3» and «Cerrar la ronda» beside the composer; turn 2 goes in its mode with no position", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open2());
            const onSubmit = renderComposer();
            expect(screen.getByRole("button", { name: "Close the round" })).toBeInTheDocument();
            const next = screen.getByRole("button", { name: "Reply to opposing counsel (turn 2 of 3)" });
            expect(screen.getByText("Turn 2 of 3 in this round.")).toBeInTheDocument();
            fireEvent.change(screen.getByPlaceholderText("Answer opposing counsel's objection…"), { target: { value: "Respondo la primera objeción." } });
            fireEvent.click(next);
            expect(card()).toBeNull();
            expect(onSubmit).toHaveBeenCalledTimes(1);
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ training_mode: "counterpart" });
            expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("attempt");
        });

        it("closes the round with no position and no card", () => {
            vi.mocked(useTrainingStage).mockReturnValue(open2());
            const onSubmit = renderComposer();
            fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
            expect(card()).toBeNull();
            expect(onSubmit).toHaveBeenCalledTimes(1);
            expect(onSubmit.mock.calls[0][0]).toMatchObject({ training_mode: "counterpart_close" });
            expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("attempt");
        });
    });

    it("does not offer the round at level 2 below a review task (nothing to defend)", () => {
        vi.mocked(useTrainingStage).mockReturnValue(
            level2({ modes: ["counterpart"] as Modes, counterpartNextStep: 1 as 1 | 2 | 3 | null }),
        );
        render(
            <ChatInput
                trainingTurns
                projectId="p1"
                chatKey="chat-1"
                chatId="chat-1"
                chatModel="gpt-6-luna"
                onSubmit={vi.fn()}
                onCancel={vi.fn()}
                isLoading={false}
                counterpartOffer
            />,
        );
        type("Check the spelling and the typos in the lease");
        expect(screen.queryByRole("button", { name: /counterparty's lawyer/ })).toBeNull();
    });

    it("asks level 1 for it on every question and says nothing about level 2", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2({ level: 1, criterionAttemptOwed: true }));
        renderComposer();
        expect(screen.queryByText(LINE)).toBeNull();
        send(QUESTION);
        expect(card()).toBeInTheDocument();
    });

    it("reads a server older than the levels as owed: today's behaviour", () => {
        vi.mocked(useTrainingStage).mockReturnValue(level2({ level: undefined, criterionAttemptOwed: undefined }));
        renderComposer();
        expect(screen.queryByText(LINE)).toBeNull();
        send(QUESTION);
        expect(card()).toBeInTheDocument();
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
        fireEvent.click(screen.getByRole("button", { name: "Fijar mi postura de todos modos" }));
        expect(
            screen.getByRole("region", { name: "Tu postura, porque quisiste fijarla" }),
        ).toBeInTheDocument();
    });
});

// The assistant (general and matter chat): a criterion question by default; a
// pure look-up question is proposed as a consultation (docs/training.md,
// "Look-up questions in the assistant"), with one click to flip it.
describe("ChatInput — consulta de datos en el asistente", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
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
    const LOOKUP = "What is the monthly rent?";
    const type = (text: string) =>
        fireEvent.change(screen.getByPlaceholderText("How can I help?"), { target: { value: text } });

    it("a pure look-up question is a consultation: names it and why, opens no card and sends message_kind consultation", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        const onSubmit = renderComposer();
        type(LOOKUP);
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Consultation: no position needed");
        expect(line).toHaveTextContent("It looks a fact up; it does not ask for your judgment.");
        expect(line).not.toHaveTextContent("table");
        send(LOOKUP);
        expect(card()).toBeNull();
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("message_kind", "consultation");
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("keeps criterion as the default: a question with no look-up word, or with a judgment word, owes the position", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        renderComposer();
        type("Explain the statute of limitations");
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        type("When can I terminate the lease?");
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        type("Check the dates in these leases");
        expect(screen.getByRole("status")).toHaveTextContent("Review task");
    });

    it("one click turns the consultation into a judgment question, and the card opens when it is sent", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        const onSubmit = renderComposer();
        type(LOOKUP);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        send(LOOKUP);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("message_kind");
    });

    it("where the mentor removed the option, a look-up question is still a consultation, and a judgment question gets no line", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante({ verificationAllowed: false }));
        const onSubmit = renderComposer();
        type("Explain the statute of limitations");
        expect(screen.queryByRole("status")).toBeNull();
        type(LOOKUP);
        expect(screen.getByRole("status")).toHaveTextContent("Consultation: no position needed");
        send(LOOKUP);
        expect(onSubmit.mock.calls[0][0]).toHaveProperty("message_kind", "consultation");
    });

    it("a consultation owes nothing and offers no hint or round", () => {
        vi.mocked(useTrainingStage).mockReturnValue(
            pasante({ modes: ["hint", "counterpart"] as Modes, nextHintLevel: 1, counterpartNextStep: 1 }),
        );
        renderComposer(vi.fn(), true);
        type(LOOKUP);
        expect(screen.queryByRole("button", { name: /counterparty's lawyer/ })).toBeNull();
    });

    it("names it in es-MX", () => {
        vi.mocked(useTrainingStage).mockReturnValue(pasante());
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <Composer onSubmit={vi.fn()} />
            </IntlClientProvider>,
        );
        fireEvent.change(screen.getByPlaceholderText("¿En qué te ayudo?"), { target: { value: "¿Cuál es la renta mensual?" } });
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Consulta: sin postura");
        expect(line).toHaveTextContent("Busca un dato; no pide tu criterio.");
        expect(screen.getByRole("button", { name: "Es pregunta de criterio" })).toBeInTheDocument();
    });
});
