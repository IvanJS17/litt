import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "../shared/types";
import { UseWorkflowModal } from "./UseWorkflowModal";

const mocks = vi.hoisted(() => ({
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
    useChatHistoryContext: () => ({ saveChat: vi.fn(), setNewChatMessages: vi.fn() }),
}));
vi.mock("@/app/hooks/useModelApiKeys", () => ({ useModelApiKeys: () => null }));
vi.mock("@/app/hooks/useModelRouterSelections", () => ({ useModelRouterSelections: () => ({}) }));
vi.mock("@/app/hooks/useConfiguredModels", () => ({ useConfiguredModels: () => [] }));
vi.mock("@mike/client", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mike/client")>()),
    isRouterModelSelected: () => true,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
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
