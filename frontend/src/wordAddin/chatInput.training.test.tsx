/**
 * LiTT training in the Word composer: the review-task line, and the approach
 * block that does not open for it. The web composer has the same cases in
 * ChatInput.training.test.tsx.
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@litt/i18n";

const { turn } = vi.hoisted(() => ({ turn: vi.fn() }));
vi.mock("../../../word-addin/src/taskpane/api/client", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../word-addin/src/taskpane/api/client")>()),
    getWordTrainingTurn: turn,
}));
vi.mock("../../../word-addin/src/taskpane/api/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../word-addin/src/taskpane/api/mikeApi")>()),
    getApiKeyStatus: vi.fn(async () => ({})),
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

const ATTEMPT = "Creo que procede la rescisión por incumplimiento de la cláusula quinta.";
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
const ATTEMPT_LABEL = "Your approach (2–3 lines)";

describe("Word composer — tarea de revisión", () => {
    beforeEach(() => {
        turn.mockReset().mockResolvedValue(stage());
    });

    it("proposes a review task from the text: says why, opens no attempt block and sends message_kind", async () => {
        const onSubmit = await composer();
        expect(screen.queryByRole("status")).toBeNull();
        type(REVIEW_TEXT);
        const line = screen.getByRole("status");
        expect(line).toHaveTextContent("Review task: no position needed");
        // The open document counts as one, besides the words.
        expect(line).toHaveTextContent("LiTT suggests it because of 1 document and “check”, “spelling”, “typos”.");
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
        expect(screen.queryByRole("radiogroup")).toBeNull();
        await send(REVIEW_TEXT);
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
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
        await send("Please verify");
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toHaveProperty("message_kind", "verification");
    });

    it("switches to a judgment question with one button and the attempt block opens again", async () => {
        const onSubmit = await composer();
        type(REVIEW_TEXT);
        fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
        const field = screen.getByLabelText(ATTEMPT_LABEL);
        await send(REVIEW_TEXT);
        expect(onSubmit).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        await send(REVIEW_TEXT);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).toHaveProperty("attempt", ATTEMPT);
        expect(sent).not.toHaveProperty("message_kind");
    });

    it("shows no line and keeps today's block where the mentor removed the option", async () => {
        turn.mockResolvedValue(stage({ verificationAllowed: false }));
        const onSubmit = await composer();
        type(REVIEW_TEXT);
        expect(screen.queryByRole("status")).toBeNull();
        fireEvent.change(screen.getByLabelText(ATTEMPT_LABEL), { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        await send(REVIEW_TEXT);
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
        expect(line).toHaveTextContent("LiTT lo propone por 1 documento y «revisa», «ortografia», «faltas», «rfc».");
        expect(screen.getByRole("button", { name: "Es pregunta de criterio" })).toBeInTheDocument();
    });
});

describe("Word composer — nivel 2", () => {
    beforeEach(() => {
        turn.mockReset();
    });
    const LINE = "Level 2: you already stated your position in this chat, so LiTT answers right away.";
    const level2 = (over: Record<string, unknown> = {}) =>
        stage({ level: 2, criterionAttemptOwed: false, ...over });

    it("opens no block and says why when the chat already holds a position, and sends direct", async () => {
        turn.mockResolvedValue(level2());
        const onSubmit = await composer();
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
        await send("¿Y si subarrendó?");
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
        expect(sent).not.toHaveProperty("attempt");
        expect(sent).not.toHaveProperty("confidence");
    });

    it("«State my position anyway» opens the block and the voluntary position goes with the turn", async () => {
        turn.mockResolvedValue(level2());
        const onSubmit = await composer();
        fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
        const field = screen.getByLabelText(ATTEMPT_LABEL);
        expect(screen.queryByText(LINE)).toBeNull();
        await send("¿Y si subarrendó?");
        expect(onSubmit).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: ATTEMPT } });
        fireEvent.click(screen.getByRole("radio", { name: "Fairly sure" }));
        await send("¿Y si subarrendó?");
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect((onSubmit.mock.calls[0] as unknown[])[0]).toMatchObject({ attempt: ATTEMPT, confidence: 3 });
    });

    it("asks level 2 for the position on the first question and level 1 on every one", async () => {
        turn.mockResolvedValue(level2({ criterionAttemptOwed: true }));
        await composer();
        expect(screen.queryByText(LINE)).toBeNull();
        expect(screen.getByLabelText(ATTEMPT_LABEL)).toBeInTheDocument();
    });

    it("keeps level 1 asking every time", async () => {
        turn.mockResolvedValue(stage({ level: 1, criterionAttemptOwed: true }));
        await composer("en-US", { trainingEarlierTurn: true });
        expect(screen.queryByText(LINE)).toBeNull();
        expect(screen.getByLabelText(ATTEMPT_LABEL)).toBeInTheDocument();
    });

    it("lowers a device-only chat's level-2 question from its own transcript", async () => {
        // The server cannot count a local chat: it says the approach is owed.
        turn.mockResolvedValue(level2({ criterionAttemptOwed: true }));
        await composer("en-US", { trainingEarlierTurn: true });
        expect(screen.getByRole("status")).toHaveTextContent(LINE);
        expect(screen.queryByLabelText(ATTEMPT_LABEL)).toBeNull();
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
