import { useCallback, useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrainingEffectiveStage, TrainingTurnNote } from "@mike/contracts";
import type { Message, Project } from "@/app/components/shared/types";
import type { ComposerDraftStore } from "@/app/components/assistant/ChatInput";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { getTrainingStage, getTrainingTurnNotes } from "@/app/lib/mikeApi";
import { loadAssistantChat } from "@/app/lib/assistantTurns";
import { isTrainingRefusalCode, markTrainingStageStale } from "@mike/ui";
import { ProjectChatPanel } from "./ProjectChatPanel";

// «Tu postura» in a project chat: the composer stays a normal composer, even
// in a chat that already holds an answer and its result strip. Sending a
// question holds the send and opens the card; the server's refusal for a
// missing position opens it too.

const ATTEMPT = "Procede la rescisión por incumplimiento de la cláusula quinta del contrato.";
const QUESTION = "¿Procede la rescisión del contrato de arrendamiento?";

const chatState = vi.hoisted(() => ({
    sent: [] as Message[],
    reply: null as Message | null,
}));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getTrainingStage: vi.fn(),
    getTrainingTurnNotes: vi.fn(),
    getMyTraining: vi.fn(async () => []),
    listWorkflows: vi.fn(async () => []),
    getChatCredentialOptions: vi.fn(async () => ({ provider: "openai", options: [], default: null })),
    deleteChat: vi.fn(),
}));
vi.mock("@/app/lib/assistantTurns", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/assistantTurns")>()),
    loadAssistantChat: vi.fn(),
}));
// The transport is not under test: a turn appends the user message and, when
// the test says so, the answer.
vi.mock("@/app/hooks/useAssistantChat", () => ({
    useAssistantChat: () => {
        const [messages, setMessages] = useState<Message[]>([]);
        const handleChat = useCallback(async (message: Message) => {
            const stored = { ...message, id: "m-user-2" };
            chatState.sent.push(message);
            setMessages((current) => [
                ...current,
                stored,
                ...(chatState.reply ? [chatState.reply] : []),
            ]);
            return null;
        }, []);
        return {
            messages,
            setMessages,
            rejectedApiKey: null,
            dismissInvalidApiKey: vi.fn(),
            isResponseLoading: false,
            handleChat,
            cancel: vi.fn(),
            detach: vi.fn(),
            resetChat: vi.fn(),
        };
    },
}));
vi.mock("@/app/hooks/useWebTrainingBacking", () => ({ useWebTrainingBacking: () => null }));
vi.mock("@/app/components/training/criterion/BackingPanel", () => ({ BackingSlot: () => null }));
vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    useChatHistoryContext: () => ({
        setCurrentChatId: vi.fn(),
        newChatMessages: null,
        setNewChatMessages: vi.fn(),
        renameChat: vi.fn(),
    }),
}));
vi.mock("@/app/contexts/AuthContext", () => {
    const auth = { user: { id: "u-pasante", email: "pasante@example.test" }, authLoading: false };
    return { useAuth: () => auth, useOptionalAuth: () => auth };
});
vi.mock("@/app/contexts/UserProfileContext", () => ({ useUserProfile: vi.fn() }));
vi.mock("@/app/hooks/useConfiguredModels", () => ({ useConfiguredModels: () => [] }));
vi.mock("@/app/lib/modelAvailability", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/modelAvailability")>()),
    isModelAvailable: vi.fn(() => true),
}));
vi.mock("@/app/components/assistant/ModelToggle", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/components/assistant/ModelToggle")>()),
    ModelToggle: () => null,
}));
vi.mock("@/app/components/assistant/AddDocButton", () => ({ AddDocButton: () => null }));
vi.mock("@/app/components/assistant/UploadOverlay", () => ({ UploadOverlay: () => null }));
vi.mock("@/app/components/modals/AddDocumentsModal", () => ({ AddDocumentsModal: () => null }));
vi.mock("@/app/components/assistant/AssistantWorkflowModal", () => ({ AssistantWorkflowModal: () => null }));
// The answer, then the result strip the real AssistantMessage draws after it.
vi.mock("@/app/components/assistant/AssistantMessage", async () => {
    const { TrainingResultStrip } = await import("@/app/components/assistant/TrainingResultStrip");
    return {
        AssistantMessage: ({
            events,
            trainingNote,
        }: {
            events?: { type: string; text?: string }[];
            trainingNote?: React.ComponentProps<typeof TrainingResultStrip>["note"];
        }) => (
            <div>
                <div data-testid="assistant-message">{events?.map((e) => e.text).join("")}</div>
                {trainingNote ? <TrainingResultStrip note={trainingNote} /> : null}
            </div>
        ),
    };
});
vi.mock("@/app/components/shared/ChatPanelHeader", () => ({ ChatPanelHeader: () => null }));

class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
}

