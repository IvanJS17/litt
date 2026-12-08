import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { useTrainingStage } from "@/app/hooks/useTrainingStage";
import { askTrainingHint } from "@/app/lib/mikeApi";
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
    modes: ["hint"] as import("@mike/contracts").TrainingTurnMode[],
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
    });

    describe("level 1, while LiTT works (the held card)", () => {
        beforeEach(() => {
            vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
            vi.mocked(useTrainingStage).mockReturnValue(stage());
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
            vi.mocked(useTrainingStage).mockReturnValue(stage({ level: 2 as const, modes: ["hint"] }));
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

        it("with a chat that does not exist yet there is nothing to count against: the hint stays a turn there", () => {
            const onSubmit = vi.fn();
            render(<Composer onSubmit={onSubmit} chatId={null} stanceLater={false} />);
            const box = screen.getByPlaceholderText("How can I help?");
            fireEvent.change(box, { target: { value: QUESTION } });
            fireEvent.keyDown(box, { key: "Enter" });
            writePosition(ATTEMPT);
            askHint();
            expect(askTrainingHint).not.toHaveBeenCalled();
            expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ training_mode: "hint" }));
        });
    });
});
