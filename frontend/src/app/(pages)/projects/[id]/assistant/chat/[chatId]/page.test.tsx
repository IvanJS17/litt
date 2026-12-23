import { StrictMode, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
    AssistantEvent,
    Citation,
    Document,
    Message,
} from "@/app/components/shared/types";
import ProjectAssistantChatPage from "./page";
import { getProject, listDocumentVersions, startDocumentSummary } from "@/app/lib/mikeApi";
import { documentVersionChanged } from "@/app/lib/documentVersionChanged";
import { ToastViewportUI, clearToasts } from "@mike/ui";
import { PageChromeContext } from "@/app/contexts/PageChromeContext";
import type { DocxCloseGuard } from "@/app/components/shared/views/DocxRenderer.types";

const state = vi.hoisted(() => ({
    attachmentFilename: "Budget.xlsx",
    replace: vi.fn(),
    push: vi.fn(),
    getChat: vi.fn(),
    getDocument: vi.fn(),
    deleteDocument: vi.fn(),
    discardDraft: vi.fn(),
    uploadProjectDocuments: vi.fn(),
    moveDocumentToFolder: vi.fn(),
    loadChats: vi.fn().mockResolvedValue(undefined),
    removedChatId: null as string | null,
    setCurrentChatId: vi.fn(),
    setNewChatMessages: vi.fn(),
    streamProjectChat: vi.fn(),
    projectChats: [] as Array<{
        id: string;
        project_id: string;
        title: string;
        created_at: string;
        updated_at?: string;
    }>,
    chats: [] as Array<{
        id: string;
        project_id: string;
        title: string;
        created_at: string;
        updated_at?: string;
    }>,
}));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace: state.replace, push: state.push }),
    usePathname: () => window.location.pathname,
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getProject: vi.fn().mockResolvedValue({
        id: "p1",
        name: "Matter",
        access_role: "owner",
        documents: [{ id: "doc1", filename: "Draft.docx" }],
        folders: [],
    }),
    listDocumentVersions: vi.fn().mockResolvedValue({
        current_version_id: "v1",
        versions: [{ id: "v1", version_number: 1, filename: "Draft.docx" }],
    }),
    getChat: state.getChat,
    getDocument: state.getDocument,
    deleteDocument: state.deleteDocument,
    removeDocument: (document: { id: string }) => state.deleteDocument(document.id),
    uploadProjectDocuments: state.uploadProjectDocuments,
    moveDocumentToFolder: state.moveDocumentToFolder,
    listProjectChats: vi
        .fn()
        .mockImplementation(async () => state.projectChats),
    streamProjectChat: state.streamProjectChat,
    startDocumentSummary: vi.fn().mockResolvedValue({ status: "generating", summary: null, blocked: null }),
}));
vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    useChatHistoryContext: () => ({
        setSideChatId: () => {},
        removedChatId: state.removedChatId,
        setCurrentChatId: state.setCurrentChatId,
        setNewChatMessages: state.setNewChatMessages,
        newChatMessages: null,
        chats: state.chats,
        renameChat: vi.fn(),
        replaceChatId: vi.fn(),
        loadChats: state.loadChats,
        saveChat: vi.fn(),
        updateChatTitle: vi.fn(),
    }),
}));
vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({ user: { id: "u1" }, authLoading: false }),
}));
vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({ profile: { displayName: "User" } }),
}));
vi.mock("@/app/contexts/SidebarContext", () => ({
    useSidebar: () => ({ setSidebarOpen: vi.fn() }),
}));
vi.mock("@/app/hooks/useAssistantMessageLayout", () => ({
    useAssistantMessageLayout: () => ({
        minHeight: "100px",
        scrollLatestUserToTop: vi.fn(),
    }),
}));
vi.mock("@/app/components/projects/ProjectExplorer", () => ({
    ProjectExplorer: ({
        documents,
        onDocClick,
        onAddToChat,
    }: {
        documents: Document[];
        onDocClick: (doc: Document) => void;
        onAddToChat: (doc: Document) => void;
    }) => (
        <>
            <button
                data-folder={documents[0]?.folder_id ?? "root"}
                onClick={() => onDocClick(documents[0])}
            >
                Open draft
            </button>
            <button onClick={() => onAddToChat(documents[0])}>
                Add draft to chat
            </button>
        </>
    ),
}));
vi.mock("@/app/components/assistant/ChatInput", () => ({
    ChatInput: ({
        onSubmit,
        canSend,
        chatLoading,
        chatKey,
        isLoading,
        chatModel,
        chatReasoningLevel,
        onDocumentClick,
        draftStore,
    }: {
        draftStore?: Map<string, { value: string; attachedDocs: Document[] }>;
        onSubmit: (message: Message) => void;
        canSend: boolean;
        chatLoading?: boolean;
        chatKey: string;
        isLoading: boolean;
        chatModel?: string | null;
        chatReasoningLevel?: Message["reasoning"] | null;
        onDocumentClick: (document: Document) => void;
    }) => {
        // Stands in for the real composer's draft: kept in the store the page
        // hands over, and restored from it on mount.
        const [text, setText] = useState(
            () => draftStore?.get(chatKey ?? "new-chat")?.value ?? "",
        );
        const latest = useRef(text);
        latest.current = text;
        useEffect(
            () => () => {
                draftStore?.set(chatKey ?? "new-chat", {
                    value: latest.current,
                    attachedDocs: [],
                });
            },
            [draftStore, chatKey],
        );
        return (
        <>
            {draftStore && (
                <textarea
                    aria-label="Side chat draft"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                />
            )}
            <button
                onClick={() =>
                    onDocumentClick({
                        id: "excel-attachment",
                        filename: state.attachmentFilename,
                        file_type: "xlsx",
                    } as Document)
                }
            >
                Open attached Excel
            </button>
            <button
                disabled={!canSend || !!chatLoading || isLoading}
                onClick={() =>
                    onSubmit({
                        role: "user",
                        content: "First question",
                        model: "gpt-5.6-sol",
                        reasoning: "xhigh",
                    })
                }
                data-can-send={String(canSend)}
                data-chat-loading={String(!!chatLoading)}
                data-chat-key={chatKey}
                data-chat-model={chatModel}
                data-chat-reasoning={chatReasoningLevel}
            >
                Send question
            </button>
        </>
        );
    },
}));
vi.mock("@/app/components/assistant/ChatInputPrompt", () => ({
    ChatInputPrompt: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/app/components/assistant/UserMessage", () => ({
    UserMessage: ({ content }: { content: string }) => <p>{content}</p>,
}));
vi.mock("@/app/components/assistant/AssistantMessage", () => ({
    AssistantMessage: ({
        events,
        citations,
        activeCitation,
        onCitationClick,
    }: {
        events: AssistantEvent[];
        citations?: Citation[];
        activeCitation?: Citation | null;
        onCitationClick?: (citation: Citation) => void;
    }) => (
        <div>
            {events
                ?.map((event) => ("text" in event ? event.text : ""))
                .join("")}
            {citations?.[0] && (
                <button
                    type="button"
                    data-active={String(activeCitation === citations[0])}
                    onClick={() => onCitationClick?.(citations[0])}
                >
                    Citation pill {citations[0].ref}
                </button>
            )}
        </div>
    ),
}));
vi.mock("@/app/components/shared/views/DocxView", () => ({
    DocxView: ({ quotes, toolbarVisible, onCloseGuardReady, documentId, onSaveStateChange }: { quotes?: { quote: string }[]; toolbarVisible?: boolean; onCloseGuardReady?: (guard: DocxCloseGuard | null) => void; documentId: string; onSaveStateChange?: (documentId: string, state: unknown) => void }) => {
        // The editor reports ready once it has drawn the file.
        useEffect(() => onSaveStateChange?.(documentId, { ready: true, dirty: false, status: "idle", error: null, editable: true }), [documentId, onSaveStateChange]);
        useEffect(() => {
            onCloseGuardReady?.({ hasUnsavedChanges: () => false, prepareClose: async () => true, discard: state.discardDraft });
            return () => onCloseGuardReady?.(null);
        }, [onCloseGuardReady]);
        return <div data-testid="draft-viewer" data-toolbar={String(toolbarVisible)} data-quotes={JSON.stringify(quotes ?? [])}>Draft viewer</div>;
    },
}));
vi.mock("@/app/components/shared/views/PdfView", () => ({
    PdfView: () => null,
}));
vi.mock("@/app/components/shared/views/SpreadsheetView", () => ({
    SpreadsheetView: ({ documentId }: { documentId: string }) => (
        <div data-testid="excel-viewer" data-document-id={documentId} />
    ),
}));
vi.mock("@/app/components/modals/AddDocumentsModal", () => ({
    AddDocumentsModal: () => null,
}));
vi.mock("@/app/components/modals/ProjectPickerModal", () => ({
    ProjectPickerModal: () => null,
}));
vi.mock("@/app/components/projects/ProjectMemoryModal", () => ({
    ProjectMemoryModal: () => null,
}));
vi.mock("@/app/components/projects/ProjectWorkspaceTips", () => ({
    ProjectWorkspaceTips: () => null,
}));

// jsdom lays nothing out. A real browser always gives the workspace a width,
// and until it is measured the workspace shows one panel, so the tests give
// it a desktop's unless they say otherwise.
let workspaceWidth: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    workspaceWidth = vi
        .spyOn(HTMLElement.prototype, "clientWidth", "get")
        .mockReturnValue(1400);
});
afterEach(() => workspaceWidth.mockRestore());

beforeEach(() => {
    vi.clearAllMocks();
    state.getDocument.mockReset();
    state.deleteDocument.mockReset().mockResolvedValue(undefined);
    state.uploadProjectDocuments.mockReset();
    state.chats = [];
    state.removedChatId = null;
    state.attachmentFilename = "Budget.xlsx";
    state.projectChats = [];
    state.loadChats.mockResolvedValue(undefined);
    window.history.replaceState(null, "", "/projects/p1/assistant/chat");
});

async function renderWorkspace(canSend = true, strict = false) {
    const params = Promise.resolve({ id: "p1" });
    await act(async () => {
        const workspace = (
            <Suspense fallback="Loading">
                <ProjectAssistantChatPage params={params} />
            </Suspense>
        );
        render(strict ? <StrictMode>{workspace}</StrictMode> : workspace);
    });
    await waitFor(() => {
        const button = screen.getByRole("button", { name: "Send question" });
        if (canSend) expect(button).toBeEnabled();
        else expect(button).toBeDisabled();
    });
}

describe("project side chat menu", () => {
    it("closes the side chat from the main chat and offers opening it again", async () => {
        await renderWorkspace();
        const primary = screen
            .getByRole("button", { name: "Send question" })
            .closest<HTMLElement>('[data-chat-pane="primary"]')!;
        const openActions = () => {
            const trigger = within(primary).getByRole("button", { name: "Actions" });
            fireEvent.pointerDown(
                trigger,
                new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
            );
            fireEvent.click(trigger);
        };

        openActions();
        fireEvent.click(await screen.findByRole("menuitem", { name: "Open side chat" }));
        expect(await screen.findAllByRole("button", { name: "Send question" })).toHaveLength(2);
        expect(window.location.search).toBe("?side=new");

        openActions();
        expect(screen.queryByRole("menuitem", { name: "Open side chat" })).toBeNull();
        fireEvent.click(await screen.findByRole("menuitem", { name: "Close side chat" }));
        expect(screen.getAllByRole("button", { name: "Send question" })).toHaveLength(1);
        expect(window.location.search).toBe("");
        expect(window.location.pathname).toBe("/projects/p1/assistant/chat");

        openActions();
        expect(await screen.findByRole("menuitem", { name: "Open side chat" })).toBeInTheDocument();
    });
});