const PASANTE: TrainingEffectiveStage = {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
    urgency_pass: null,
    modes: ["hint", "counterpart"],
    next_hint_level: 1,
    counterpart_next_step: 1,
};
const LAWYER: TrainingEffectiveStage = {
    stage: null,
    attempt_required: false,
    confidence_required: false,
    urgency_pass: null,
    modes: [],
    next_hint_level: null,
    counterpart_next_step: null,
};

const PROJECT = {
    id: "p1",
    name: "Arrendamiento",
    access_role: "editor",
    is_owner: false,
    documents: [],
} as unknown as Project;

function note(overrides: Partial<TrainingTurnNote> = {}): TrainingTurnNote {
    return {
        id: "n1",
        org_id: "org-1",
        trainee_user_id: "u-pasante",
        chat_id: "chat-1",
        message_id: "m-user-1",
        attempt: ATTEMPT,
        contrast: "Coincide: la cláusula quinta aplica.",
        contrast_status: "ready",
        created_at: "2026-11-25T10:00:00.000Z",
        confidence: 3,
        ...overrides,
    };
}

const STORED: Message[] = [
    { id: "m-user-1", role: "user", content: QUESTION },
    {
        id: "m-asst-1",
        role: "assistant",
        content: "Sí procede.",
        events: [{ type: "content", text: "Sí procede." }],
    } as Message,
];

function Panel({ chatId, draftStore }: { chatId: string; draftStore?: ComposerDraftStore }) {
    return (
        <ProjectChatPanel
            projectId="p1"
            project={PROJECT}
            projectLoaded
            chatId={chatId}
            openChat={vi.fn()}
            adoptChat={vi.fn()}
            claimCreated={() => false}
            draftStore={draftStore}
            width={600}
            roundedClassName=""
            chats={[]}
            chatsLoading={false}
            setProjectChats={vi.fn()}
            responseStatuses={{}}
            onClearResponseStatus={vi.fn()}
            displayedDoc={null}
            activeCitation={null}
            resolvingEdits={{}}
            resolvedEditStatuses={{}}
            onDocClick={vi.fn()}
            onCitationClick={vi.fn()}
            onOpenDocument={vi.fn()}
            onEditViewClick={vi.fn()}
            onEditResolveStart={vi.fn()}
            onEditResolved={vi.fn()}
            onEditError={vi.fn()}
            onProjectMutated={vi.fn()}
            onOpenMemory={vi.fn()}
            onEditorGate={vi.fn()}
            onOwnerGate={vi.fn()}
            onActionError={vi.fn()}
            onActivate={vi.fn()}
        />
    );
}

const POSITION = "Your position";

const positionField = () => screen.queryByRole("textbox", { name: POSITION });
const card = () => screen.queryByRole("region", { name: /Before you see the answer/ });
function box() {
    return screen.getByPlaceholderText("How can I help?");
}
function privateNote() {
    // The note is the folded detail of the strip under the answer: hidden until opened.
    return screen.queryByRole("region", { name: "Private training notes", hidden: true });
}
async function openedChat() {
    render(<Panel chatId="chat-1" />);
    await screen.findByText(QUESTION);
    await waitFor(() => expect(privateNote()).not.toBeNull());
    // The notes and the stage are two reads: wait for the line the stage draws.
    await screen.findByText("When you send, LiTT will ask for your position before it answers.");
}

