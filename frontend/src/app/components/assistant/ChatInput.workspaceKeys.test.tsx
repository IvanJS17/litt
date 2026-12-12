import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { API_KEY_PROVIDERS, apiKeyStateFromStatus } from "@/app/lib/apiKeyState";
import type { ApiKeyStatus } from "@/app/lib/mikeApi";
import { ChatInput } from "./ChatInput";

const getChatCredentialOptions = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/mikeApi", () => ({
    getChatCredentialOptions,
    listWorkflows: vi.fn(async () => []),
    uploadProjectDocument: vi.fn(),
    uploadStandaloneDocument: vi.fn(),
}));

vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: vi.fn(),
}));
vi.mock("@/app/hooks/useConfiguredModels", () => ({
    useConfiguredModels: () => [],
}));

vi.mock("@/app/lib/modelAvailability", () => ({
    getModelProvider: vi.fn(),
    isModelAvailable: vi.fn(() => true),
}));

// The real module is kept for its constants — useSelectedModel imports
// ALLOWED_MODEL_IDS/DEFAULT_MODEL_ID/canonicalModelId from it, and this test
// exercises the real hook.
const seen = vi.hoisted(() => ({ apiKeys: [] as unknown[] }));
vi.mock("./ModelToggle", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./ModelToggle")>()),
    ModelToggle: ({ apiKeys }: { apiKeys?: unknown }) => {
        seen.apiKeys.push(apiKeys);
        return null;
    },
}));

const workspace = vi.hoisted(() => ({ id: "personal" as string, orgApiKeys: null as { effective: unknown } | null }));
vi.mock("@/app/contexts/WorkspaceContext", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/contexts/WorkspaceContext")>()),
    useWorkspace: () => ({ workspaceId: workspace.id, orgApiKeys: workspace.orgApiKeys, accountId: "acct-1" }),
    useWorkspaceOrgId: () => (workspace.id === "personal" ? null : workspace.id),
}));


vi.mock("./AddDocButton", () => ({ AddDocButton: () => null }));
vi.mock("./UploadOverlay", () => ({ UploadOverlay: () => null }));
vi.mock("../shared/FileTypeIcon", () => ({ FileTypeIcon: () => null }));
vi.mock("../modals/AddDocumentsModal", () => ({
    AddDocumentsModal: () => null,
}));
vi.mock("./AssistantWorkflowModal", () => ({
    AssistantWorkflowModal: () => null,
}));
vi.mock("../popups/ApiKeyMissingPopup", () => ({
    ApiKeyMissingPopup: () => null,
}));

const status = (overrides: Partial<ApiKeyStatus>): ApiKeyStatus =>
    ({ ...Object.fromEntries(API_KEY_PROVIDERS.map((p) => [p, false])), ...overrides }) as ApiKeyStatus;
const PERSONAL = apiKeyStateFromStatus(status({ claude: true, sources: { claude: "user" } }));
const ORG = status({ openai: true, sources: { openai: "org" } });

class ResizeObserverMock {
    observe() {}
    disconnect() {}
}

// 570-W3: switching the workspace re-reads the keys the composer judges models against.
describe("ChatInput judges models against the keys of the workspace it is in", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("ResizeObserver", ResizeObserverMock);
        seen.apiKeys.length = 0;
        workspace.id = "personal";
        workspace.orgApiKeys = null;
        getChatCredentialOptions.mockResolvedValue({ provider: "openai", options: [], default: null });
        vi.mocked(useUserProfile).mockReturnValue({
            profile: { openRouterModels: [], vercelModels: [], openCodeGoModels: [], lastSelectedChatModel: null, lastSelectedReasoningLevel: "high", apiKeys: PERSONAL },
            loading: false,
            apiKeysDegraded: false,
            persistChatModelSelection: vi.fn(async () => true),
            persistChatReasoningSelection: vi.fn(async () => true),
        } as unknown as ReturnType<typeof useUserProfile>);
    });

    it("personal keys first, the firm's once its keys arrive, unknown (never the personal ones) while they load", async () => {
        const ui = () => <ChatInput chatKey="chat-1" chatModel="gpt-6-luna" chatReasoningLevel="high" onSubmit={vi.fn()} onCancel={vi.fn()} isLoading={false} />;
        const { rerender } = render(ui());
        await waitFor(() => expect(seen.apiKeys.length).toBeGreaterThan(0));
        expect(seen.apiKeys.at(-1)).toBe(PERSONAL);

        workspace.id = "org-1"; // the person switches to a firm: its keys have not arrived
        rerender(ui());
        expect(seen.apiKeys.at(-1)).toBeUndefined();

        workspace.orgApiKeys = { effective: ORG }; // and then they do
        rerender(ui());
        const keys = seen.apiKeys.at(-1) as ReturnType<typeof apiKeyStateFromStatus>;
        expect(keys.openai).toMatchObject({ configured: true, source: "org" });
        expect(keys.claude.configured).toBe(false);

        workspace.id = "personal"; // and back
        workspace.orgApiKeys = null;
        rerender(ui());
        expect(seen.apiKeys.at(-1)).toBe(PERSONAL);
    });
});