describe("project side chat deleted from the sidebar", () => {
    it("closes the side panel when that chat is the one removed", async () => {
        window.history.replaceState(
            null,
            "",
            "/projects/p1/assistant/chat?side=side-1",
        );
        state.removedChatId = "side-1";
        await renderWorkspace();
        await waitFor(() => expect(window.location.search).toBe(""));
        expect(screen.getAllByRole("button", { name: "Send question" })).toHaveLength(1);
    });

    it("keeps the side panel when a different chat is the one removed", async () => {
        window.history.replaceState(
            null,
            "",
            "/projects/p1/assistant/chat?side=new",
        );
        state.removedChatId = "c9";
        const params = Promise.resolve({ id: "p1" });
        await act(async () => {
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage params={params} />
                </Suspense>,
            );
        });
        await waitFor(() =>
            expect(screen.getAllByRole("button", { name: "Send question" })).toHaveLength(2),
        );
        await act(async () => {});
        expect(window.location.search).toBe("?side=new");
        expect(screen.getAllByRole("button", { name: "Send question" })).toHaveLength(2);
    });
});

describe("project document deletion", () => {
    async function openMenu() {
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        await act(async () => {});
        fireEvent.contextMenu(screen.getByRole("tab", { name: /Draft.docx/ }));
    }

    it("confirms deletion, retains the draft on cancellation, and discards only after success", async () => {
        state.getDocument.mockResolvedValue({ id: "doc1", filename: "Draft.docx", can_edit: true, can_delete: true });
        await renderWorkspace();
        await openMenu();
        fireEvent.click(await screen.findByRole("menuitem", { name: "Delete file" }));
        expect(state.deleteDocument).not.toHaveBeenCalled();
        expect(state.discardDraft).not.toHaveBeenCalled();
        fireEvent.click(within(await screen.findByRole("dialog", { name: "Move file to Trash?" })).getByRole("button", { name: "Cancel" }));
        expect(screen.getByTestId("draft-viewer")).toBeVisible();
        expect(state.discardDraft).not.toHaveBeenCalled();
        fireEvent.contextMenu(screen.getByRole("tab", { name: /Draft.docx/ }));
        fireEvent.click(await screen.findByRole("menuitem", { name: "Delete file" }));
        fireEvent.click(within(await screen.findByRole("dialog", { name: "Move file to Trash?" })).getByRole("button", { name: "Move to Trash" }));
        await waitFor(() => expect(state.deleteDocument).toHaveBeenCalledWith("doc1"));
        await waitFor(() => expect(screen.queryByTestId("draft-viewer")).toBeNull());
        expect(state.discardDraft).toHaveBeenCalledOnce();
        expect(state.getDocument).toHaveBeenCalledTimes(2);
    });

    it("rechecks document rights and keeps the viewer if permission was revoked", async () => {
        state.getDocument.mockResolvedValueOnce({ can_edit: true, can_delete: true }).mockResolvedValue({ can_edit: false, can_delete: false });
        await renderWorkspace();
        await openMenu();
        fireEvent.click(await screen.findByRole("menuitem", { name: "Delete file" }));
        fireEvent.click(within(screen.getByRole("dialog", { name: "Move file to Trash?" })).getByRole("button", { name: "Move to Trash" }));
        await screen.findByText("You do not have permission to delete this file.");
        expect(state.deleteDocument).not.toHaveBeenCalled();
        expect(state.discardDraft).not.toHaveBeenCalled();
        expect(screen.getByTestId("draft-viewer")).toBeVisible();
    });

    it("keeps the draft and reports a safe message after deletion fails", async () => {
        state.getDocument.mockResolvedValue({ can_edit: true, can_delete: true });
        state.deleteDocument.mockRejectedValue(new Error("internal database stack"));
        await renderWorkspace();
        await openMenu();
        fireEvent.click(await screen.findByRole("menuitem", { name: "Delete file" }));
        fireEvent.click(within(screen.getByRole("dialog", { name: "Move file to Trash?" })).getByRole("button", { name: "Move to Trash" }));
        await screen.findByText("This file could not be deleted. Please try again.");
        expect(screen.queryByText("internal database stack")).toBeNull();
        expect(screen.getByTestId("draft-viewer")).toBeVisible();
        expect(state.discardDraft).not.toHaveBeenCalled();
    });

    it.each(["viewer", "document-reader"])("hides mutation actions for %s", async (role) => {
        if (role === "viewer") vi.mocked(getProject).mockResolvedValueOnce({ id: "p1", name: "Matter", access_role: "viewer", documents: [{ id: "doc1", filename: "Draft.docx" }], folders: [] } as unknown as Awaited<ReturnType<typeof getProject>>);
        state.getDocument.mockResolvedValue({ can_edit: false, can_delete: false });
        await renderWorkspace(role !== "viewer");
        await openMenu();
        expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
        expect(screen.queryByRole("menuitem", { name: "Delete file" })).toBeNull();
    });
});

describe("one path for a change of version", () => {
    it("whatever changed it («Volver», a save, an upload), the explorer's document list is read again at once", async () => {
        await renderWorkspace();
        const before = vi.mocked(getProject).mock.calls.length;
        vi.mocked(getProject).mockResolvedValueOnce({
            id: "p1", name: "Matter", access_role: "owner", folders: [],
            documents: [{ id: "doc1", filename: "Draft.docx", active_version_number: 1, latest_version_number: 3 }],
        } as never);
        await act(async () => {
            documentVersionChanged({ documentId: "doc1", versionId: "v1", versionNumber: 1, cause: "undo", withdrawnVersionId: "v3" });
        });
        await waitFor(() => expect(vi.mocked(getProject).mock.calls.length).toBe(before + 1));
        // the same version announced again does not read it twice
        await act(async () => {
            documentVersionChanged({ documentId: "doc1", versionId: "v1", versionNumber: 1, cause: "undo" });
        });
        expect(vi.mocked(getProject).mock.calls.length).toBe(before + 1);
    });
});

describe("a burst of version announcements", () => {
    it("is ONE re-read of the project, not one per version (a bulk decision makes N versions)", async () => {
        await renderWorkspace();
        const before = vi.mocked(getProject).mock.calls.length;
        await act(async () => {
            for (const id of ["v2", "v3", "v4", "v5"]) documentVersionChanged({ documentId: "doc1", versionId: id, cause: "decision" });
            await new Promise((resolve) => setTimeout(resolve, 150));
        });
        expect(vi.mocked(getProject).mock.calls.length).toBe(before + 1);
    });
});

describe("closing document tabs", () => {
    it("selects the next tab, then the previous tab, then clears the viewer in StrictMode", async () => {
        await renderWorkspace(true, true);
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        fireEvent.click(
            screen.getByRole("button", { name: "Open attached Excel" }),
        );
        state.getDocument.mockResolvedValueOnce({
            id: "notes",
            filename: "Notes.docx",
            file_type: "docx",
        });
        fireEvent.drop(
            screen.getByRole("region", { name: "Document viewer" }),
            {
                dataTransfer: {
                    types: ["application/mike-doc"],
                    getData: () => "notes",
                },
            },
        );
        await screen.findByRole("tab", { name: /Notes.docx/ });
        fireEvent.click(screen.getByRole("tab", { name: /Budget.xlsx/ }));
        fireEvent.click(
            screen.getByRole("button", { name: "Close Budget.xlsx" }),
        );
        expect(screen.getByRole("tab", { name: /Notes.docx/ })).toHaveAttribute(
            "aria-selected",
            "true",
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Close Notes.docx" }),
        );
        expect(screen.getByRole("tab", { name: /Draft.docx/ })).toHaveAttribute(
            "aria-selected",
            "true",
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Close Draft.docx" }),
        );
        expect(screen.queryAllByRole("tab")).toHaveLength(0);
        expect(screen.queryByText("Draft viewer")).toBeNull();
    });

    it("keeps the active document selected when an inactive tab closes", async () => {
        await renderWorkspace(true, true);
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        fireEvent.click(
            screen.getByRole("button", { name: "Open attached Excel" }),
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Close Draft.docx" }),
        );
        expect(
            screen.getByRole("tab", { name: /Budget.xlsx/ }),
        ).toHaveAttribute("aria-selected", "true");
        expect(screen.getByTestId("excel-viewer")).toBeVisible();
    });
});

describe("document viewer drops", () => {
    it("opens project documents from a drop and reuses their tabs", async () => {
        await renderWorkspace();
        const viewer = screen.getByRole("region", { name: "Document viewer" });
        const dataTransfer = {
            types: ["application/mike-doc"],
            getData: vi.fn((type) =>
                type === "application/mike-doc" ? "doc1" : "",
            ),
        };
        fireEvent.dragOver(viewer, { dataTransfer });
        expect(screen.getByText("Drop files here to open")).toBeVisible();
        fireEvent.drop(viewer, { dataTransfer });
        const original = await screen.findByText("Draft viewer");
        fireEvent.drop(viewer, { dataTransfer });
        await waitFor(() =>
            expect(screen.getAllByText("Draft viewer")).toHaveLength(1),
        );
        expect(screen.getByText("Draft viewer")).toBe(original);
        expect(screen.queryByText("Drop files here to open")).toBeNull();
        // The mounted viewer resolves its document-specific editing rights.
        expect(state.getDocument).toHaveBeenCalledWith("doc1");
        expect(state.uploadProjectDocuments).not.toHaveBeenCalled();
    });

    it("opens all documents from a multi-row drop without adding existing files to the project", async () => {
        state.getDocument.mockResolvedValueOnce({
            id: "excel",
            filename: "Budget.xlsx",
            file_type: "xlsx",
        });
        await renderWorkspace();
        fireEvent.drop(
            screen.getByRole("region", { name: "Document viewer" }),
            {
                dataTransfer: {
                    types: ["application/mike-docs"],
                    getData: (type: string) =>
                        type === "application/mike-docs"
                            ? JSON.stringify(["doc1", "excel"])
                            : "",
                },
            },
        );
        expect(await screen.findByTestId("excel-viewer")).toHaveAttribute(
            "data-document-id",
            "excel",
        );
        expect(screen.getByText("Draft viewer")).toBeInTheDocument();
        expect(state.getDocument).toHaveBeenCalledWith("excel");
        expect(state.uploadProjectDocuments).not.toHaveBeenCalled();
    });

    it("uploads external files through the project flow and opens the result", async () => {
        state.uploadProjectDocuments.mockResolvedValueOnce([
            {
                status: "completed",
                result: {
                    id: "uploaded-excel",
                    filename: "Budget.xlsx",
                    file_type: "xlsx",
                    status: "ready",
                },
            },
        ]);
        await renderWorkspace();
        const file = new File(["data"], "Budget.xlsx");
        fireEvent.drop(
            screen.getByRole("region", { name: "Document viewer" }),
            {
                dataTransfer: {
                    types: ["Files"],
                    files: [file],
                    items: [],
                    getData: () => "",
                },
            },
        );
        expect(await screen.findByTestId("excel-viewer")).toHaveAttribute(
            "data-document-id",
            "uploaded-excel",
        );
        expect(state.uploadProjectDocuments).toHaveBeenCalledWith(
            "p1",
            [expect.objectContaining({ file, folderId: null })],
            expect.any(Object),
        );
    });

    it("keeps the upload permission boundary for read-only projects", async () => {
        vi.mocked(getProject).mockResolvedValueOnce({
            id: "p1",
            name: "Matter",
            access_role: "viewer",
            user_id: "owner",
            cm_number: null,
            practice: null,
            memory_enabled: false,
            created_at: "2026-09-15T00:00:00Z",
            updated_at: "2026-09-15T00:00:00Z",
            documents: [],
            folders: [],
        });
        await renderWorkspace(false);
        fireEvent.drop(
            screen.getByRole("region", { name: "Document viewer" }),
            {
                dataTransfer: {
                    types: ["Files"],
                    files: [new File(["data"], "Budget.xlsx")],
                    items: [],
                    getData: () => "",
                },
            },
        );
        await screen.findByText(/upload documents to this project/);
        expect(state.uploadProjectDocuments).not.toHaveBeenCalled();
    });

    it("maps failed document loads to a user-facing error", async () => {
        state.getDocument.mockRejectedValueOnce(
            new Error("internal database stack"),
        );
        await renderWorkspace();
        fireEvent.drop(
            screen.getByRole("region", { name: "Document viewer" }),
            {
                dataTransfer: {
                    types: ["application/mike-doc"],
                    getData: (type: string) =>
                        type === "application/mike-doc" ? "missing" : "",
                },
            },
        );
        expect(
            await screen.findByText(
                "These files could not be opened. Please try again.",
            ),
        ).toBeVisible();
        expect(screen.queryByText("internal database stack")).toBeNull();
    });

    it("ignores folder and tab-reorder drags", async () => {
        await renderWorkspace();
        const viewer = screen.getByRole("region", { name: "Document viewer" });
        for (const type of [
            "application/mike-folder",
            "application/mike-project-tab",
        ]) {
            const dataTransfer = { types: [type], getData: vi.fn() };
            expect(fireEvent.dragOver(viewer, { dataTransfer })).toBe(true);
            fireEvent.drop(viewer, { dataTransfer });
            expect(dataTransfer.getData).not.toHaveBeenCalled();
        }
        expect(screen.queryByText("Drop files here to open")).toBeNull();
        expect(state.uploadProjectDocuments).not.toHaveBeenCalled();
    });
});

