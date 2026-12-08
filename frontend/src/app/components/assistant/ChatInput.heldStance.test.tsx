import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { useTrainingStage } from "@/app/hooks/useTrainingStage";
import { putTrainingTurnAttempt, putTrainingTurnKind } from "@/app/lib/mikeApi";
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
    putTrainingTurnKind: vi.fn(async () => ({ message_id: "m1", chat_id: "chat-1", kind: "verification" })),
    getTrainingCardHints: vi.fn(async () => ({ hints: [], next_hint_level: 1 })),
}));
vi.mock("@/app/hooks/useTrainingStage", () => ({
    useTrainingStage: vi.fn(() => ({
        attemptRequired: false,
        confidenceRequired: false,
        urgencyPassExpiresAt: null,
        ...NO_MODES,
    })),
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
const POSITION = "Your position";
const REVEAL = "See the answer";

function Composer({
    onSubmit,
    stanceLater = true,
    workflowRun = false,
}: {
    onSubmit: (message: unknown) => void;
    stanceLater?: boolean;
    workflowRun?: boolean;
}) {
    return (
        <ChatInput
            trainingTurns
            stanceLater={stanceLater}
            stanceWorkflowRun={workflowRun}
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

function renderComposer(onSubmit = vi.fn(), stanceLater = true) {
    const view = render(<Composer onSubmit={onSubmit} stanceLater={stanceLater} />);
    return { onSubmit, rerender: () => view.rerender(<Composer onSubmit={onSubmit} stanceLater={stanceLater} />) };
}

function send(text: string) {
    const box = screen.getByPlaceholderText("How can I help?");
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
}

const positionField = () => screen.getByRole("textbox", { name: POSITION });
const writePosition = (text: string) => fireEvent.change(positionField(), { target: { value: text } });
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const reveal = () => fireEvent.click(screen.getByRole("button", { name: REVEAL }));
const card = () => screen.queryByRole("region", { name: /Before you see the answer|Your position, because/ });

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

const PREPARING = { state: "preparing", messageId: "m1" } as const;
const READY = { state: "ready", messageId: "m1" } as const;

// «Mientras LiTT trabaja»: the question goes at once and the position is given
// in the card while LiTT works. The card says LiTT is working only when the
// server has said so (the turn's hold).
describe("ChatInput — «Mientras LiTT trabaja»", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        profile();
        vi.mocked(useTrainingStanceHold).mockReturnValue(null);
    });

    const owed = { attemptRequired: true, confidenceRequired: true, urgencyPassExpiresAt: null, ...NO_MODES };

    it("the empty composer says nothing fixed about the position: the kind line speaks once there is a message", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        renderComposer();
        expect(screen.queryByText(/starts preparing the answer and, meanwhile, asks for your position/)).toBeNull();
        expect(screen.queryByText("When you send, LiTT will ask for your position before it answers.")).toBeNull();
        expect(screen.queryByRole("status")).toBeNull();
    });

    // The chat page sent a workflow's message for the person: the card is about
    // its work (a draft), and the question it asks fits.
    it("a workflow's held message gets a card about its work, not about an answer", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        render(<Composer onSubmit={vi.fn()} workflowRun />);
        expect(screen.getByRole("heading", { name: "Before you see what LiTT prepares: what should it say?" })).toBeInTheDocument();
        expect(screen.getByText(/LiTT is already preparing the workflow's work/)).toBeInTheDocument();
        expect(screen.queryByText(/already working on your question/)).toBeNull();
        expect(screen.queryByText("Before you see the answer: what would you say?")).toBeNull();
    });

    it("an ordinary held question keeps the card about its answer", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        render(<Composer onSubmit={vi.fn()} />);
        expect(screen.getByRole("heading", { name: "Before you see the answer: what would you say?" })).toBeInTheDocument();
    });

    // Row 1 of the audit: in a short composer (the matter chat, a phone) the
    // card used to open cut off under its title.
    it("opens at its title: bounded in height, scrolling inside itself, brought into view", () => {
        const scrollIntoView = vi.fn();
        Element.prototype.scrollIntoView = scrollIntoView;
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        render(<Composer onSubmit={vi.fn()} />);
        const held = screen.getByRole("region", { name: "Before you see the answer: what would you say?" });
        expect(held).toHaveClass("overflow-y-auto");
        expect(held.className).toMatch(/max-h-\[/);
        expect(scrollIntoView).toHaveBeenCalled();
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });

    it("the card that holds the send opens at its title too", () => {
        const scrollIntoView = vi.fn();
        Element.prototype.scrollIntoView = scrollIntoView;
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        render(<Composer onSubmit={vi.fn()} stanceLater={false} />);
        send(QUESTION);
        expect(card()).toHaveClass("overflow-y-auto");
        expect(scrollIntoView).toHaveBeenCalled();
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });

    it("sends the question at once, with no position, and opens no card by itself", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const { onSubmit } = renderComposer();
        send(QUESTION);
        expect(onSubmit).toHaveBeenCalledTimes(1);
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toMatchObject({ role: "user", content: QUESTION, attempt_later: true });
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
        expect(screen.getByPlaceholderText("How can I help?")).toHaveValue("");
        // Nothing says LiTT is working until the server says so.
        expect(card()).toBeNull();
        expect(screen.queryByText(/already working/)).toBeNull();
    });

    it("shows the card, and says LiTT is working, once the server holds the answer", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        renderComposer();
        expect(card()).toBeInTheDocument();
        expect(screen.getByText(/LiTT is already working on your question/)).toBeInTheDocument();
        expect(screen.queryByText(/When you send it, LiTT answers/)).toBeNull();
        expect(screen.queryByRole("button", { name: "Change my question" })).toBeNull();
    });

    it("says the answer is ready when the server says it is made", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(READY);
        renderComposer();
        expect(screen.getByText(/The answer is ready/)).toBeInTheDocument();
    });

    it("asks the hold of this chat", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        renderComposer();
        expect(vi.mocked(useTrainingStanceHold)).toHaveBeenCalledWith("chat-1");
    });

    it("gives the position through the route of the turn, and locks the card as saved", async () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        renderComposer();
        choose("Pretty sure…");
        writePosition(`  ${ATTEMPT}  `);
        reveal();
        await waitFor(() => expect(putTrainingTurnAttempt).toHaveBeenCalledTimes(1));
        expect(putTrainingTurnAttempt).toHaveBeenCalledWith("m1", {
            attempt: expect.stringContaining("procede la rescisión"),
            confidence: 3,
        });
        expect(vi.mocked(putTrainingTurnAttempt).mock.calls[0][1].attempt).toBe(vi.mocked(putTrainingTurnAttempt).mock.calls[0][1].attempt.trim());
        await waitFor(() => expect(screen.getByText("Position saved. Showing the answer…")).toBeInTheDocument());
        expect(screen.getByRole("button", { name: REVEAL })).toBeDisabled();
    });

    it("says what is missing instead of failing in silence, and stores nothing", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(READY);
        renderComposer();
        reveal();
        expect(screen.getByRole("alert")).toHaveTextContent(/write your full position/);
        writePosition(ATTEMPT);
        reveal();
        expect(screen.getByRole("alert")).toHaveTextContent(/Pick how you say it/);
        expect(putTrainingTurnAttempt).not.toHaveBeenCalled();
    });

    it("says so when the position could not be saved, and lets the person try again", async () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        vi.mocked(putTrainingTurnAttempt).mockRejectedValueOnce(new Error("boom"));
        renderComposer();
        choose("I think…");
        writePosition(ATTEMPT);
        reveal();
        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/could not be saved/));
        expect(screen.getByRole("button", { name: REVEAL })).toBeEnabled();
        reveal();
        await waitFor(() => expect(putTrainingTurnAttempt).toHaveBeenCalledTimes(2));
    });

    it("keeps today's way where the host cannot hold an answer: the send waits for the position", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        const { onSubmit } = renderComposer(vi.fn(), false);
        // No fixed line in the empty composer: the kind line speaks once there is a message.
        expect(screen.queryByText("When you send, LiTT will ask for your position before it answers.")).toBeNull();
        send(QUESTION);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        expect(screen.getByText(/When you send it, LiTT answers/)).toBeInTheDocument();
    });

    it("holds the send as today for a position the person chose to state at level 2", () => {
        vi.mocked(useTrainingStage).mockReturnValue({
            ...owed,
            stage: "pasante" as const,
            verificationAllowed: true,
            level: 2 as const,
            criterionAttemptOwed: false,
        });
        const { onSubmit } = renderComposer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        send(QUESTION);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
    });

    it("asks nothing of a verification task: it goes at once with no hold", () => {
        vi.mocked(useTrainingStage).mockReturnValue({ ...owed, stage: "pasante" as const, verificationAllowed: true });
        const { onSubmit } = renderComposer();
        send("Check the spelling and the typos in the lease");
        expect(card()).toBeNull();
        const sent = onSubmit.mock.calls[0][0];
        expect(sent).toHaveProperty("message_kind", "verification");
        expect(sent).not.toHaveProperty("attempt_later");
        expect(sent).not.toHaveProperty("attempt");
    });

    // The way out of a turn read as a judgment question (audit G4): a review task
    // written with a pronoun used to be held for a position with no exit.
    describe("«It was a review task»", () => {
        const allowed = { ...owed, stage: "pasante" as const, verificationAllowed: true };

        it("is offered in the held card, says why, and marks the turn without a position", async () => {
            vi.mocked(useTrainingStage).mockReturnValue(allowed);
            vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
            renderComposer();
            const button = screen.getByRole("button", { name: "It was a review task" });
            expect(button).toHaveAccessibleDescription(expect.stringContaining("you don't need to set a position"));
            fireEvent.click(button);
            await waitFor(() => expect(putTrainingTurnKind).toHaveBeenCalledWith("m1"));
            await waitFor(() => expect(screen.getByText("Done: it is a review task. Showing the answer…")).toBeInTheDocument());
            expect(card()).toBeNull();
            expect(putTrainingTurnAttempt).not.toHaveBeenCalled();
        });

        it("is not offered where the mentor removed the option (D3)", () => {
            vi.mocked(useTrainingStage).mockReturnValue({ ...allowed, verificationAllowed: false });
            vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
            renderComposer();
            expect(card()).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "It was a review task" })).toBeNull();
        });

        it("says in neutral words that it did not go through, and the position can still be given", async () => {
            vi.mocked(useTrainingStage).mockReturnValue(allowed);
            vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
            vi.mocked(putTrainingTurnKind).mockRejectedValueOnce(new Error("boom"));
            renderComposer();
            fireEvent.click(screen.getByRole("button", { name: "It was a review task" }));
            const said = await screen.findByText("Couldn't switch it to a review task. Try again or set your position.");
            expect(said.className).not.toMatch(/destructive|red-/);
            expect(card()).toBeInTheDocument();
        });
    });

    it("keeps the composer read-only while the card waits for the position, and says why", () => {
        vi.mocked(useTrainingStage).mockReturnValue(owed);
        vi.mocked(useTrainingStanceHold).mockReturnValue(PREPARING);
        renderComposer();
        const box = screen.getByPlaceholderText("Your question was sent. Set your position above.");
        expect(box).toHaveAttribute("readonly");
    });
});
