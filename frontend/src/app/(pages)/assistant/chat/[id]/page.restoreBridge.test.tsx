import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// «Volver a la versión anterior» on /assistant/chat/:id: the chat column asks the document side panel
// to settle (save or ask about unsaved edits) BEFORE the undo is sent, and the open viewer follows the
// restored version afterwards. ChatView used to hold that wiring while this page, the real one, did
// not (the settle request had nothing to answer it). One path: both use useDocumentPanelBridge.

const { column, host, getChat } = vi.hoisted(() => ({
    column: { current: [] as { paneId?: string; onBeforeDocumentRestore?: (id: string) => Promise<boolean>; onDocumentVersionRestored?: (id: string, v: unknown) => void }[] },
    host: { current: null as null | { settleRef?: { current: ((id: string) => Promise<boolean>) | null }; versionRequest?: { seq: number; documentId: string; version: unknown } | null } },
    getChat: vi.fn(),
}));

vi.mock("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/app/lib/mikeApi", () => ({ getChat: (...args: unknown[]) => getChat(...args) }));
vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    useChatHistoryContext: () => ({
        setSideChatId: () => {},
        sideChatRequest: null,
        requestSideChat: vi.fn(),
        setCurrentChatId: vi.fn(),
        newChatMessages: null,
        setNewChatMessages: vi.fn(),
        loadChats: vi.fn(),
    }),
}));
vi.mock("@/app/hooks/useAssistantChat", () => ({
    useAssistantChat: () => ({ messages: [], isResponseLoading: false, handleChat: vi.fn(), setMessages: vi.fn(), cancel: vi.fn(), detach: vi.fn(), resetChat: vi.fn() }),
}));
vi.mock("@/app/components/assistant/useAssistantDocumentPanel", () => ({ useAssistantDocumentPanel: () => ({}) }));
vi.mock("@/app/components/assistant/AssistantDocumentPanelHost", () => ({
    AssistantDocumentPanelHost: (props: NonNullable<typeof host.current>) => {
        host.current = props;
        return null;
    },
}));
vi.mock("@/app/components/assistant/ChatView", () => ({
    AssistantChatColumn: (props: (typeof column.current)[number]) => {
        column.current = [...column.current.filter((c) => c.paneId !== props.paneId), props];
        return <div data-testid={props.paneId ?? "primary"} />;
    },
}));

import AssistantChatPage from "./page";

beforeEach(() => {
    vi.clearAllMocks();
    column.current = [];
    host.current = null;
    window.history.replaceState(null, "", "/assistant/chat/chat-1");
    getChat.mockResolvedValue({ chat: { id: "chat-1", title: "t", model: null, reasoning_level: null, is_owner: true, access_role: "owner" }, messages: [{ id: "m1", role: "user", content: "hi" }] });
});

const primary = () => column.current.find((c) => c.paneId !== "side")!;

describe("the assistant page wires the restore through the document side panel", () => {
    it("asks the panel to settle the document before the undo, and does not go back when the person keeps editing", async () => {
        render(<AssistantChatPage />);
        await act(async () => {});
        const settle = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        host.current!.settleRef!.current = settle;
        expect(await primary().onBeforeDocumentRestore?.("doc-1")).toBe(true);
        expect(await primary().onBeforeDocumentRestore?.("doc-1")).toBe(false);
        expect(settle).toHaveBeenCalledTimes(2);
        expect(settle).toHaveBeenCalledWith("doc-1");
    });

    it("goes back without a question when no viewer of that document is open (nothing to settle)", async () => {
        render(<AssistantChatPage />);
        await act(async () => {});
        expect(host.current!.settleRef!.current).toBeNull();
        expect(await primary().onBeforeDocumentRestore?.("doc-1")).toBe(true);
    });

    it("tells the panel which version the document went back to, so its open viewer follows (a new request each time)", async () => {
        render(<AssistantChatPage />);
        await act(async () => {});
        const version = { id: "v1", version_number: 1 };
        await act(async () => primary().onDocumentVersionRestored?.("doc-1", version));
        expect(host.current!.versionRequest).toEqual({ seq: 1, documentId: "doc-1", version });
        await act(async () => primary().onDocumentVersionRestored?.("doc-1", version));
        expect(host.current!.versionRequest?.seq).toBe(2);
    });

    it("gives the side chat the same wiring", async () => {
        window.history.replaceState(null, "", "/assistant/chat/chat-1?side=new");
        render(<AssistantChatPage />);
        await act(async () => {});
        void screen;
        const side = column.current.find((c) => c.paneId === "side");
        expect(side).toBeDefined();
        const settle = vi.fn().mockResolvedValue(true);
        host.current!.settleRef!.current = settle;
        expect(await side!.onBeforeDocumentRestore?.("doc-2")).toBe(true);
        expect(settle).toHaveBeenCalledWith("doc-2");
        await act(async () => side!.onDocumentVersionRestored?.("doc-2", { id: "v" }));
        expect(host.current!.versionRequest).toMatchObject({ documentId: "doc-2" });
    });
});