describe("explorer uploads", () => {
    const completed = (id: string, filename: string) => ({
        clientId: id,
        filename,
        status: "completed" as const,
        result: { id, filename, file_type: "pdf", status: "ready" },
        error: null,
        errorCode: null,
    });
    const failed = (filename: string, errorCode: string | null = null) => ({
        clientId: filename,
        filename,
        status: "error" as const,
        result: null,
        error: "refused",
        errorCode,
    });

    // External files dropped on the tree bubble up to the Explorer pane's
    // own drop handler; the mocked tree is the drop target.
    function dropOnExplorer(files: File[]) {
        fireEvent.drop(screen.getByRole("button", { name: "Open draft" }), {
            dataTransfer: { types: ["Files"], files, items: [], getData: () => "" },
        });
    }

    async function findUploadWarning() {
        const title = await screen.findByText("Some files were not uploaded");
        return title.closest<HTMLElement>('[role="alert"]')!;
    }

    it("names the files that did not upload instead of dropping them silently", async () => {
        state.uploadProjectDocuments.mockResolvedValueOnce([
            completed("a", "Alpha.pdf"),
            failed("Broken.pdf"),
        ]);
        await renderWorkspace();
        dropOnExplorer([
            new File(["a"], "Alpha.pdf"),
            new File(["b"], "Broken.pdf"),
        ]);
        const dialog = await findUploadWarning();
        expect(dialog).toHaveTextContent(
            "Broken.pdf could not be uploaded. Please try again.",
        );
        expect(dialog).not.toHaveTextContent("Alpha.pdf");
    });

    it("reports the limit a batch broke from the file picker", async () => {
        state.uploadProjectDocuments.mockResolvedValueOnce([
            completed("a", "Alpha.pdf"),
            failed("Huge.pdf", "upload_file_too_large"),
        ]);
        const { container } = await act(async () =>
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage
                        params={Promise.resolve({ id: "p1" })}
                    />
                </Suspense>,
            ),
        );
        await screen.findByRole("button", { name: "Send question" });
        const picker = container.querySelector(
            'input[type="file"]:not([webkitdirectory])',
        )!;
        fireEvent.change(picker, {
            target: {
                files: [
                    new File(["a"], "Alpha.pdf"),
                    new File(["b"], "Huge.pdf"),
                ],
            },
        });
        expect(
            await screen.findByText(
                "A file is too large. The most per file: PDF 200 MB; Word, Excel, PowerPoint and text 50 MB; images 20 MB; audio 25 MB.",
            ),
        ).toBeVisible();
    });

    it("filters unsupported types out of a drop and reports both failures together", async () => {
        state.uploadProjectDocuments.mockResolvedValueOnce([
            failed("Broken.pdf"),
        ]);
        await renderWorkspace();
        const pdf = new File(["b"], "Broken.pdf");
        dropOnExplorer([pdf, new File(["png"], "Photo.png")]);
        const dialog = await findUploadWarning();
        expect(dialog).toHaveTextContent("Unsupported file type.");
        expect(dialog).toHaveTextContent("Broken.pdf could not be uploaded.");
        expect(state.uploadProjectDocuments).toHaveBeenCalledWith(
            "p1",
            [expect.objectContaining({ file: pdf })],
            expect.any(Object),
        );
    });

    it("never opens an upload session for a drop of only unsupported files", async () => {
        await renderWorkspace();
        dropOnExplorer([new File(["png"], "Photo.png")]);
        expect(
            await screen.findByText(/Unsupported file type\./),
        ).toBeVisible();
        expect(state.uploadProjectDocuments).not.toHaveBeenCalled();
    });

    it("does not leak a transport error and can be dismissed", async () => {
        state.uploadProjectDocuments.mockRejectedValueOnce(
            new Error("connect ECONNREFUSED 10.0.0.3:5432"),
        );
        await renderWorkspace();
        dropOnExplorer([new File(["a"], "Alpha.pdf")]);
        const dialog = await findUploadWarning();
        expect(dialog).toHaveTextContent(
            "Files could not be uploaded. Please try again.",
        );
        expect(dialog).not.toHaveTextContent("ECONNREFUSED");
        fireEvent.click(
            within(dialog).getByRole("button", { name: "Dismiss warning" }),
        );
        await waitFor(() =>
            expect(screen.queryByText("Some files were not uploaded")).toBeNull(),
        );
    });

    it("names every file when the whole batch fails", async () => {
        state.uploadProjectDocuments.mockResolvedValueOnce([
            failed("Alpha.pdf"),
            failed("Beta.docx"),
        ]);
        await renderWorkspace();
        dropOnExplorer([
            new File(["a"], "Alpha.pdf"),
            new File(["b"], "Beta.docx"),
        ]);
        const dialog = await findUploadWarning();
        expect(dialog).toHaveTextContent(
            "Alpha.pdf, Beta.docx could not be uploaded. Please try again.",
        );
    });

    it("does nothing for an empty selection", async () => {
        await renderWorkspace();
        dropOnExplorer([]);
        // Give any stray async work a turn before asserting nothing happened.
        await act(async () => {});
        expect(state.uploadProjectDocuments).not.toHaveBeenCalled();
        expect(screen.queryByText("Some files were not uploaded")).toBeNull();
    });

    it("sends both copies of a duplicate filename instead of collapsing them", async () => {
        // The type filter keys on File identity, not on the name, so two
        // different files that happen to share a name both reach the session.
        state.uploadProjectDocuments.mockResolvedValueOnce([
            completed("a", "Same.pdf"),
            completed("b", "Same.pdf"),
        ]);
        await renderWorkspace();
        const first = new File(["one"], "Same.pdf");
        const second = new File(["two"], "Same.pdf");
        dropOnExplorer([first, second]);
        await waitFor(() =>
            expect(state.uploadProjectDocuments).toHaveBeenCalledWith(
                "p1",
                [
                    expect.objectContaining({ file: first }),
                    expect.objectContaining({ file: second }),
                ],
                expect.any(Object),
            ),
        );
        expect(screen.queryByText("Some files were not uploaded")).toBeNull();
    });

    // Counterexample for the type guard: the filter ends the flow for a
    // file, so supported files with an upper-case extension or a non-ASCII
    // name must still go through untouched and raise no warning.
    it("keeps upper-case extensions and unicode names on the upload path", async () => {
        state.uploadProjectDocuments.mockResolvedValueOnce([
            completed("a", "SCAN.PDF"),
            completed("b", "Vertrag-Übersicht.docx"),
        ]);
        await renderWorkspace();
        const scan = new File(["a"], "SCAN.PDF");
        const contract = new File(["b"], "Vertrag-Übersicht.docx");
        dropOnExplorer([scan, contract]);
        await waitFor(() =>
            expect(state.uploadProjectDocuments).toHaveBeenCalledWith(
                "p1",
                [
                    expect.objectContaining({ file: scan }),
                    expect.objectContaining({ file: contract }),
                ],
                expect.any(Object),
            ),
        );
        expect(screen.queryByText(/Unsupported file type/)).toBeNull();
    });

    // Counterexample for the failure path: reporting a failure must not
    // block the next attempt, and a successful retry clears the old warning.
    it("lets the user retry after a failed upload and clears the stale warning", async () => {
        state.uploadProjectDocuments
            .mockRejectedValueOnce(new Error("network down"))
            .mockResolvedValueOnce([completed("a", "Alpha.pdf")]);
        await renderWorkspace();
        dropOnExplorer([new File(["a"], "Alpha.pdf")]);
        await findUploadWarning();

        dropOnExplorer([new File(["a"], "Alpha.pdf")]);
        await waitFor(() =>
            expect(state.uploadProjectDocuments).toHaveBeenCalledTimes(2),
        );
        await waitFor(() =>
            expect(screen.queryByText("Some files were not uploaded")).toBeNull(),
        );
    });
});

