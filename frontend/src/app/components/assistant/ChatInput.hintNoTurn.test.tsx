import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { useTrainingStage } from "@/app/hooks/useTrainingStage";
import { askTrainingHint, getTrainingCardHints } from "@/app/lib/mikeApi";
import { useTrainingStanceHold } from "@/app/hooks/useTrainingStanceHold";
import { ChatInput } from "./ChatInput";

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
    putTrainingTurnAttempt: vi.fn(async () => ({ id: "n1", message_id: "m1", chat_id: "chat-1" })),
    askTrainingHint: vi.fn(),
    getTrainingCardHints: vi.fn(),
}));
vi.mock("@/app/hooks/useTrainingStage", () => ({
    useTrainingStage: vi.fn(() => ({
        attemptRequired: false,
        confidenceRequired: false,
        urgencyPassExpiresAt: null,
        ...NO_MODES,
    })),
}));
vi.mock("@/app/lib/assistantTurns", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/assistantTurns")>()),
    getAssistantTurn: vi.fn(() => ({ userMessage: { role: "user", content: "¿Procede la rescisión?" }, trainingHold: null })),
}));
vi.mock("@/app/hooks/useTrainingStanceHold", () => ({ useTrainingStanceHold: vi.fn(() => null) }));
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

const ATTEMPT = "Creo que procede la rescisión por incumplimiento de la cláusula quinta del contrato.";
const QUESTION = "¿Procede la rescisión?";
const HINT_1 = "Piensa en la figura de la rescisión y en qué te preguntarías.";

function Composer({ onSubmit, chatId = "chat-1", stanceLater = true }: { onSubmit: (message: unknown) => void; chatId?: string | null; stanceLater?: boolean }) {
    return (
        <ChatInput
            trainingTurns
            stanceLater={stanceLater}
            projectId="p1"
            chatKey="chat-1"
            chatId={chatId ?? undefined}
            chatModel="gpt-6-luna"
            onSubmit={(message) => onSubmit(message)}
            onCancel={vi.fn()}
            isLoading={false}
        />
    );
}

const profile = () =>
    vi.mocked(useUserProfile).mockReturnValue({
        profile: { openRouterModels: [], vercelModels: [], openCodeGoModels: [], lastSelectedChatModel: "gpt-6-luna", apiKeys: {} },
        loading: false,
        apiKeysDegraded: false,
        persistChatModelSelection: vi.fn(async () => true),
        persistChatReasoningSelection: vi.fn(async () => true),
    } as unknown as ReturnType<typeof useUserProfile>);

const stage = (over: Record<string, unknown> = {}) => ({
    attemptRequired: true,
    confidenceRequired: true,
    urgencyPassExpiresAt: null,
    stage: "pasante" as const,
    verificationAllowed: false,
    level: 1 as const,
    criterionAttemptOwed: true,
    // A hint is no turn mode: the ladder's next rung is what says it is open.
    modes: [] as import("@mike/contracts").TrainingTurnMode[],
    nextHintLevel: 1 as 1 | 2 | 3 | null,
    counterpartNextStep: null as 1 | 2 | 3 | null,
    ...over,
});

const positionField = () => screen.getByRole("textbox", { name: "Your position" });
const writePosition = (text: string) => fireEvent.change(positionField(), { target: { value: text } });
const askHint = () => fireEvent.click(screen.getByRole("button", { name: /Ask for a hint|Show hint \d of 3/ }));
const PREPARING = { state: "preparing", messageId: "m1" } as const;

