/**
 * LiTT training in the Word composer: the review-task line, «Tu postura» (the
 * composer stays normal; sending holds the send and opens one card) and the
 * level-2 line. The web composer has the same cases in ChatInput.training.test.tsx.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@litt/i18n";

const { turn, hintApi, givenApi } = vi.hoisted(() => ({ turn: vi.fn(), hintApi: vi.fn(), givenApi: vi.fn() }));
vi.mock("../../../word-addin/src/taskpane/api/client", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../word-addin/src/taskpane/api/client")>()),
    getWordTrainingTurn: turn,
    askTrainingHint: hintApi,
    getTrainingCardHints: givenApi,
}));
vi.mock("../../../word-addin/src/taskpane/api/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../word-addin/src/taskpane/api/mikeApi")>()),
    getWorkspaceKeys: vi.fn(async () => ({
        status: {},
        routerLists: null,
        canManage: false,
        allowPersonalAi: true,
        inOrganization: false,
    })),
    getUserProfile: vi.fn(async () => ({})),
    listWorkflows: vi.fn(async () => []),
}));
vi.mock("../../../word-addin/src/taskpane/hooks/useSelectedModel", () => ({
    useSelectedModel: () => ["gpt-6-luna", vi.fn(), true],
}));
vi.mock("../../../word-addin/src/taskpane/lib/modelCatalog", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../word-addin/src/taskpane/lib/modelCatalog")>()),
    isModelAvailable: () => true,
}));
vi.mock("../../../word-addin/src/taskpane/components/documents/AddDocumentsModal", () => ({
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

vi.mock("../../../word-addin/src/taskpane/components/documents/DirectoryIcons", () => ({
    FileTypeIcon: () => null,
}));
vi.mock("../../../word-addin/src/taskpane/components/documents/DocumentSourceMenu", () => ({
    DocumentSourceMenu: () => null,
}));
vi.mock("../../../word-addin/src/taskpane/components/workflows/WorkflowModal", () => ({
    WorkflowModal: () => null,
}));
vi.mock("../../../word-addin/src/taskpane/components/playbooks/PlaybookModal", () => ({
    PlaybookModal: () => null,
    playbookTitle: (p: { title?: string }) => p.title ?? "",
}));

import { LocaleProvider } from "../../../word-addin/src/taskpane/i18n/LocaleProvider";
import { loadLocale } from "../../../word-addin/src/taskpane/i18n/loadLocale";
// Loaded by a computed path: the add-in's file icons are typed for its own
// bundler (strings), not for this program's image types, so the type check
// must not follow the import into them. Vitest still resolves it, and the
// mocks above apply.
const CHAT_INPUT_PATH = new URL(
    "../../../word-addin/src/taskpane/components/assistant/ChatInput.tsx",
    import.meta.url,
).pathname;
type ChatInputComponent = React.ComponentType<Record<string, unknown>>;
let ChatInput: ChatInputComponent;
beforeAll(async () => {
    ChatInput = ((await import(/* @vite-ignore */ CHAT_INPUT_PATH)) as { ChatInput: ChatInputComponent }).ChatInput;
});

const ATTEMPT = "Procede la rescisión por incumplimiento de la cláusula quinta del contrato.";
const REVIEW_TEXT = "Check the spelling and the typos in the lease";

const stage = (over: Record<string, unknown> = {}) => ({
    attemptRequired: true,
    confidenceRequired: true,
    modes: [],
    nextHintLevel: null,
    counterpartNextStep: null,
    verificationAllowed: true,
    ...over,
});

async function composer(locale: Locale = "en-US", extra: Record<string, unknown> = {}) {
    const onSubmit = vi.fn(async () => {});
    const initial = await loadLocale(locale);
    render(
        <LocaleProvider initial={initial}>
            <ChatInput
                sessionKey="s1"
                chatModel="gpt-6-luna"
                chatReasoningLevel="high"
                isResponseLoading={false}
                requestError={null}
                selectedWorkflow={null}
                onSelectedWorkflowChange={vi.fn()}
                onSubmit={onSubmit}
                onCancel={vi.fn()}
                onDismissRequestError={vi.fn()}
                onTurnReady={vi.fn()}
                containerRef={{ current: null }}
                editApplyMode="approval"
                onEditApplyModeChange={vi.fn()}
                onModelSelected={vi.fn()}
                onReasoningSelected={vi.fn()}
                {...extra}
            />
        </LocaleProvider>,
    );
    // The stage and the key status are read when the pane opens.
    await waitFor(() => expect(turn).toHaveBeenCalled());
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
    });
    return onSubmit;
}