describe("project chat workspace lifecycle", () => {
    it("marks the selected citation pill active until a regular document view opens", async () => {
        const citation: Citation = {
            type: "citation_data",
            ref: 1,
            doc_id: "doc1",
            document_id: "doc1",
            filename: "Draft.docx",
            page: 1,
            quote: "Relevant language",
        };
        state.getChat.mockResolvedValueOnce({
            chat: {
                id: "c1",
                project_id: "p1",
                title: "Existing chat",
                user_id: "u1",
                created_at: "2026-09-15T00:00:00Z",
            },
            messages: [
                {
                    role: "assistant",
                    content: "Answer",
                    events: [{ type: "content", text: "Answer" }],
                    citations: [citation],
                },
            ],
        });

        window.history.replaceState(null, "", "/projects/p1/assistant/chat/c1");

        await act(async () => {
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage
                        params={Promise.resolve({ id: "p1", chatId: "c1" })}
                    />
                </Suspense>,
            );
        });

        const pill = await screen.findByRole("button", {
            name: "Citation pill 1",
        });
        expect(pill).toHaveAttribute("data-active", "false");
        fireEvent.click(pill);
        await waitFor(() => expect(pill).toHaveAttribute("data-active", "true"));
        await waitFor(() => expect(screen.getByTestId("draft-viewer")).toHaveAttribute("data-quotes", expect.stringContaining("Relevant language")));

        fireEvent.click(pill);
        expect(pill).toHaveAttribute("data-active", "false");
        expect(screen.getByTestId("draft-viewer")).toHaveAttribute("data-quotes", "[]");
        expect(screen.getByTestId("draft-viewer")).toBeVisible();

        fireEvent.click(pill);
        await waitFor(() => expect(pill).toHaveAttribute("data-active", "true"));
        await waitFor(() => expect(screen.getByTestId("draft-viewer")).toHaveAttribute("data-quotes", expect.stringContaining("Relevant language")));

        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        expect(pill).toHaveAttribute("data-active", "false");
    });

    it("hides the composer until the chat and project access both resolve", async () => {
        let resolveChat!: (loaded: {
            chat: Record<string, unknown>;
            messages: Message[];
        }) => void;
        state.getChat.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveChat = resolve;
                }),
        );
        let resolveProject!: (
            project: Awaited<ReturnType<typeof getProject>>,
        ) => void;
        vi.mocked(getProject).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveProject = resolve;
                }),
        );

        window.history.replaceState(null, "", "/projects/p1/assistant/chat/c1");

        await act(async () => {
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage
                        params={Promise.resolve({ id: "p1", chatId: "c1" })}
                    />
                </Suspense>,
            );
        });

        expect(
            screen.queryByRole("button", { name: "Send question" }),
        ).toBeNull();

        await act(async () => {
            resolveChat({
                chat: {
                    id: "c1",
                    project_id: "p1",
                    title: "Existing chat",
                    user_id: "u2",
                    created_at: "2026-09-15T00:00:00Z",
                },
                messages: [],
            });
        });

        // The chat is here but the project role is not, so the composer must
        // stay away rather than guess with the read-only placeholder.
        expect(
            screen.queryByRole("button", { name: "Send question" }),
        ).toBeNull();

        await act(async () => {
            resolveProject({
                id: "p1",
                name: "Matter",
                access_role: "owner",
                user_id: "u1",
                cm_number: null,
                practice: null,
                memory_enabled: false,
                created_at: "2026-09-15T00:00:00Z",
                updated_at: "2026-09-15T00:00:00Z",
                documents: [],
                folders: [],
            });
        });

        await waitFor(() =>
            expect(
                screen.getByRole("button", { name: "Send question" }),
            ).toBeEnabled(),
        );
    });

    it("updates the URL before the first response arrives while preserving the workspace and live stream", async () => {
        let stream!: ReadableStreamDefaultController<Uint8Array>;
        const encoder = new TextEncoder();
        state.streamProjectChat.mockResolvedValue(
            new Response(
                new ReadableStream<Uint8Array>({
                    start(controller) {
                        stream = controller;
                    },
                }),
            ),
        );
        await renderWorkspace();
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        const panel = screen.getByRole("tabpanel", { name: "Draft.docx" });
        const viewer = screen.getByText("Draft viewer");
        fireEvent.click(screen.getByTitle("Collapse explorer"));
        fireEvent.click(screen.getByRole("button", { name: "Send question" }));
        await waitFor(() => expect(state.streamProjectChat).toHaveBeenCalled());
        act(() => {
            stream.enqueue(
                encoder.encode(
                    'data: {"type":"chat_id","chatId":"created-chat"}\n\n',
                ),
            );
        });
        await waitFor(() =>
            expect(
                screen.getByRole("button", { name: "Send question" }),
            ).toHaveAttribute("data-chat-key", "created-chat"),
        );
        expect(screen.queryByText("First answer")).not.toBeInTheDocument();
        await waitFor(() =>
            expect(
                screen.getByRole("button", { name: "Send question" }),
            ).toHaveAttribute("data-chat-model", "gpt-5.6-sol"),
        );
        expect(
            screen.getByRole("button", { name: "Send question" }),
        ).toHaveAttribute("data-chat-reasoning", "xhigh");
        expect(
            screen.getByRole("button", { name: "Send question" }),
        ).toBeDisabled();
        expect(screen.getByText("First question")).toBeVisible();
        expect(screen.getByRole("tabpanel", { name: "Draft.docx" })).toBe(
            panel,
        );
        expect(screen.getByText("Draft viewer")).toBe(viewer);
        expect(screen.getByTitle("Expand explorer")).toBeVisible();
        expect(state.getChat).not.toHaveBeenCalled();
        expect(state.replace).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe(
            "/projects/p1/assistant/chat/created-chat",
        );
        act(() => {
            stream.enqueue(
                encoder.encode(
                    'data: {"type":"content_delta","text":"First answer"}\n\n',
                ),
            );
        });
        await waitFor(() =>
            expect(screen.getByText("First answer")).toBeVisible(),
        );
        expect(
            screen.getByRole("button", { name: "Send question" }),
        ).toBeDisabled();
        act(() => stream.close());
        await waitFor(() =>
            expect(
                screen.getByRole("button", { name: "Send question" }),
            ).not.toBeDisabled(),
        );
        expect(screen.getByRole("tabpanel", { name: "Draft.docx" })).toBe(
            panel,
        );
        expect(state.getChat).not.toHaveBeenCalled();
    });

    it("lists project chats by latest activity after merging both history sources", async () => {
        state.chats = [
            {
                id: "older",
                project_id: "p1",
                title: "Older",
                created_at: "2026-09-10T00:00:00Z",
                updated_at: "2026-09-20T00:00:00Z",
            },
            {
                id: "newer",
                project_id: "p1",
                title: "Newer",
                created_at: "2026-09-14T00:00:00Z",
                updated_at: "2026-09-14T00:00:00Z",
            },
            {
                id: "latest",
                project_id: "p1",
                title: "Stale latest",
                created_at: "2026-09-15T00:00:00Z",
                updated_at: "2026-09-13T00:00:00Z",
            },
        ];
        state.projectChats = [
            {
                id: "latest",
                project_id: "p1",
                title: "Latest",
                created_at: "2026-09-15T00:00:00Z",
                updated_at: "2026-09-15T00:00:00Z",
            },
        ];
        await renderWorkspace();
        // Radix opens on pointerdown, not click.
        fireEvent.pointerDown(
            screen.getByRole("button", { name: "New Chat" }),
            new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        const rows = await screen.findAllByRole("menuitem");
        expect(rows.map((row) => row.textContent)).toEqual([
            expect.stringContaining("Older"),
            expect.stringContaining("Latest"),
            expect.stringContaining("Newer"),
        ]);
        expect(screen.queryByText("Stale latest")).not.toBeInTheDocument();
    });
});

it.each(["Budget.xlsx", "Budget"])(
    "opens direct Excel attachment %s in the IDE document viewer",
    async (filename) => {
        state.attachmentFilename = filename;
        await renderWorkspace();
        fireEvent.click(
            screen.getByRole("button", { name: "Open attached Excel" }),
        );
        const panel = screen.getByRole("tabpanel", { name: filename });
        expect(panel).toContainElement(screen.getByTestId("excel-viewer"));
        expect(screen.getByTestId("excel-viewer")).toHaveAttribute(
            "data-document-id",
            "excel-attachment",
        );
        expect(screen.getByRole("tab", { name: filename })).toHaveAttribute(
            "aria-selected",
            "true",
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Open attached Excel" }),
        );
        expect(screen.getAllByTestId("excel-viewer")).toHaveLength(1);
    },
);