// «Pistas sin turno»: a hint asked from the card is no chat turn: it shows in
// the card, the question stays and the server counts it in the 3-hint ladder.
describe("ChatInput — a hint without a turn", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
        vi.mocked(useTrainingStanceHold).mockReturnValue(null);
        vi.mocked(askTrainingHint).mockResolvedValue({ id: "h1", step: 1, text: HINT_1, next_hint_level: 2 });
        vi.mocked(getTrainingCardHints).mockResolvedValue({ hints: [], next_hint_level: 1 });
        window.sessionStorage.clear();
    });

    describe("level 1, while LiTT works (the held card)", () => {
        beforeEach(() => {
            vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
            vi.mocked(useTrainingStage).mockReturnValue(stage());
        });

        describe("after a reload (the card comes back from the turn)", () => {
            it("shows the hint already given and offers the next rung, with no new request", async () => {
                vi.mocked(getTrainingCardHints).mockResolvedValue({ hints: [{ step: 1, text: HINT_1 }], next_hint_level: 2 });
                render(<Composer onSubmit={vi.fn()} />);
                expect(await screen.findByText(HINT_1)).toBeInTheDocument();
                expect(getTrainingCardHints).toHaveBeenCalledWith("chat-1");
                expect(screen.getByText("Hint 1 of 3")).toBeInTheDocument();
                expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
                expect(askTrainingHint).not.toHaveBeenCalled();
            });

            it("reads no hints where no card is held", () => {
                vi.mocked(useTrainingStanceHold).mockReturnValue(null);
                render(<Composer onSubmit={vi.fn()} />);
                expect(getTrainingCardHints).not.toHaveBeenCalled();
            });

            it("puts back the position that was being written, and forgets it once it is given", async () => {
                const first = render(<Composer onSubmit={vi.fn()} />);
                writePosition(ATTEMPT);
                first.unmount();
                render(<Composer onSubmit={vi.fn()} />);
                await waitFor(() => expect(positionField()).toHaveValue(ATTEMPT));
                fireEvent.click(screen.getByRole("radio", { name: "Pretty sure…" }));
                fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
                await waitFor(() => expect(screen.getByText("Position saved. Showing the answer…")).toBeInTheDocument());
                // The draft is removed by an effect that runs after the render that shows the message: wait for the storage itself
                // (asserting at once passed or failed depending on when React flushed that effect: 1 failure in CI, rerun green).
                await waitFor(() => expect(window.sessionStorage.length).toBe(0));
            });

            it("keeps the draft of one turn apart from another", () => {
                const first = render(<Composer onSubmit={vi.fn()} />);
                writePosition(ATTEMPT);
                first.unmount();
                vi.mocked(useTrainingStanceHold).mockReturnValue({ state: "preparing", messageId: "m2" });
                render(<Composer onSubmit={vi.fn()} />);
                expect(positionField()).toHaveValue("");
            });
        });

        it("offers a hint inside the held card (G2)", () => {
            render(<Composer onSubmit={vi.fn()} />);
            expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeInTheDocument();
        });

        it("asks first for the position, and says so, without calling anything", () => {
            render(<Composer onSubmit={vi.fn()} />);
            askHint();
            expect(askTrainingHint).not.toHaveBeenCalled();
            expect(screen.getByRole("alert")).toHaveTextContent("To ask for a hint, first write your position");
        });

        it("shows the hint in the card, sends no turn, and moves to the next rung", async () => {
            const onSubmit = vi.fn();
            render(<Composer onSubmit={onSubmit} />);
            writePosition(ATTEMPT);
            askHint();
            expect(await screen.findByText(HINT_1)).toBeInTheDocument();
            expect(askTrainingHint).toHaveBeenCalledWith({ chat_id: "chat-1", attempt: ATTEMPT, question: QUESTION });
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByText("Hint 1 of 3")).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
            // The position stays where it was written.
            expect(positionField()).toHaveValue(ATTEMPT);
        });

        it("draws a hint written in Markdown as formatted text, with no raw asterisks or dashes (P2)", async () => {
            vi.mocked(askTrainingHint).mockResolvedValue({ id: "h1", step: 1, text: "Piensa en la **rescisión por incumplimiento**.\n\n- la cláusula quinta\n- la renta", next_hint_level: 2 });
            const { container } = render(<Composer onSubmit={vi.fn()} />);
            writePosition(ATTEMPT);
            askHint();
            const strong = await screen.findByText("rescisión por incumplimiento");
            expect(strong.tagName).toBe("STRONG");
            expect(container.querySelectorAll("[data-slot=training-bet-hint-text] li")).toHaveLength(2);
            expect(container.querySelector("[data-slot=training-bet-hint]")?.textContent).not.toMatch(/\*\*|^- /m);
        });

        it("says after the third that the three are used, from what the server answered", async () => {
            vi.mocked(askTrainingHint).mockResolvedValue({ id: "h3", step: 3, text: "Lee los artículos de la cláusula quinta.", next_hint_level: null });
            render(<Composer onSubmit={vi.fn()} />);
            writePosition(ATTEMPT);
            askHint();
            expect(await screen.findByText("Lee los artículos de la cláusula quinta.")).toBeInTheDocument();
            expect(screen.getByText("You've used all 3 hints.")).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
        });

        it("says the three are used, not «try again», when the server says the ladder is spent", async () => {
            vi.mocked(askTrainingHint).mockRejectedValue(Object.assign(new Error("limit"), { code: "training_hint_limit_reached" }));
            render(<Composer onSubmit={vi.fn()} />);
            writePosition(ATTEMPT);
            askHint();
            expect(await screen.findByText("You've used all 3 hints.")).toBeInTheDocument();
            expect(screen.queryByText("We couldn't prepare the hint. None was used; try again.")).toBeNull();
            expect(screen.queryByRole("alert")).toBeNull();
            expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
        });

        it("fails calmly: no alert, nothing spent, the same button is still there", async () => {
            vi.mocked(askTrainingHint).mockRejectedValue(new Error("boom"));
            render(<Composer onSubmit={vi.fn()} />);
            writePosition(ATTEMPT);
            askHint();
            expect(await screen.findByRole("status", { name: "" })).toBeDefined();
            await waitFor(() => expect(screen.getByText("We couldn't prepare the hint. None was used; try again.")).toBeInTheDocument());
            expect(screen.queryByRole("alert")).toBeNull();
            expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeEnabled();
        });
    });

    describe("level 2, on request before the next question (F2)", () => {
        beforeEach(() => {
            vi.mocked(useTrainingStage).mockReturnValue(stage({ level: 2 as const }));
        });

        it("keeps the question in the composer and the card open, and sends no turn", async () => {
            const onSubmit = vi.fn();
            render(<Composer onSubmit={onSubmit} stanceLater={false} />);
            const box = screen.getByPlaceholderText("How can I help?");
            fireEvent.change(box, { target: { value: QUESTION } });
            fireEvent.keyDown(box, { key: "Enter" });
            writePosition(ATTEMPT);
            askHint();
            expect(await screen.findByText(HINT_1)).toBeInTheDocument();
            expect(askTrainingHint).toHaveBeenCalledWith({ chat_id: "chat-1", attempt: ATTEMPT, question: QUESTION });
            expect(onSubmit).not.toHaveBeenCalled();
            expect(screen.getByPlaceholderText("How can I help?")).toHaveValue(QUESTION);
            expect(positionField()).toHaveValue(ATTEMPT);
        });

        // The first question of a chat that does not exist yet: the same path, never a turn.
        describe("the first question, with no chat yet", () => {
            const FIRST = { surface: "chat", project_id: "p1", model: "gpt-6-luna" };
            const startedHint = { id: "h1", step: 1 as const, text: HINT_1, next_hint_level: 2 as const, chat_id: "made-1", model: "gpt-6-luna" };

            function asked() {
                const onSubmit = vi.fn();
                render(<Composer onSubmit={onSubmit} chatId={null} stanceLater={false} />);
                const box = screen.getByPlaceholderText("How can I help?");
                fireEvent.change(box, { target: { value: QUESTION } });
                fireEvent.keyDown(box, { key: "Enter" });
                writePosition(ATTEMPT);
                return onSubmit;
            }

            it("asks the no-turn route with where to start the chat, keeps the question in the composer and creates no turn", async () => {
                vi.mocked(askTrainingHint).mockResolvedValue(startedHint);
                const onSubmit = asked();
                askHint();
                expect(await screen.findByText(HINT_1)).toBeInTheDocument();
                expect(askTrainingHint).toHaveBeenCalledWith({ ...FIRST, attempt: ATTEMPT, question: QUESTION });
                expect(onSubmit).not.toHaveBeenCalled();
                expect(screen.getByPlaceholderText("How can I help?")).toHaveValue(QUESTION);
                expect(positionField()).toHaveValue(ATTEMPT);
                expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
            });

            it("keeps one ladder: the second hint names the chat the first one started", async () => {
                vi.mocked(askTrainingHint).mockResolvedValueOnce(startedHint).mockResolvedValueOnce({ id: "h2", step: 2, text: "Mira el título de rentas.", next_hint_level: 3 });
                asked();
                askHint();
                await screen.findByText(HINT_1);
                askHint();
                await screen.findByText("Mira el título de rentas.");
                expect(askTrainingHint).toHaveBeenLastCalledWith({ chat_id: "made-1", attempt: ATTEMPT, question: QUESTION });
            });

            it("sends the question into that chat afterwards, on the model it was pinned to, as a plain turn (never training_mode hint)", async () => {
                vi.mocked(askTrainingHint).mockResolvedValue(startedHint);
                const onSubmit = asked();
                askHint();
                await screen.findByText(HINT_1);
                fireEvent.click(screen.getAllByRole("radio")[2]);
                fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
                await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
                const sent = onSubmit.mock.calls[0][0] as Record<string, unknown>;
                expect(sent).toMatchObject({ chat_id: "made-1", model: "gpt-6-luna", attempt: expect.stringContaining(ATTEMPT), content: QUESTION });
                expect(sent).not.toHaveProperty("training_mode");
                expect(sent).not.toHaveProperty("credential_ref");
            });

            it("asks for the question first, with a neutral line, when none is written: no chat is started", () => {
                render(<Composer onSubmit={vi.fn()} chatId={null} stanceLater={false} />);
                const box = screen.getByPlaceholderText("How can I help?");
                fireEvent.change(box, { target: { value: "x" } });
                fireEvent.keyDown(box, { key: "Enter" });
                fireEvent.change(box, { target: { value: "" } });
                writePosition(ATTEMPT);
                askHint();
                expect(askTrainingHint).not.toHaveBeenCalled();
            });
        });
    });
});