describe("ProjectChatPanel — the stance card", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        chatState.sent = [];
        chatState.reply = null;
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
        window.localStorage.clear();
        vi.mocked(useUserProfile).mockReturnValue({
            profile: {
                displayName: "Pasante",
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
        vi.mocked(getTrainingStage).mockResolvedValue(PASANTE);
        vi.mocked(getTrainingTurnNotes).mockResolvedValue([note()]);
        vi.mocked(loadAssistantChat).mockResolvedValue({
            chat: { id: "chat-1", title: "Rescisión", model: "gpt-6-luna" },
            messages: STORED,
        } as unknown as Awaited<ReturnType<typeof loadAssistantChat>>);
    });

    it("a chat with messages and nothing typed: a normal composer, one plain line, no field and no thermometer", async () => {
        await openedChat();
        expect(positionField()).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        expect(card()).toBeNull();
        // The earlier approach is shown once, in the note, under the history heading.
        expect(within(privateNote()!).getByText("The approach you sent")).toBeInTheDocument();
        expect(screen.getAllByText(ATTEMPT)).toHaveLength(1);
        expect(box()).toBeEnabled();
    });

    it("typing or clicking in the composer opens nothing: only sending does", async () => {
        await openedChat();
        fireEvent.click(box());
        fireEvent.change(box(), { target: { value: QUESTION } });
        expect(card()).toBeNull();
        expect(positionField()).toBeNull();
    });

    it("a send is held: the card opens, nothing goes out, and the question stays", async () => {
        await openedChat();
        fireEvent.change(box(), { target: { value: QUESTION } });
        fireEvent.keyDown(box(), { key: "Enter" });
        expect(chatState.sent).toHaveLength(0);
        expect(await screen.findByRole("textbox", { name: POSITION })).toHaveValue("");
        expect(box()).toHaveValue(QUESTION);
    });

    it("«Ver la respuesta» sends the question with the position and the mark, and the card goes away", async () => {
        chatState.reply = {
            role: "assistant",
            content: "Sí procede.",
            events: [{ type: "content", text: "Sí procede." }],
        } as Message;
        // The server stores the turn's note; it is read when the chat is open.
        vi.mocked(getTrainingTurnNotes).mockResolvedValue([note({ message_id: "m-user-2" })]);
        render(<Panel chatId="chat-1" />);
        await screen.findByText("When you send, LiTT will ask for your position before it answers.");
        fireEvent.change(box(), { target: { value: QUESTION } });
        fireEvent.keyDown(box(), { key: "Enter" });
        const field = await screen.findByRole("textbox", { name: POSITION });
        fireEvent.click(screen.getByRole("radio", { name: "Pretty sure…" }));
        fireEvent.change(field, { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
        expect(chatState.sent).toHaveLength(1);
        expect(chatState.sent[0]).toMatchObject({ content: QUESTION, attempt: ATTEMPT, confidence: 3 });
        await waitFor(() => expect(card()).toBeNull());
        expect(screen.getAllByTestId("assistant-message").length).toBeGreaterThan(0);
        await waitFor(() => expect(privateNote()).not.toBeNull());
        expect(screen.getAllByText(ATTEMPT)).toHaveLength(1);
    });

    it("a send from a restored draft opens the card and sends nothing", async () => {
        const draftStore: ComposerDraftStore = new Map([["chat-1", { value: QUESTION, attachedDocs: [] }]]);
        render(<Panel chatId="chat-1" draftStore={draftStore} />);
        await screen.findByText("When you send, LiTT will ask for your position before it answers.");
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));
        expect(chatState.sent).toHaveLength(0);
        expect(await screen.findByRole("textbox", { name: POSITION })).toBeInTheDocument();
    });

    it("says what is missing when the card is asked to send too early", async () => {
        await openedChat();
        fireEvent.change(box(), { target: { value: QUESTION } });
        fireEvent.keyDown(box(), { key: "Enter" });
        await screen.findByRole("textbox", { name: POSITION });
        fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
        expect(chatState.sent).toHaveLength(0);
        expect(screen.getByRole("alert")).toHaveTextContent("write your full position");
    });

    it.each(["training_attempt_required", "training_confidence_required"])(
        "the server's %s opens the card again",
        async (code) => {
            await openedChat();
            expect(positionField()).toBeNull();
            // The chat hook announces a refusal with this window event
            // (useAssistantChat.ts, for exactly these two codes).
            expect(isTrainingRefusalCode(code)).toBe(true);
            act(() => markTrainingStageStale());
            expect(await screen.findByRole("textbox", { name: POSITION })).toBeInTheDocument();
            expect(screen.getByRole("radiogroup")).toBeInTheDocument();
        },
    );

    it("control: a lawyer sees no card, no line and the composer unchanged", async () => {
        vi.mocked(getTrainingStage).mockResolvedValue(LAWYER);
        vi.mocked(getTrainingTurnNotes).mockRejectedValue(new Error("404"));
        render(<Panel chatId="chat-1" />);
        await screen.findByText(QUESTION);
        await waitFor(() => expect(vi.mocked(getTrainingStage)).toHaveBeenCalled());
        await act(async () => {});
        expect(screen.queryByText(/ask for your position/)).toBeNull();
        fireEvent.change(box(), { target: { value: QUESTION } });
        fireEvent.keyDown(box(), { key: "Enter" });
        expect(card()).toBeNull();
        expect(chatState.sent).toHaveLength(1);
        expect(chatState.sent[0]).not.toHaveProperty("attempt");
    });

    it("a stale stage that was read as 'no attempt needed' shows the card once it is read again", async () => {
        // The browser's stage said nothing is asked; the server then refuses
        // the send. The stage is read again and the card must come back open.
        vi.mocked(getTrainingStage).mockResolvedValue(LAWYER);
        render(<Panel chatId="chat-1" />);
        await screen.findByText(QUESTION);
        await waitFor(() => expect(vi.mocked(getTrainingStage)).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(positionField()).toBeNull();
        vi.mocked(getTrainingStage).mockResolvedValue(PASANTE);
        act(() => markTrainingStageStale());
        expect(await screen.findByRole("textbox", { name: POSITION })).toBeInTheDocument();
    });

    it("nothing is drawn when the stage is stale and no attempt is needed", async () => {
        vi.mocked(getTrainingStage).mockResolvedValue(LAWYER);
        render(<Panel chatId="chat-1" />);
        await screen.findByText(QUESTION);
        await waitFor(() => expect(vi.mocked(getTrainingStage)).toHaveBeenCalledTimes(1));
        await act(async () => {});
        act(() => markTrainingStageStale());
        await waitFor(() => expect(vi.mocked(getTrainingStage)).toHaveBeenCalledTimes(2));
        await act(async () => {});
        expect(positionField()).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(box()).toBeEnabled();
    });
});