describe("leaving a project chat mid-stream", () => {
    /**
     * A response body that reports whether the page cancelled its reader.
     * Cancelling closes the socket, and the backend reads a closed socket as
     * Stop: it persists a truncated "Cancelled by user." answer.
     */
    function controllableStream() {
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        const state = { cancelled: false };
        const encoder = new TextEncoder();
        const response = new Response(
            new ReadableStream<Uint8Array>({
                start(c) {
                    controller = c;
                },
                cancel() {
                    state.cancelled = true;
                },
            }),
        );
        return {
            response,
            state,
            send: (frame: string) =>
                act(() => controller.enqueue(encoder.encode(frame))),
            close: () => act(() => controller.close()),
        };
    }

    const requestSignal = () =>
        (state.streamProjectChat.mock.calls[0][0] as { signal: AbortSignal })
            .signal;

    beforeEach(() => {
        state.chats = [
            {
                id: "other",
                project_id: "p1",
                title: "Other thread",
                created_at: "2026-09-14T00:00:00Z",
            },
        ];
        state.getChat.mockResolvedValue({
            chat: {
                id: "other",
                title: "Other thread",
                user_id: "u1",
                model: null,
                reasoning_level: null,
            },
            messages: [],
        });
    });

    it("switching to another chat detaches the stream instead of aborting it", async () => {
        const body = controllableStream();
        state.streamProjectChat.mockResolvedValue(body.response);
        await renderWorkspace();
        fireEvent.click(screen.getByRole("button", { name: "Send question" }));
        await waitFor(() => expect(state.streamProjectChat).toHaveBeenCalled());
        await body.send('data: {"type":"chat_id","chatId":"created-chat"}\n\n');
        await body.send(
            'data: {"type":"content_delta","text":"First answer"}\n\n',
        );
        await waitFor(() =>
            expect(screen.getByText("First answer")).toBeVisible(),
        );
        state.chats.push({
            id: "created-chat",
            project_id: "p1",
            title: "Original thread",
            created_at: "2026-09-14T00:00:00Z",
            updated_at: "2026-09-14T00:00:00Z",
        });

        // Radix opens on pointerdown, not click.
        fireEvent.pointerDown(
            screen.getByRole("button", { name: "New Chat" }),
            new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        fireEvent.click(
            (await screen.findAllByRole("menuitem")).find((row) =>
                row.textContent?.includes("Other thread"),
            )!,
        );
        await waitFor(() =>
            expect(window.location.pathname).toBe(
                "/projects/p1/assistant/chat/other",
            ),
        );

        // The thread the user left keeps its request: not aborted, reader not
        // cancelled, so the server finishes and persists the whole answer.
        expect(requestSignal().aborted).toBe(false);
        expect(body.state.cancelled).toBe(false);
        await body.send(
            'data: {"type":"content_delta","text":" and the rest"}\n\n',
        );
        await body.close();
        expect(body.state.cancelled).toBe(false);
        // Radix opens on pointerdown, not click.
        fireEvent.pointerDown(
            screen.getByRole("button", { name: "Other thread" }),
            new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        const completedRow = (await screen.findAllByRole("menuitem")).find(
            (row) => row.textContent?.includes("Original thread"),
        )!;
        await waitFor(() =>
            expect(
                completedRow.querySelector("img[aria-hidden='true']"),
            ).toHaveAttribute(
                "src",
                expect.stringContaining("features/chat-complete"),
            ),
        );
        // ...and nothing from it lands in the thread now on screen.
        expect(screen.queryByText(/and the rest/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Cancelled by user/)).not.toBeInTheDocument();
    });

    it("shows the answer streaming when returning before a detached turn finishes", async () => {
        const body = controllableStream();
        state.streamProjectChat.mockResolvedValue(body.response);
        await renderWorkspace();
        fireEvent.click(screen.getByRole("button", { name: "Send question" }));
        await waitFor(() => expect(state.streamProjectChat).toHaveBeenCalled());
        await body.send(
            'data: {"type":"chat_id","chatId":"created-chat","assistantMessageId":"answer-1"}\n\n',
        );
        await body.send(
            'data: {"type":"content_delta","text":"First answer"}\n\n',
        );
        await screen.findByText("First answer");
        state.chats.push({
            id: "created-chat",
            project_id: "p1",
            title: "Original thread",
            created_at: "2026-09-14T00:00:00Z",
        });
        // Radix opens on pointerdown, not click.
        fireEvent.pointerDown(
            screen.getByRole("button", { name: "New Chat" }),
            new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        fireEvent.click(
            (await screen.findAllByRole("menuitem")).find((row) =>
                row.textContent?.includes("Other thread"),
            )!,
        );
        await waitFor(() =>
            expect(state.getChat).toHaveBeenCalledWith("other"),
        );
        await screen.findByRole("button", { name: "Send question" });
        expect(screen.queryByText(/First answer/)).not.toBeInTheDocument();
        // The answer keeps arriving while nobody is looking at its thread.
        await body.send(
            'data: {"type":"content_delta","text":" continues"}\n\n',
        );

        // What the server holds for that thread right now: the question is
        // stored, the assistant row is hidden until it has content.
        const otherHistory = await state.getChat.mock.results[0].value;
        let finishHistory!: (value: unknown) => void;
        state.getChat.mockImplementation((id: string) =>
            id === "created-chat"
                ? new Promise((resolve) => {
                      finishHistory = resolve;
                  })
                : Promise.resolve(otherHistory),
        );
        // Radix opens on pointerdown, not click.
        fireEvent.pointerDown(
            screen.getByRole("button", { name: "Other thread" }),
            new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        fireEvent.click(
            (await screen.findAllByRole("menuitem")).find((row) =>
                row.textContent?.includes("Original thread"),
            )!,
        );
        await waitFor(() =>
            expect(window.location.pathname).toBe(
                "/projects/p1/assistant/chat/created-chat",
            ),
        );
        // The history is requested at once instead of after the stream ends.
        await waitFor(() =>
            expect(state.getChat).toHaveBeenCalledWith("created-chat"),
        );
        await act(async () =>
            finishHistory({
                chat: {
                    id: "created-chat",
                    title: "New Chat",
                    user_id: "u1",
                    model: null,
                    reasoning_level: null,
                },
                messages: [
                    { id: "u1", role: "user", content: "First question" },
                ],
            }),
        );
        // The transcript shows the stored question once and the answer as far
        // as it has got, with the composer on the page in its streaming state
        // (Stop available, not a "loading" placeholder).
        expect(await screen.findByText("First answer continues")).toBeVisible();
        expect(screen.getAllByText("First question")).toHaveLength(1);
        const send = screen.getByRole("button", { name: "Send question" });
        expect(send).toBeDisabled();
        expect(send).toHaveAttribute("data-chat-loading", "false");
        expect(send).toHaveAttribute("data-can-send", "true");
        // ...and the rest of the answer streams into the returned thread.
        await body.send(
            'data: {"type":"content_delta","text":" and the rest"}\n\n',
        );
        expect(
            await screen.findByText("First answer continues and the rest"),
        ).toBeVisible();
        await body.close();
        await waitFor(() =>
            expect(
                screen.getByRole("button", { name: "Send question" }),
            ).toBeEnabled(),
        );
        expect(
            screen.getByText("First answer continues and the rest"),
        ).toBeVisible();
        expect(screen.getAllByText("First question")).toHaveLength(1);
        expect(requestSignal().aborted).toBe(false);
        expect(body.state.cancelled).toBe(false);
    });
    it("starting a new chat detaches the stream instead of aborting it", async () => {
        const body = controllableStream();
        state.streamProjectChat.mockResolvedValue(body.response);
        await renderWorkspace();
        fireEvent.click(screen.getByRole("button", { name: "Send question" }));
        await waitFor(() => expect(state.streamProjectChat).toHaveBeenCalled());
        await body.send('data: {"type":"chat_id","chatId":"created-chat"}\n\n');
        await body.send(
            'data: {"type":"content_delta","text":"First answer"}\n\n',
        );
        await waitFor(() =>
            expect(screen.getByText("First answer")).toBeVisible(),
        );

        fireEvent.click(screen.getByRole("button", { name: "New chat" }));
        await waitFor(() =>
            expect(window.location.pathname).toBe(
                "/projects/p1/assistant/chat",
            ),
        );

        expect(requestSignal().aborted).toBe(false);
        expect(body.state.cancelled).toBe(false);
        await body.send(
            'data: {"type":"content_delta","text":" and the rest"}\n\n',
        );
        await body.close();
        expect(body.state.cancelled).toBe(false);
        expect(screen.queryByText(/First answer/)).not.toBeInTheDocument();
        expect(screen.queryByText(/and the rest/)).not.toBeInTheDocument();
    });
});

describe("project explorer root drop", () => {
    // Dropping a document on the panel outside the tree moved it to the root
    // optimistically; a failed request left it shown at the root with no
    // word to the user.
    it("puts a document back and says so when the move to the root fails", async () => {
        clearToasts();
        vi.mocked(getProject).mockResolvedValueOnce({
            id: "p1",
            name: "Matter",
            access_role: "owner",
            documents: [{ id: "doc1", filename: "Draft.docx", folder_id: "f1" }],
            folders: [{ id: "f1", name: "Drafts", parent_folder_id: null }],
        } as unknown as Awaited<ReturnType<typeof getProject>>);
        state.moveDocumentToFolder.mockRejectedValue(
            new TypeError("Failed to fetch"),
        );
        await renderWorkspace();
        render(<ToastViewportUI />);
        const explorer = screen.getByRole("button", { name: "Open draft" });
        expect(explorer).toHaveAttribute("data-folder", "f1");

        await act(async () => {
            fireEvent.drop(explorer.parentElement!, {
                dataTransfer: {
                    getData: (type: string) =>
                        type === "application/mike-doc" ? "doc1" : "",
                    files: [],
                    types: ["application/mike-doc"],
                },
            });
        });

        expect(state.moveDocumentToFolder).toHaveBeenCalledWith(
            "p1",
            "doc1",
            null,
        );
        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Couldn't move this document",
        );
        expect(explorer).toHaveAttribute("data-folder", "f1");
        clearToasts();
    });
});

describe("workspace on a phone", () => {
    // Side by side, the explorer, the document and the chat were wider than a
    // 390 px screen and the chat ended up off it. Below md one panel shows,
    // picked from the mobile header; md and up ignore `max-md:` classes.
    let header: HTMLDivElement;
    beforeEach(() => {
        workspaceWidth.mockReturnValue(374);
    });
    afterEach(() => header.remove());

    async function renderOnPhone() {
        header = document.createElement("div");
        document.body.append(header);
        const params = Promise.resolve({ id: "p1" });
        await act(async () => {
            render(
                <PageChromeContext.Provider
                    value={{ mobileActionsContainer: header }}
                >
                    <Suspense fallback="Loading">
                        <ProjectAssistantChatPage params={params} />
                    </Suspense>
                </PageChromeContext.Provider>,
            );
        });
        await waitFor(() =>
            expect(
                screen.getByRole("button", { name: "Send question" }),
            ).toBeEnabled(),
        );
        const switcher = within(header).getByRole("group", {
            name: "Workspace view",
        });
        const panes = {
            chat: () =>
                screen
                    .getByRole("button", { name: "Send question" })
                    .closest('[data-chat-pane="primary"]'),
            explorer: () =>
                screen
                    .getByRole("button", { name: "Open draft" })
                    .closest('[style*="--panel-width"]'),
            document: () =>
                screen.getByRole("region", { name: "Document viewer" }),
        };
        const shown = () =>
            Object.entries(panes)
                .filter(([, pane]) => !pane()!.classList.contains("max-md:hidden"))
                .map(([name]) => name);
        const pressed = () =>
            within(switcher)
                .getAllByRole("button")
                .filter((b) => b.getAttribute("aria-pressed") === "true")
                .map((b) => b.textContent);
        return { header, switcher, shown, pressed };
    }

    it("offers «Resumen» as a fourth view only for a document that has one", async () => {
        const { switcher } = await renderOnPhone();
        const views = () => within(switcher).getAllByRole("button").map((button) => button.textContent);
        fireEvent.click(screen.getByRole("button", { name: "Open attached Excel" }));
        await screen.findByTestId("excel-viewer");
        expect(views()).toEqual(["Chat", "Explorer", "Document"]);

        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        expect(views()).toEqual(["Chat", "Explorer", "Document", "Summary"]);
        // The switcher picks the view here: the viewer's title row holds no second «Documento».
        expect(screen.queryByRole("group", { name: "Document view" })).toBeNull();

        fireEvent.click(within(switcher).getByRole("button", { name: "Summary" }));
        expect(within(switcher).getByRole("button", { name: "Summary" })).toHaveAttribute("aria-pressed", "true");
    });

    it("waits to ask for a new version's summary while another panel is on the screen", async () => {
        const project = (version: string) => ({
            id: "p1", name: "Matter", access_role: "owner", folders: [],
            documents: [{ id: "doc1", filename: "Draft.docx", current_version_id: version }],
        }) as never;
        vi.mocked(getProject).mockResolvedValueOnce(project("v1"));
        const { switcher } = await renderOnPhone();
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        await act(async () => {
            fireEvent.click(within(switcher).getByRole("button", { name: "Summary" }));
        });
        expect(startDocumentSummary).toHaveBeenCalledExactlyOnceWith("doc1", { auto: true, versionId: "v1" });

        fireEvent.click(within(switcher).getByRole("button", { name: "Chat" }));
        const before = vi.mocked(getProject).mock.calls.length;
        vi.mocked(getProject).mockResolvedValueOnce(project("v2"));
        await act(async () => {
            documentVersionChanged({ documentId: "doc1", versionId: "v2", cause: "decision" });
        });
        await waitFor(() => expect(vi.mocked(getProject).mock.calls.length).toBe(before + 1));
        expect(startDocumentSummary).toHaveBeenCalledTimes(1);

        await act(async () => {
            fireEvent.click(within(switcher).getByRole("button", { name: "Summary" }));
        });
        expect(startDocumentSummary).toHaveBeenLastCalledWith("doc1", { auto: true, versionId: "v2" });
    });

    it("shows only the chat at first, with the switcher in the mobile header", async () => {
        const { switcher, shown, pressed } = await renderOnPhone();

        expect(
            within(switcher)
                .getAllByRole("button")
                .map((b) => b.textContent),
        ).toEqual(["Chat", "Explorer", "Document"]);
        expect(pressed()).toEqual(["Chat"]);
        expect(shown()).toEqual(["chat"]);
        // The panels fill the phone's width; the drag handles are desktop only.
        expect(
            screen
                .getByRole("region", { name: "Document viewer" })
                .className,
        ).toContain("md:min-w-(--document-min)");
        expect(screen.getByTitle("Collapse explorer")).toHaveClass(
            "max-md:hidden",
        );
    });

    it("switches the one panel on screen and reports the choice", async () => {
        const { switcher, shown, pressed } = await renderOnPhone();

        fireEvent.click(within(switcher).getByRole("button", { name: "Explorer" }));
        expect(pressed()).toEqual(["Explorer"]);
        expect(shown()).toEqual(["explorer"]);

        fireEvent.click(within(switcher).getByRole("button", { name: "Document" }));
        expect(pressed()).toEqual(["Document"]);
        expect(shown()).toEqual(["document"]);

        fireEvent.click(within(switcher).getByRole("button", { name: "Chat" }));
        expect(shown()).toEqual(["chat"]);
    });

    it("shows a document once it opens and the chat once one is added to it", async () => {
        const { switcher, shown, pressed } = await renderOnPhone();
        fireEvent.click(within(switcher).getByRole("button", { name: "Explorer" }));

        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        expect(pressed()).toEqual(["Document"]);
        expect(shown()).toEqual(["document"]);

        fireEvent.click(within(switcher).getByRole("button", { name: "Explorer" }));
        fireEvent.click(screen.getByRole("button", { name: "Add draft to chat" }));
        expect(pressed()).toEqual(["Chat"]);
        expect(shown()).toEqual(["chat"]);
    });

    it("keeps a collapsed explorer reachable on a phone", async () => {
        const { switcher, shown } = await renderOnPhone();
        fireEvent.click(screen.getByTitle("Collapse explorer"));
        // It stays mounted, so a focused row is not dropped, and the way to
        // expand it is a desktop's only.
        expect(
            screen.getByTitle("Expand explorer").closest(".max-md\\:hidden"),
        ).not.toBeNull();

        fireEvent.click(within(switcher).getByRole("button", { name: "Explorer" }));
        expect(shown()).toEqual(["explorer"]);
        expect(screen.getByRole("button", { name: "Open draft" })).toBeVisible();
    });

    it("folds the explorer away on a desktop", async () => {
        // 1132 is where the explorer no longer folds by itself with the
        // default widths (280 + 420 + 12 + a viewer of 420).
        workspaceWidth.mockReturnValue(1140);
        await renderWorkspace();
        expect(screen.getByRole("button", { name: "Open draft" })).toBeInTheDocument();
        fireEvent.click(screen.getByTitle("Collapse explorer"));
        expect(screen.queryByRole("button", { name: "Open draft" })).toBeNull();
        expect(screen.getByTitle("Expand explorer")).toBeEnabled();
    });
});

describe("workspace where three panels do not fit", () => {
    // From 768 to about 890 px (wider with the sidebar or a side chat open)
    // the explorer, the document and the chat did not fit side by side: the
    // explorer folded away behind a disabled button and could not be reached.
    // There the workspace now shows one panel at a time, as on a phone, from
    // a switcher above the panels.
    let width: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        width = workspaceWidth.mockReturnValue(690);
    });

    const panes = {
        explorer: () =>
            screen
                .queryByRole("button", { name: "Open draft" })
                ?.closest<HTMLElement>('[data-workspace-panel="explorer"]') ??
            null,
        document: () => screen.getByRole("region", { name: "Document viewer" }),
        chat: () =>
            document.querySelector<HTMLElement>('[data-chat-pane="primary"]'),
        sideChat: () =>
            document.querySelector<HTMLElement>('[data-chat-pane="side"]'),
    };
    const shown = () =>
        Object.entries(panes)
            .filter(([, pane]) => {
                const element = pane();
                return element !== null && !element.classList.contains("hidden");
            })
            .map(([name]) => name);
    const switcher = () =>
        screen.getByRole("group", { name: "Workspace view" });
    async function chatMenuItems() {
        const trigger = within(panes.chat()!).getByRole("button", {
            name: "Actions",
        });
        fireEvent.pointerDown(
            trigger,
            new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        fireEvent.click(trigger);
        await screen.findByRole("menuitem", { name: "Memory" });
        return screen.getAllByRole("menuitem").map((item) => item.textContent);
    }
    async function chatMenuItemByName(name: string) {
        await chatMenuItems();
        return screen.getByRole("menuitem", { name });
    }
    async function renderWithSideChat() {
        const params = Promise.resolve({ id: "p1" });
        await act(async () => {
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage params={params} />
                </Suspense>,
            );
        });
        await waitFor(() =>
            expect(
                screen.getAllByRole("button", { name: "Send question" }),
            ).toHaveLength(2),
        );
    }

    it("reaches the explorer, the document and the chat from a switcher at 768 px", async () => {
        await renderWorkspace();

        expect(shown()).toEqual(["chat"]);
        expect(screen.queryByTitle("Expand explorer")).toBeNull();
        expect(panes.chat()).toHaveClass("md:w-full");
        // In the workspace: the phone header is hidden from md up.
        expect(
            screen.getByRole("region", { name: "Document viewer" }).parentElement,
        ).toContainElement(switcher());

        fireEvent.click(within(switcher()).getByRole("button", { name: "Explorer" }));
        expect(shown()).toEqual(["explorer"]);
        expect(panes.explorer()).toHaveClass("md:w-full");

        fireEvent.click(within(switcher()).getByRole("button", { name: "Document" }));
        expect(shown()).toEqual(["document"]);

        fireEvent.click(within(switcher()).getByRole("button", { name: "Chat" }));
        expect(shown()).toEqual(["chat"]);
    });

    it("puts every panel side by side again where they fit", async () => {
        // 1132 is where the explorer no longer folds by itself (M6, with the
        // panels at their default widths).
        width.mockReturnValue(1140);
        await renderWorkspace();

        expect(screen.queryByRole("group", { name: "Workspace view" })).toBeNull();
        expect(shown()).toEqual(["explorer", "document", "chat"]);
        fireEvent.click(screen.getByTitle("Collapse explorer"));
        expect(screen.getByTitle("Expand explorer")).toBeEnabled();
        fireEvent.click(screen.getByTitle("Expand explorer"));
        expect(shown()).toEqual(["explorer", "document", "chat"]);
    });

    // The side chat would open where it cannot be seen.
    it.each([
        ["a phone", 374],
        ["a tablet", 690],
        ["a workspace without room for a second chat", 1000],
    ])("does not offer a side chat on %s", async (_name, px) => {
        width.mockReturnValue(px);
        await renderWorkspace();
        expect(await chatMenuItems()).not.toContain("Open side chat");
    });

    it("offers the side chat where a second chat fits beside the explorer", async () => {
        width.mockReturnValue(1200);
        await renderWorkspace();
        expect(await chatMenuItems()).toContain("Open side chat");
    });

    it("moves focus to the switcher when the focused panel is hidden", async () => {
        await renderWorkspace();
        fireEvent.click(within(switcher()).getByRole("button", { name: "Explorer" }));

        const openDraft = screen.getByRole("button", { name: "Open draft" });
        openDraft.focus();
        fireEvent.click(openDraft);

        expect(shown()).toEqual(["document"]);
        expect(
            within(switcher()).getByRole("button", { name: "Document" }),
        ).toHaveFocus();
    });

    it("moves focus to the switcher once a document tab's menu closes on a hidden panel", async () => {
        state.getDocument.mockResolvedValue({ id: "doc1", filename: "Draft.docx" });
        await renderWorkspace();
        fireEvent.click(within(switcher()).getByRole("button", { name: "Explorer" }));
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        await act(async () => {});
        fireEvent.contextMenu(screen.getByRole("tab", { name: /Draft.docx/ }));

        const addToChat = await screen.findByRole("menuitem", { name: "Add to chat" });
        addToChat.focus();
        fireEvent.click(addToChat);

        expect(shown()).toEqual(["chat"]);
        await waitFor(() =>
            expect(
                within(switcher()).getByRole("button", { name: "Chat" }),
            ).toHaveFocus(),
        );
    });

    it("moves focus to the switcher when the workspace narrows under it", async () => {
        width.mockReturnValue(1140);
        await renderWorkspace();
        screen.getByRole("button", { name: "Open draft" }).focus();

        width.mockReturnValue(690);
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
        });

        expect(shown()).toEqual(["chat"]);
        expect(
            within(switcher()).getByRole("button", { name: "Chat" }),
        ).toHaveFocus();
    });

    // An open side chat at 768-1020 px, or the sidebar open, pushed the last
    // chat past the screen's edge.
    it("closes an open side chat that does not fit, so it is never left hidden", async () => {
        window.history.replaceState(
            null,
            "",
            "/projects/p1/assistant/chat?side=new",
        );
        width.mockReturnValue(1600);
        await renderWithSideChat();
        expect(shown()).toEqual(["explorer", "document", "chat", "sideChat"]);

        // The window narrows: one chat is all that fits beside the others.
        width.mockReturnValue(1000);
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
        });
        await waitFor(() => expect(panes.sideChat()).toBeNull());
        expect(window.location.search).toBe("");
        // 1000px is under the 1132px the explorer needs at its own width beside a
        // readable viewer: it is in its rail, not gone from the layout (M6/W1).
        expect(shown()).toEqual(["document", "chat"]);
    });

    it("keeps what was typed in a side chat that closed for lack of room", async () => {
        window.history.replaceState(
            null,
            "",
            "/projects/p1/assistant/chat?side=new",
        );
        width.mockReturnValue(1200);
        await renderWithSideChat();
        fireEvent.change(screen.getByLabelText("Side chat draft"), {
            target: { value: "Unsent question" },
        });

        width.mockReturnValue(1000);
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
        });
        await waitFor(() => expect(panes.sideChat()).toBeNull());
        expect(screen.queryByLabelText("Side chat draft")).toBeNull();

        width.mockReturnValue(1200);
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
        });
        fireEvent.click(await chatMenuItemByName("Open side chat"));
        expect(await screen.findByLabelText("Side chat draft")).toHaveValue(
            "Unsent question",
        );
    });

    it("closes a side chat from the address that does not fit once it is measured", async () => {
        window.history.replaceState(
            null,
            "",
            "/projects/p1/assistant/chat?side=new",
        );
        width.mockReturnValue(1000);
        const params = Promise.resolve({ id: "p1" });
        await act(async () => {
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage params={params} />
                </Suspense>,
            );
        });
        await waitFor(() => expect(window.location.search).toBe(""));
        expect(panes.sideChat()).toBeNull();
        expect(shown()).toEqual(["document", "chat"]);
    });

    it("shows the side chat beside the others where it fits", async () => {
        window.history.replaceState(
            null,
            "",
            "/projects/p1/assistant/chat?side=new",
        );
        width.mockReturnValue(1600);
        await renderWithSideChat();

        expect(screen.queryByRole("group", { name: "Workspace view" })).toBeNull();
        expect(shown()).toEqual(["explorer", "document", "chat", "sideChat"]);
    });
});

