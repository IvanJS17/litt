import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "../shared/types";
import { UseWorkflowModal } from "./UseWorkflowModal";

const mocks = vi.hoisted(() => ({
    saveChat: vi.fn(),
    setNewChatMessages: vi.fn(),
    push: vi.fn(),
    orgId: undefined as string | undefined,
    firm: { settings: null, failed: false } as {
        settings: { effective_tabular_model: string | null } | null;
        failed: boolean;
    },
}));

vi.mock("@/app/contexts/WorkspaceContext", () => ({
    useDocumentWorkspace: () => mocks.orgId,
    useWorkspaceOrgId: () => mocks.orgId,
}));
vi.mock("@/app/hooks/useWorkspaceIdentity", () => ({ useWorkspaceIdentity: () => "identity" }));
vi.mock("@/app/hooks/useFirmModelDefaults", () => ({ useFirmModelDefaults: () => mocks.firm }));
vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({ profile: { tabularModel: "personal-model" }, loading: false }),
}));
vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    useChatHistoryContext: () => ({ saveChat: mocks.saveChat, setNewChatMessages: mocks.setNewChatMessages }),
}));
vi.mock("@/app/hooks/useModelApiKeys", () => ({ useModelApiKeys: () => null }));
vi.mock("@/app/hooks/useModelRouterSelections", () => ({ useModelRouterSelections: () => ({}) }));
vi.mock("@/app/hooks/useConfiguredModels", () => ({ useConfiguredModels: () => [] }));
vi.mock("@mike/client", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mike/client")>()),
    isRouterModelSelected: () => true,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    listWorkflows: vi.fn().mockResolvedValue([]),
    createTabularReview: vi.fn(),
}));
vi.mock("../shared/useDirectoryData", () => ({
    useDirectoryData: () => ({
        loading: false,
        projects: [],
        loadProjectLevel: vi.fn(),
        loadedProjectLevels: new Set(),
        loadingProjectLevels: new Set(),
        projectDocumentsHasMoreByLevel: {},
        loadMoreProjectDocuments: vi.fn(),
    }),
}));
vi.mock("../shared/FileDirectory", () => ({ FileDirectory: () => null }));
vi.mock("./WorkflowPickerContent", () => ({ WorkflowPickerContent: () => null }));
vi.mock("../assistant/ModelToggle", () => ({
    ModelToggle: ({ value }: { value: string }) => <div data-testid="model">{value}</div>,
}));

function tabularWorkflow(orgId: string | null): Workflow {
    return {
        id: "wf-1",
        org_id: orgId,
        metadata: { title: "Review", type: "tabular" },
    } as unknown as Workflow;
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveChat.mockResolvedValue("chat-9");
    mocks.orgId = undefined;
    mocks.firm = { settings: null, failed: false };
});

describe("UseWorkflowModal tabular model preselection", () => {
    it("preselects the firm's effective model in a firm's space", async () => {
        mocks.orgId = "org-1";
        mocks.firm = { settings: { effective_tabular_model: "firm-model" }, failed: false };
        render(<UseWorkflowModal workflow={tabularWorkflow("org-1")} onClose={vi.fn()} skipSelect />);
        await waitFor(() => expect(screen.getByTestId("model")).toHaveTextContent("firm-model"));
    });

    it("preselects the person's own model in the personal space", async () => {
        render(<UseWorkflowModal workflow={tabularWorkflow(null)} onClose={vi.fn()} skipSelect />);
        await waitFor(() => expect(screen.getByTestId("model")).toHaveTextContent("personal-model"));
    });
});

function assistantWorkflow(): Workflow {
    return {
        id: "wf-2",
        org_id: null,
        metadata: { title: "Carta de rescisión", type: "assistant" },
    } as unknown as Workflow;
}

// «Iniciar chat» hands the first message to the chat page, which sends it. It
// goes the way the composer's send goes where a position is owed («Mientras LiTT
// trabaja»): the question first, the position in the card while LiTT works. A
// message with no position and no `attempt_later` made the server answer 400
// training_attempt_required, shown as a red error with «Contact support».
describe("UseWorkflowModal starting a chat", () => {
    it("hands over the workflow's message to be held for the position, with the workflow named", async () => {
        render(<UseWorkflowModal workflow={assistantWorkflow()} onClose={vi.fn()} skipSelect />);
        fireEvent.click(await screen.findByRole("button", { name: "Next" }));
        fireEvent.click(await screen.findByRole("button", { name: "Start Chat" }));
        await waitFor(() => expect(mocks.setNewChatMessages).toHaveBeenCalledTimes(1));
        const [[messages]] = mocks.setNewChatMessages.mock.calls;
        expect(messages).toEqual([
            expect.objectContaining({
                role: "user",
                content: "implement workflow",
                workflow: { id: "wf-2", title: "Carta de rescisión" },
                attempt_later: true,
            }),
        ]);
        expect(messages[0]).not.toHaveProperty("attempt");
        expect(mocks.push).toHaveBeenCalledWith("/assistant/chat/chat-9");
    });
});
