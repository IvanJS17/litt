import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const history = {
    chats: null as Array<{ id: string; title: string; project_id: string | null; project_name?: string | null }> | null,
    hasMoreChats: false,
    loadingMoreChats: false,
    loadMoreChats: vi.fn(),
    setCurrentChatId: vi.fn(),
};
vi.mock("@/app/contexts/ChatHistoryContext", () => ({ useChatHistoryContext: () => history }));
vi.mock("@/app/components/shared/SidebarChatItem", () => ({
    SidebarChatItem: ({ chat, onSelect }: { chat: { title: string }; onSelect: () => void }) => (
        <button type="button" data-slot="sidebar-chat-row" onClick={onSelect}>
            {chat.title}
        </button>
    ),
}));

import { ChatHistoryList } from "./ChatHistoryList";

let wide = false;
function renderList() {
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(min-width: 768px)" ? wide : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    }));
    return render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <ChatHistoryList />
        </IntlClientProvider>,
    );
}

describe("ChatHistoryList", () => {
    beforeEach(() => {
        wide = false;
        vi.clearAllMocks();
        history.chats = null;
        history.hasMoreChats = false;
        history.loadingMoreChats = false;
    });

    afterEach(() => vi.unstubAllGlobals());

    it("shows it is loading until the chats arrive", () => {
        renderList();
        expect(screen.getByRole("status", { name: "Cargando…" })).toBeInTheDocument();
    });

    it("says there is nothing yet", () => {
        history.chats = [];
        renderList();
        expect(screen.getByText("Sin historial todavía")).toBeInTheDocument();
    });

    it("opens a chat where it lives: the assistant's or its project's", () => {
        history.chats = [
            { id: "c1", title: "Riesgos de la cláusula", project_id: null },
            { id: "c2", title: "Plazos de entrega", project_id: "p1", project_name: "Bodega Norte" },
        ];
        renderList();
        fireEvent.click(screen.getByRole("button", { name: "Riesgos de la cláusula" }));
        expect(history.setCurrentChatId).toHaveBeenCalledWith("c1");
        expect(router.push).toHaveBeenCalledWith("/assistant/chat/c1");
        fireEvent.click(screen.getByRole("button", { name: "Plazos de entrega" }));
        expect(router.push).toHaveBeenCalledWith("/projects/p1/assistant/chat/c2");
    });

    it("loads more on request", () => {
        history.chats = [{ id: "c1", title: "Uno", project_id: null }];
        history.hasMoreChats = true;
        renderList();
        fireEvent.click(screen.getByRole("button", { name: "Ver más" }));
        expect(history.loadMoreChats).toHaveBeenCalledOnce();
    });

    it("leads to the assistant from 768 px, where the sidebar lists the chats", () => {
        wide = true;
        history.chats = [];
        renderList();
        expect(router.replace).toHaveBeenCalledWith("/assistant");
    });
});