const box = () => screen.getAllByRole("combobox").find((el) => el.tagName === "TEXTAREA") ?? screen.getByRole("textbox");
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const send = async (text: string) => {
    type(text);
    await act(async () => {});
    fireEvent.keyDown(box(), { key: "Enter" });
};
const POSITION = "Your position";
const positionField = () => screen.queryByRole("textbox", { name: POSITION });
const card = () => screen.queryByRole("region", { name: /Before you see the answer|Your position, because|Answer the objection/ });
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const reveal = () => fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
const writePosition = (text: string) => fireEvent.change(screen.getByRole("textbox", { name: POSITION }), { target: { value: text } });
const QUESTION = "¿Procede la rescisión?";
const NOTE = "When you send, LiTT will ask for your position before it answers.";

describe("Word composer — tarea de revisión", () => {
    beforeEach(() => {
        turn.mockReset().mockResolvedValue(stage());
    });

    it("proposes a review task from the text: says why, opens no card and sends message_kind", async () => {
        const onSubmit = await composer();
        expect(screen.queryByRole("status")).toBeNull();
        type(REVIEW_TEXT);
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Review task: no position needed");
        // The open document counts as one, besides the words.
        expect(line).toHaveTextContent("LiTT suggests it because of 1 document and “check”, “spelling”, “typos”.");
        expect(screen.queryByText(NOTE)).toBeNull();
        await send(REVIEW_TEXT);
        expect(card()).toBeNull();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).toHaveProperty("message_kind", "verification");
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("recomputes when documents are attached: a verb with the open document and one more is a review task", async () => {
        const onSubmit = await composer();
        type("Please verify");
        expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
        fireEvent.click(screen.getByRole("button", { name: "Attach test files" }));
        expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
        expect(screen.getByRole("status")).toHaveTextContent("3 documents and “verify”");
        await send("Please verify");
        expect(card()).toBeNull();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toHaveProperty("message_kind", "verification");
    });

    it("switches to a judgment question with one button and the card opens when it is sent", async () => {
        const onSubmit = await composer();
        type(REVIEW_TEXT);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        await send(REVIEW_TEXT);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).toHaveProperty("attempt", ATTEMPT);
        expect(sent).not.toHaveProperty("message_kind");
    });

    it("shows no line and keeps the card where the mentor removed the option", async () => {
        turn.mockResolvedValue(stage({ verificationAllowed: false }));
        const onSubmit = await composer();
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
        await send(REVIEW_TEXT);
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).not.toHaveProperty("message_kind");
    });

    it("shows no line for anybody who is not a pasante", async () => {
        turn.mockResolvedValue(stage({ attemptRequired: false, confidenceRequired: false, verificationAllowed: false }));
        await composer();
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("names the kind in Spanish in es-MX", async () => {
        await composer("es-MX");
        type("Revisa las faltas de ortografía y el RFC");
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Tarea de revisión: sin postura");
        expect(line).toHaveTextContent("LiTT lo propone por 1 documento y «revisa», «ortografía», «faltas», «rfc».");
        expect(screen.getByRole("button", { name: "Es pregunta de criterio" })).toBeInTheDocument();
    });
});

describe("Word composer — «Tu postura»", () => {
    beforeEach(() => {
        hintApi.mockReset(); turn.mockReset().mockResolvedValue(stage({ verificationAllowed: false }));
        givenApi.mockReset().mockResolvedValue({ hints: [], next_hint_level: 1 });
        window.sessionStorage.clear();
    });

    it("reopened on a chat whose card already gave a hint, shows it and offers the next rung (a reload of the pane)", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 2, counterpartNextStep: 1, verificationAllowed: false, level: 1 }),
        );
        givenApi.mockResolvedValue({ hints: [{ step: 1, text: "Mira la figura." }], next_hint_level: 2 });
        await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        await send(QUESTION);
        expect(givenApi).toHaveBeenCalledWith("chat-1");
        expect(await screen.findByText("Hint 1 of 3")).toBeInTheDocument();
        expect(card()?.textContent).toContain("Mira la figura.");
        expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
        expect(hintApi).not.toHaveBeenCalled();
    });

    it("keeps the position being written across a reload of the pane, and forgets it once the turn goes", async () => {
        await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        await send(QUESTION);
        writePosition(ATTEMPT);
        cleanup();
        const onSubmit = await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        await send(QUESTION);
        expect(screen.getByRole("textbox", { name: POSITION })).toHaveValue(ATTEMPT);
        choose("Pretty sure…");
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        // Kept until the server accepts the turn (a refusal puts it back); accepting it empties the field.
        expect(window.sessionStorage.length).toBe(1);
        const accepted = (onSubmit.mock.calls[0] as unknown[])[1] as { onAccepted: () => void };
        await act(async () => accepted.onAccepted());
        expect(window.sessionStorage.length).toBe(0);
    });

    it("is a normal composer until the question is sent, with one plain line", async () => {
        await composer();
        expect(positionField()).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        expect(screen.queryByRole("progressbar")).toBeNull();
        // No fixed line about sending (as on the web): the kind line speaks once there is a message.
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(document.body.textContent).not.toMatch(/\d+\/60|characters to go/);
    });

    it("holds the send, opens the card, and sends the position with the mark when it is given", async () => {
        const onSubmit = await composer();
        await send(QUESTION);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(card()).toBeInTheDocument();
        reveal();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("write your full position");
        writePosition(ATTEMPT);
        reveal();
        expect(screen.getByRole("alert")).toHaveTextContent("Pick how you say it");
        choose("Pretty sure…");
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toMatchObject({
            content: QUESTION,
            attempt: `Pretty sure ${ATTEMPT}`,
            confidence: 3,
        });
    });

    it("closes the card once the server accepts the turn", async () => {
        const onSubmit = vi.fn(async (_m: unknown, hooks?: { onAccepted?: () => void }) => hooks?.onAccepted?.());
        await composer("en-US", { onSubmit });
        await send(QUESTION);
        choose("No doubt,");
        writePosition(ATTEMPT);
        reveal();
        await waitFor(() => expect(card()).toBeNull());
        expect(screen.queryByText(NOTE)).toBeNull();
    });

    it("can go back to the question without sending", async () => {
        const onSubmit = await composer();
        await send(QUESTION);
        fireEvent.click(screen.getByRole("button", { name: "Change my question" }));
        expect(card()).toBeNull();
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("asks for the position alone from a server that asks for no mark", async () => {
        turn.mockResolvedValue(stage({ confidenceRequired: false, verificationAllowed: false }));
        const onSubmit = await composer();
        await send(QUESTION);
        expect(screen.queryByRole("radiogroup")).toBeNull();
        writePosition(ATTEMPT);
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).toHaveProperty("attempt", ATTEMPT);
        expect(sent).not.toHaveProperty("confidence");
    });

    it("level 1 offers the hint in the card; a hint needs the position first, and is asked of the no-turn route", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 1, counterpartNextStep: 1, verificationAllowed: false, level: 1 }),
        );
        hintApi.mockResolvedValue({ id: "h1", step: 1, text: "Mira la **figura**.", next_hint_level: 2 });
        const onSubmit = await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        await send(QUESTION);
        expect(screen.getByText("If you don't know where to start, there's a hint.")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
        expect(hintApi).not.toHaveBeenCalled();
        expect(screen.getByRole("alert")).toHaveTextContent("To ask for a hint, first write your position");
        writePosition(ATTEMPT);
        fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
        await waitFor(() => expect(hintApi).toHaveBeenCalledTimes(1));
        expect(hintApi).toHaveBeenCalledWith({ chat_id: "chat-1", attempt: ATTEMPT, question: QUESTION });
        // The hint is in the card; no chat turn was made and the question stays in the composer.
        expect(await screen.findByText("Hint 1 of 3")).toBeInTheDocument();
        expect(card()?.textContent).toContain("Mira la");
        expect(onSubmit).not.toHaveBeenCalled();
        expect(box()).toHaveValue(QUESTION);
        expect(positionField()).toHaveValue(ATTEMPT);
        // The next ones are asked from the same card, with nothing retyped.
        fireEvent.click(screen.getByRole("button", { name: "Show hint 2 of 3" }));
        await waitFor(() => expect(hintApi).toHaveBeenCalledTimes(2));
        expect(onSubmit).not.toHaveBeenCalled();
        expect(box()).toHaveValue(QUESTION);
    });

    it("the first question of a chat that does not exist yet is offered the hint too, by the same route: the server starts the chat, no turn is made, and the question then goes into it", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 1, counterpartNextStep: 1, verificationAllowed: false, level: 1 }),
        );
        hintApi.mockResolvedValue({ id: "h1", step: 1, text: "Mira la figura.", next_hint_level: 2, chat_id: "made-w1", model: "gpt-6-luna" });
        const onSubmit = await composer("en-US", { trainingChatId: null, trainingModesAllowed: true, wordDocumentId: "00000000-0000-4000-8000-0000000000d1" });
        await send(QUESTION);
        expect(card()).toBeInTheDocument();
        writePosition(ATTEMPT);
        fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
        await waitFor(() => expect(hintApi).toHaveBeenCalledTimes(1));
        expect(hintApi).toHaveBeenCalledWith({
            surface: "word",
            document_id: "00000000-0000-4000-8000-0000000000d1",
            model: "gpt-6-luna",
            attempt: ATTEMPT,
            question: QUESTION,
        });
        expect(await screen.findByText("Hint 1 of 3")).toBeInTheDocument();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(box()).toHaveValue(QUESTION);
        expect(positionField()).toHaveValue(ATTEMPT);
        // The next hint is on the chat the first one started: one ladder.
        fireEvent.click(screen.getByRole("button", { name: "Show hint 2 of 3" }));
        await waitFor(() => expect(hintApi).toHaveBeenCalledTimes(2));
        expect(hintApi).toHaveBeenLastCalledWith({ chat_id: "made-w1", attempt: ATTEMPT, question: QUESTION });
        // The question is sent into that chat, a plain turn.
        fireEvent.click(screen.getAllByRole("radio")[2]);
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).toMatchObject({ chat_id: "made-w1", model: "gpt-6-luna" });
        expect(sent).not.toHaveProperty("training_mode");
    });

    it("a chat kept on this device only has no ladder: the card offers no hint", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 1, counterpartNextStep: 1, verificationAllowed: false, level: 1 }),
        );
        await composer("en-US", { trainingChatId: null, trainingModesAllowed: false, wordDocumentId: "d1" });
        await send(QUESTION);
        expect(screen.queryByRole("button", { name: /Ask for a hint|Show hint/ })).toBeNull();
        expect(hintApi).not.toHaveBeenCalled();
    });

    it("a hint asked with the composer empty says so and asks nothing", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 1, counterpartNextStep: 1, verificationAllowed: false, level: 1 }),
        );
        const onSubmit = await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        await send(QUESTION);
        writePosition(ATTEMPT);
        type("");
        fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
        expect(hintApi).not.toHaveBeenCalled();
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.getByText("Write your question and press it again.")).toBeInTheDocument();
    });

    it("keeps the round with the counterparty's lawyer outside the card, and sends it once the position is given", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 1, counterpartNextStep: 1, verificationAllowed: false }),
        );
        const onSubmit = await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        type("Procede por el impago.");
        const round = screen.getByRole("button", { name: "Test it against the counterparty's lawyer" });
        expect(card()).toBeNull();
        fireEvent.click(round);
        expect(card()).toBeInTheDocument();
        expect(card()?.contains(screen.getByRole("button", { name: "Test it against the counterparty's lawyer" }))).toBe(false);
        // A round turn asks for the answer to the objection, and its button says so.
        expect(screen.getByRole("heading", { name: /Answer the objection/ })).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        fireEvent.click(screen.getByRole("button", { name: "Send my answer" }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toMatchObject({
            content: "Procede por el impago.",
            confidence: 3,
            training_mode: "counterpart",
        });
    });

    it("the offer of the round with nothing written is neutral guidance, never red, and plain Send then goes in the round", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart"], nextHintLevel: 1, counterpartNextStep: 1, verificationAllowed: false }),
        );
        const onSubmit = await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        fireEvent.click(screen.getByRole("button", { name: "Test it against the counterparty's lawyer" }));
        expect(onSubmit).not.toHaveBeenCalled();
        expect(screen.queryByRole("alert")).toBeNull();
        const guidance = screen.getByText("Write how you want to defend your position and press Send.");
        expect(guidance.className).not.toMatch(/destructive|red-/);
        type("Sostengo que procede.");
        await send("Sostengo que procede.");
        expect(card()).toBeInTheDocument();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        fireEvent.click(screen.getByRole("button", { name: "Send my answer" }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toMatchObject({ content: "Sostengo que procede.", training_mode: "counterpart" });
    });

    it("with a round open, plain Send answers it, and closing it asks for no position", async () => {
        turn.mockResolvedValue(
            stage({ modes: ["counterpart", "counterpart_close"], counterpartNextStep: 2, nextHintLevel: null, verificationAllowed: false }),
        );
        const onSubmit = await composer("en-US", { trainingChatId: "chat-1", trainingModesAllowed: true });
        fireEvent.click(screen.getByText("More ways to practice"));
        expect(screen.getByRole("button", { name: "Reply to opposing counsel (turn 2 of 3)" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const closing = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(closing).toMatchObject({ training_mode: "counterpart_close" });
        expect(closing).not.toHaveProperty("attempt");
        expect(closing).not.toHaveProperty("confidence");
        expect(card()).toBeNull();
    });

    it("says it in Spanish: the line, the card and the starters", async () => {
        await composer("es-MX");
        expect(screen.queryByText("Al enviar, LiTT te pedirá tu postura antes de responder.")).toBeNull();
        await send("¿Procede la rescisión?");
        expect(screen.getByRole("region", { name: "Antes de ver la respuesta: ¿tú qué dirías?" })).toBeInTheDocument();
        expect(screen.getByRole("radio", { name: "Sin duda," })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Ver la respuesta" })).toBeInTheDocument();
    });
});

describe("Word composer — nivel 2", () => {
    beforeEach(() => {
        turn.mockReset();
    });
    const LINE = "Level 2: you already stated your position in this chat, so LiTT answers right away.";
    const level2 = (over: Record<string, unknown> = {}) =>
        stage({ level: 2, criterionAttemptOwed: false, ...over });

    it("opens no card and says why when the chat already holds a position, and sends direct", async () => {
        turn.mockResolvedValue(level2());
        const onSubmit = await composer();
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        await send("¿Y si subarrendó?");
        expect(card()).toBeNull();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("«State my position anyway» opens the card and the voluntary position goes with the turn", async () => {
        turn.mockResolvedValue(level2());
        const onSubmit = await composer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        expect(screen.getByRole("region", { name: "Your position, because you chose to state it" })).toBeInTheDocument();
        expect(screen.queryByText(LINE)).toBeNull();
        type("¿Y si subarrendó?");
        reveal();
        expect(onSubmit).not.toHaveBeenCalled();
        choose("Pretty sure…");
        writePosition(ATTEMPT);
        reveal();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toMatchObject({ attempt: ATTEMPT, confidence: 3 });
    });

    it("asks level 2 for the position on the first question and level 1 on every one", async () => {
        turn.mockResolvedValue(level2({ criterionAttemptOwed: true }));
        await composer();
        expect(screen.queryByText(LINE)).toBeNull();
        await send(QUESTION);
        expect(card()).toBeInTheDocument();
    });

    it("keeps level 1 asking every time", async () => {
        turn.mockResolvedValue(stage({ level: 1, criterionAttemptOwed: true }));
        await composer("en-US", { trainingEarlierTurn: true });
        expect(screen.queryByText(LINE)).toBeNull();
        await send(QUESTION);
        expect(card()).toBeInTheDocument();
    });

    it("lowers a device-only chat's level-2 question from its own transcript", async () => {
        // The server cannot count a local chat: it says the approach is owed.
        turn.mockResolvedValue(level2({ criterionAttemptOwed: true }));
        await composer("en-US", { trainingEarlierTurn: true });
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(positionField()).toBeNull();
    });

    it("says it in Spanish", async () => {
        turn.mockResolvedValue(level2());
        await composer("es-MX");
        expect(screen.getByRole("status")).toHaveTextContent(
            "Nivel 2: ya fijaste tu postura en este chat, así que LiTT responde directo.",
        );
        expect(screen.getByRole("button", { name: "Fijar mi postura de todos modos" })).toBeInTheDocument();
    });
});