describe("workspace layout: chat in the center, viewer on the right or hidden", () => {
    const KEY = "litt:workspace-layout";
    let width: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        width = workspaceWidth.mockReturnValue(1400);
        state.getDocument.mockResolvedValue({ id: "doc1", filename: "Draft.docx" });
        localStorage.clear();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    const region = () => screen.getByRole("region", { name: "Document viewer" });
    const chatPane = () =>
        document.querySelector<HTMLElement>('[data-chat-pane="primary"]')!;
    const sidePane = () =>
        document.querySelector<HTMLElement>('[data-chat-pane="side"]');
    const explorerPane = () =>
        document.querySelector<HTMLElement>('[data-workspace-panel="explorer"]')!;
    const explorerRail = () =>
        document.querySelector<HTMLElement>('[data-workspace-panel="explorer-rail"]');
    const rail = () =>
        document.querySelector<HTMLElement>('[data-workspace-panel="document-rail"]');
    const swap = (name: string) => within(region()).getByRole("button", { name });
    const hide = () => within(region()).getByRole("button", { name: "Hide viewer" });
    const orderOf = (element: Element | null) =>
        Number(/(?:^|\s)md:order-(\d+)(?:\s|$)/.exec(element?.className ?? "")?.[1] ?? 0);
    /** Left to right as the browser lays them out: CSS order, then DOM order. */
    const screenOrder = () => {
        const panels: Array<[string, Element | null]> = [
            ["explorer", explorerPane()],
            ["document", rail() ?? region()],
            ["chat", chatPane()],
            ["sideChat", sidePane()],
        ];
        return panels
            .filter(([, element]) => element)
            .map(([name, element], index) => ({ name, key: orderOf(element) * 10 + index }))
            .sort((a, b) => a.key - b.key)
            .map(({ name }) => name);
    };
    const openDraft = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Open draft" }));
        await screen.findByTestId("draft-viewer");
    };
    const withSideChat = async () => {
        window.history.replaceState(null, "", "/projects/p1/assistant/chat?side=new");
        width.mockReturnValue(1700);
        await act(async () => {
            render(
                <Suspense fallback="Loading">
                    <ProjectAssistantChatPage params={Promise.resolve({ id: "p1" })} />
                </Suspense>,
            );
        });
        await waitFor(() =>
            expect(screen.getAllByRole("button", { name: "Send question" })).toHaveLength(2),
        );
    };

    it("swaps with CSS order only: the same viewer node, and focus stays on the button", async () => {
        await renderWorkspace();
        await openDraft();
        const viewer = screen.getByTestId("draft-viewer");
        const regionBefore = region();
        const button = swap("Put the chat in the center");
        button.focus();
        expect(screenOrder()).toEqual(["explorer", "document", "chat"]);

        fireEvent.click(button);

        expect(screenOrder()).toEqual(["explorer", "chat", "document"]);
        expect(screen.getByTestId("draft-viewer")).toBe(viewer);
        expect(region()).toBe(regionBefore);
        const after = swap("Put the viewer in the center");
        expect(after).toBe(button);
        expect(after).toHaveFocus();
        expect(after).toHaveAttribute("title", "Put the viewer in the center");
        expect(await screen.findByText("Chat in the center")).toBeInTheDocument();
        expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
            documentPosition: "side",
            documentHidden: false,
        });

        fireEvent.click(after);
        expect(screenOrder()).toEqual(["explorer", "document", "chat"]);
        expect(swap("Put the chat in the center")).toHaveFocus();
        expect(await screen.findByText("Viewer in the center")).toBeInTheDocument();
    });

    it("keeps the chat's width in the center flexible and the viewer's fixed on the right", async () => {
        await renderWorkspace();
        expect(chatPane()).toHaveClass("md:w-(--panel-width)");
        expect(region()).toHaveClass("flex-1");
        fireEvent.click(swap("Put the chat in the center"));
        expect(chatPane()).toHaveClass("flex-1", "md:min-w-(--chat-min)");
        expect(chatPane()).not.toHaveClass("md:w-(--panel-width)");
        expect(region().getAttribute("style")).toContain("--panel-width: 480px");
        expect(region()).not.toHaveClass("flex-1");
    });

    it("hides the viewer into a rail in its place, moving focus there and back", async () => {
        await renderWorkspace();
        await openDraft();
        const viewer = screen.getByTestId("draft-viewer");
        hide().focus();

        fireEvent.click(hide());

        const showButton = within(rail()!).getByRole("button", {
            name: "Show document viewer · 1 open document",
        });
        expect(showButton).toHaveFocus();
        expect(region()).toHaveClass("hidden");
        expect(screen.getByTestId("draft-viewer")).toBe(viewer);
        expect(screenOrder()).toEqual(["explorer", "document", "chat"]);
        expect(chatPane()).toHaveClass("flex-1");
        expect(await screen.findByText("Viewer hidden")).toBeInTheDocument();
        expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
            documentPosition: "center",
            documentHidden: true,
        });

        fireEvent.click(showButton);

        expect(rail()).toBeNull();
        expect(region()).not.toHaveClass("hidden");
        expect(hide()).toHaveFocus();
        expect(await screen.findByText("Viewer shown")).toBeInTheDocument();
    });

    it("names the rail without a count when no document is open", async () => {
        await renderWorkspace();
        fireEvent.click(hide());
        expect(
            within(rail()!).getByRole("button", { name: "Show document viewer" }),
        ).toHaveAttribute("title", "Show document viewer");
    });

    it("keeps the rail on the right with the viewer on the right", async () => {
        await renderWorkspace();
        fireEvent.click(swap("Put the chat in the center"));
        fireEvent.click(hide());
        expect(screenOrder()).toEqual(["explorer", "chat", "document"]);
        expect(rail()).not.toBeNull();
        expect(chatPane()).toHaveClass("flex-1");
    });

    it("shows a hidden viewer when a document opens, without moving focus", async () => {
        await renderWorkspace();
        fireEvent.click(hide());
        expect(rail()).not.toBeNull();
        const open = screen.getByRole("button", { name: "Open draft" });
        open.focus();

        fireEvent.click(open);
        await screen.findByTestId("draft-viewer");

        expect(rail()).toBeNull();
        expect(region()).not.toHaveClass("hidden");
        expect(open).toHaveFocus();
        expect(JSON.parse(localStorage.getItem(KEY)!).documentHidden).toBe(false);
    });

    describe("rails: 42px wide, a 32px button, an icon dark enough to see", () => {
        it("fixes both rails at 42px with a 32 x 32 button and a text-gray-600 icon", async () => {
            await renderWorkspace();
            fireEvent.click(screen.getByTitle("Collapse explorer"));
            fireEvent.click(hide());
            for (const panel of [explorerRail(), rail()]) {
                expect(panel).not.toBeNull();
                expect(panel!.className).toContain("w-[42px]");
                const button = within(panel!).getByRole("button");
                expect(button).toHaveClass("h-8", "w-8");
                expect(button.querySelector("svg")).toHaveClass("text-gray-600");
                expect(button.querySelector("svg")).not.toHaveClass("text-gray-400");
            }
        });
    });

    describe("a window too narrow for the explorer beside a readable viewer (900px)", () => {
        beforeEach(() => { width.mockReturnValue(900); });

        it("folds the explorer to its rail by itself, in A and in B, and says why the rail does not open", async () => {
            await renderWorkspace();
            expect(explorerRail()).not.toBeNull();
            expect(document.querySelector('[data-workspace-panel="explorer"]')).toBeNull();
            const expand = within(explorerRail()!).getByRole("button");
            expect(expand).toHaveAttribute("aria-disabled", "true");
            expect(expand.getAttribute("title")).toMatch(/no room/i);
            fireEvent.click(expand);
            expect(explorerRail()).not.toBeNull();
            fireEvent.click(swap("Put the chat in the center"));
            expect(explorerRail()).not.toBeNull();
        });

        it("opens the explorer again when room returns, without the person asking", async () => {
            await renderWorkspace();
            expect(explorerRail()).not.toBeNull();
            width.mockReturnValue(1400);
            window.dispatchEvent(new Event("resize"));
            await waitFor(() => expect(explorerRail()).toBeNull());
            expect(explorerPane()).toBeInTheDocument();
        });

        it.each([
            ["A (viewer in the centre)", false],
            ["B (chat in the centre)", true],
        ])("%s: narrowing in steps and widening again brings the explorer back at its own width", async (_name, chatInCentre) => {
            width.mockReturnValue(1366);
            await renderWorkspace();
            if (chatInCentre) fireEvent.click(swap("Put the chat in the center"));
            expect(explorerRail()).toBeNull();
            const panelWidth = (panel: string) =>
                document.querySelector<HTMLElement>(`[data-workspace-panel="${panel}"]`)?.style.getPropertyValue("--panel-width");
            const explorerAtStart = panelWidth("explorer");
            // The window narrows in steps, as a drag does: each step squeezes the panels.
            for (const narrow of [1250, 1150, 1100, 1000, 900]) {
                width.mockReturnValue(narrow);
                window.dispatchEvent(new Event("resize"));
            }
            await waitFor(() => expect(explorerRail()).not.toBeNull());
            // ...and widens again: the rail must not outlive the narrow window.
            width.mockReturnValue(1366);
            window.dispatchEvent(new Event("resize"));
            await waitFor(() => expect(explorerRail()).toBeNull());
            expect(explorerPane()).toBeInTheDocument();
            expect(panelWidth("explorer")).toBe(explorerAtStart);
        });

        it("while there is no room the rail's message stays true and a click changes nothing", async () => {
            width.mockReturnValue(1366);
            await renderWorkspace();
            fireEvent.click(swap("Put the chat in the center"));
            width.mockReturnValue(900);
            window.dispatchEvent(new Event("resize"));
            await waitFor(() => expect(explorerRail()).not.toBeNull());
            fireEvent.click(within(explorerRail()!).getByRole("button"));
            expect(explorerRail()).not.toBeNull();
        });

        it("is not remembered as the person's choice", async () => {
            await renderWorkspace();
            expect(explorerRail()).not.toBeNull();
            expect(localStorage.getItem(KEY) ?? "{}").not.toContain("explorer");
        });

        it("does not fold at 1400px", async () => {
            width.mockReturnValue(1400);
            await renderWorkspace();
            expect(explorerRail()).toBeNull();
        });
    });

    describe("keyboard: F6, Shift+F6 and the skip link follow what is on screen", () => {
        const f6 = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: "F6", shiftKey });
        const skipTargets = () => [...document.querySelectorAll("[data-skip-target]")];

        it("cycles explorer, viewer, chat in A and wraps, backwards with Shift", async () => {
            await renderWorkspace();
            await openDraft();
            explorerPane().focus();
            f6();
            expect(region()).toHaveFocus();
            f6();
            expect(chatPane()).toHaveFocus();
            f6();
            expect(explorerPane()).toHaveFocus();
            f6(true);
            expect(chatPane()).toHaveFocus();
        });

        it("cycles explorer, chat, viewer in B, the order they are drawn, though the DOM order is fixed", async () => {
            await renderWorkspace();
            await openDraft();
            fireEvent.click(swap("Put the chat in the center"));
            explorerPane().focus();
            f6();
            expect(chatPane()).toHaveFocus();
            f6();
            expect(region()).toHaveFocus();
            f6();
            expect(explorerPane()).toHaveFocus();
        });

        it("stops at the viewer's rail where the viewer is hidden", async () => {
            await renderWorkspace();
            fireEvent.click(hide());
            explorerPane().focus();
            f6();
            expect(within(rail()!).getByRole("button")).toHaveFocus();
            f6();
            expect(chatPane()).toHaveFocus();
        });

        it("enters the workspace at the first panel from outside it", async () => {
            await renderWorkspace();
            (document.activeElement as HTMLElement | null)?.blur();
            f6();
            expect(explorerPane()).toHaveFocus();
        });

        it("marks one skip target: the viewer in A, the chat in B and when the viewer is hidden", async () => {
            await renderWorkspace();
            await openDraft();
            expect(skipTargets()).toEqual([region()]);
            fireEvent.click(swap("Put the chat in the center"));
            expect(skipTargets()).toEqual([chatPane()]);
            fireEvent.click(swap("Put the viewer in the center"));
            fireEvent.click(hide());
            expect(skipTargets()).toEqual([chatPane()]);
        });
    });

    describe("from a citation", () => {
        const citation: Citation = {
            type: "citation_data",
            ref: 1,
            doc_id: "doc1",
            document_id: "doc1",
            filename: "Draft.docx",
            page: 1,
            quote: "Relevant language",
        };
        async function renderWithCitation() {
            state.getChat.mockResolvedValueOnce({
                chat: { id: "c1", project_id: "p1", title: "Chat", user_id: "u1", created_at: "2026-09-15T00:00:00Z" },
                messages: [
                    {
                        role: "assistant",
                        content: "Answer",
                        events: [{ type: "content", text: "Answer" }],
                        citations: [citation],
                    },
                ],
            });
            window.history.replaceState(null, "", "/projects/p1/assistant/chat/c1");
            await act(async () => {
                render(
                    <Suspense fallback="Loading">
                        <ProjectAssistantChatPage params={Promise.resolve({ id: "p1", chatId: "c1" })} />
                    </Suspense>,
                );
            });
            return screen.findByRole("button", { name: "Citation pill 1" });
        }

        it("shows the hidden viewer for a citation that opens, and focus goes to the viewer's tab, never to the body", async () => {
            const pill = await renderWithCitation();
            fireEvent.click(hide());
            pill.focus();
            fireEvent.click(pill);
            await screen.findByTestId("draft-viewer");
            expect(rail()).toBeNull();
            expect(region()).not.toHaveClass("hidden");
            await waitFor(() => expect(document.activeElement).not.toBe(document.body));
            expect(region().contains(document.activeElement)).toBe(true);
            expect(document.activeElement).toHaveAttribute("role", "tab");
        });

        it("leaves focus on the pill when the viewer was already showing", async () => {
            const pill = await renderWithCitation();
            pill.focus();
            fireEvent.click(pill);
            await screen.findByTestId("draft-viewer");
            expect(pill).toHaveFocus();
        });

        it("keeps the viewer hidden and warns when the citation fails", async () => {
            const pill = await renderWithCitation();
            fireEvent.click(hide());
            vi.mocked(listDocumentVersions).mockRejectedValueOnce(new Error("boom"));
            fireEvent.click(pill);
            expect(
                await screen.findByText("This document could not be opened. Please try again."),
            ).toBeInTheDocument();
            expect(rail()).not.toBeNull();
            expect(region()).toHaveClass("hidden");
        });
    });

    describe("what a person saved", () => {
        it("restores the viewer on the right and hidden", async () => {
            localStorage.setItem(KEY, JSON.stringify({ documentPosition: "side", documentHidden: true }));
            await renderWorkspace();
            expect(screenOrder()).toEqual(["explorer", "chat", "document"]);
            expect(rail()).not.toBeNull();
            expect(region()).toHaveClass("hidden");
        });

        it.each([
            ["invalid JSON", "{nope"],
            ["an unknown position", '{"documentPosition":"left","documentHidden":true}'],
        ])("falls back to the viewer in the center, shown, for %s", async (_name, saved) => {
            localStorage.setItem(KEY, saved);
            await renderWorkspace();
            expect(screenOrder()).toEqual(["explorer", "document", "chat"]);
            expect(rail()).toBeNull();
        });

        it("falls back, and keeps working for the session, when storage throws", async () => {
            const getItem = Storage.prototype.getItem;
            vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
                if (key === KEY) throw new DOMException("blocked", "SecurityError");
                return getItem.call(this, key);
            });
            const setItem = Storage.prototype.setItem;
            vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
                if (key === KEY) throw new DOMException("blocked", "SecurityError");
                return setItem.call(this, key, value);
            });
            await renderWorkspace();
            expect(screenOrder()).toEqual(["explorer", "document", "chat"]);
            fireEvent.click(swap("Put the chat in the center"));
            expect(screenOrder()).toEqual(["explorer", "chat", "document"]);
        });
    });

    describe("«Editar en el IDE»", () => {
        it("opens the document of the link with the editing toolbar on, and takes the link off the URL", async () => {
            state.getDocument.mockResolvedValue({ id: "doc1", can_edit: true });
            window.history.replaceState(null, "", "/projects/p1/assistant/chat?doc=doc1&editar=1");
            await renderWorkspace();
            await waitFor(() => expect(screen.getByTestId("draft-viewer")).toHaveAttribute("data-toolbar", "true"));
            expect(window.location.search).toBe("");
        });

        it("says so, and opens nothing, for a document that is not in this matter", async () => {
            window.history.replaceState(null, "", "/projects/p1/assistant/chat?doc=elsewhere&editar=1");
            await renderWorkspace();
            expect(await screen.findByText("This document is no longer available.")).toBeInTheDocument();
            expect(screen.queryByTestId("draft-viewer")).toBeNull();
        });

        it("turns the editor on for an editor of the matter who did not upload the file", async () => {
            vi.mocked(getProject).mockResolvedValueOnce({ id: "p1", name: "Matter", access_role: "editor", documents: [{ id: "doc1", filename: "Draft.docx" }], folders: [] } as unknown as Awaited<ReturnType<typeof getProject>>);
            state.getDocument.mockResolvedValue({ id: "doc1", can_edit: false });
            window.history.replaceState(null, "", "/projects/p1/assistant/chat?doc=doc1&editar=1");
            await renderWorkspace();
            await waitFor(() => expect(screen.getByTestId("draft-viewer")).toHaveAttribute("data-toolbar", "true"));
        });

        it("leaves the editor off for someone who may only read the matter", async () => {
            vi.mocked(getProject).mockResolvedValueOnce({ id: "p1", name: "Matter", access_role: "viewer", documents: [{ id: "doc1", filename: "Draft.docx" }], folders: [] } as unknown as Awaited<ReturnType<typeof getProject>>);
            state.getDocument.mockResolvedValue({ id: "doc1", can_edit: false });
            window.history.replaceState(null, "", "/projects/p1/assistant/chat?doc=doc1&editar=1");
            await renderWorkspace(false);
            expect(await screen.findByTestId("draft-viewer")).toHaveAttribute("data-toolbar", "false");
        });
    });

    describe("one panel at a time", () => {
        beforeEach(() => {
            width.mockReturnValue(690);
        });

        it("ignores the order and the hiding, and hides the buttons, keeping the preference", async () => {
            localStorage.setItem(KEY, JSON.stringify({ documentPosition: "side", documentHidden: true }));
            await renderWorkspace();
            const switcher = screen.getByRole("group", { name: "Workspace view" });

            for (const element of [explorerPane(), region(), chatPane()]) {
                expect(element.className).not.toMatch(/order-/);
            }
            expect(region()).not.toHaveClass("md:hidden");
            for (const name of ["Put the viewer in the center", "Hide viewer"]) {
                expect(within(region()).getByRole("button", { name })).toHaveClass(
                    "hidden",
                    "max-md:hidden",
                );
            }
            fireEvent.click(within(switcher).getByRole("button", { name: "Document" }));
            expect(region()).not.toHaveClass("hidden");
            expect(region()).toHaveClass("md:w-full");
            expect(rail()).toHaveClass("hidden");
            // The preference is untouched.
            expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
                documentPosition: "side",
                documentHidden: true,
            });
        });

        it("moves focus to the switcher when the window narrows over a layout button", async () => {
            width.mockReturnValue(1400);
            await renderWorkspace();
            hide().focus();
            expect(hide()).toHaveFocus();
            width.mockReturnValue(690);
            await act(async () => {
                window.dispatchEvent(new Event("resize"));
            });
            expect(
                within(screen.getByRole("group", { name: "Workspace view" })).getByRole("button", { name: "Chat" }),
            ).toHaveFocus();
        });
    });

    describe("dividers", () => {
        const drag = (divider: Element, dx: number) => {
            fireEvent.mouseDown(divider.firstElementChild!, { clientX: 100 });
            fireEvent.mouseMove(window, { clientX: 100 + dx });
            fireEvent.mouseUp(window);
        };
        const dividers = () =>
            Array.from(workspaceDividers());
        function workspaceDividers() {
            return explorerPane().parentElement!.querySelectorAll(":scope > div.z-10");
        }
        const px = (element: Element | null) =>
            Number(/--panel-width: (\d+)px/.exec(element?.getAttribute("style") ?? "")?.[1]);

        it("drags the chat's width with the viewer in the center", async () => {
            await renderWorkspace();
            const divider = dividers()[1];
            drag(divider, -40);
            expect(px(chatPane())).toBe(460);
        });

        it("drags the viewer's width with the chat in the center", async () => {
            await renderWorkspace();
            fireEvent.click(swap("Put the chat in the center"));
            const divider = dividers()[1];
            drag(divider, -40);
            expect(px(region())).toBe(520);
            expect(px(chatPane())).toBe(420);
        });

        it("drags only the side chat in the split when the chat is in the center", async () => {
            await withSideChat();
            fireEvent.click(swap("Put the chat in the center"));
            expect(screenOrder()).toEqual(["explorer", "chat", "sideChat", "document"]);
            const split = dividers()[2];
            const before = px(chatPane());
            drag(split, 30);
            expect(px(sidePane())).toBe(390);
            expect(px(chatPane())).toBe(before);
        });

        it("still trades width between the chats with the viewer in the center", async () => {
            await withSideChat();
            const split = dividers()[2];
            drag(split, 30);
            expect(px(chatPane())).toBe(450);
            expect(px(sidePane())).toBe(390);
        });
    });

    describe("corners follow the position on screen", () => {
        const FIRST = ["md:rounded-l-2xl", "md:rounded-r-lg"];
        const MIDDLE = ["md:rounded-lg"];
        const LAST = ["md:rounded-l-lg", "md:rounded-r-2xl"];

        it("A: explorer, viewer, chat", async () => {
            await renderWorkspace();
            expect(explorerPane()).toHaveClass(...FIRST);
            expect(region()).toHaveClass(...MIDDLE);
            expect(chatPane()).toHaveClass(...LAST);
        });

        it("B: explorer, chat, viewer", async () => {
            await renderWorkspace();
            fireEvent.click(swap("Put the chat in the center"));
            expect(explorerPane()).toHaveClass(...FIRST);
            expect(chatPane()).toHaveClass(...MIDDLE);
            expect(region()).toHaveClass(...LAST);
        });

        it("A hidden: the chat is last and the rail is in the middle", async () => {
            await renderWorkspace();
            fireEvent.click(hide());
            expect(rail()).toHaveClass(...MIDDLE);
            expect(chatPane()).toHaveClass(...LAST);
        });

        it("B hidden: the rail is last", async () => {
            await renderWorkspace();
            fireEvent.click(swap("Put the chat in the center"));
            fireEvent.click(hide());
            expect(chatPane()).toHaveClass(...MIDDLE);
            expect(rail()).toHaveClass(...LAST);
        });

        it("a folded explorer's rail is first, whatever the viewer does", async () => {
            await renderWorkspace();
            fireEvent.click(screen.getByTitle("Collapse explorer"));
            expect(explorerRail()).toHaveClass(...FIRST);
        });

        it("A with a side chat: the side chat is last", async () => {
            await withSideChat();
            expect(chatPane()).toHaveClass(...MIDDLE);
            expect(sidePane()).toHaveClass(...LAST);
        });

        it("B with a side chat: both chats in the middle, the viewer last", async () => {
            await withSideChat();
            fireEvent.click(swap("Put the chat in the center"));
            expect(chatPane()).toHaveClass(...MIDDLE);
            expect(sidePane()).toHaveClass(...MIDDLE);
            expect(region()).toHaveClass(...LAST);
        });

        it("A hidden with a side chat: the side chat is last", async () => {
            await withSideChat();
            fireEvent.click(hide());
            expect(chatPane()).toHaveClass(...MIDDLE);
            expect(sidePane()).toHaveClass(...LAST);
        });

        it("B hidden with a side chat: the rail is last", async () => {
            await withSideChat();
            fireEvent.click(swap("Put the chat in the center"));
            fireEvent.click(hide());
            expect(sidePane()).toHaveClass(...MIDDLE);
            expect(rail()).toHaveClass(...LAST);
        });
    });
});
