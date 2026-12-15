import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY_PROVIDERS } from "@/app/lib/apiKeyState";
import OnboardingModelsPage from "./page";

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    replace: vi.fn(),
    completeOnboarding: vi.fn(),
    updateApiKey: vi.fn(),
    updateApiKeyEnabled: vi.fn(),
    listOrgs: vi.fn(),
    getOrgApiKeys: vi.fn(),
    managed: false,
    apiKeys: {} as Record<string, { configured: boolean; enabled?: boolean; source: string | null }>,
}));

vi.mock("next/navigation", () => ({ useRouter: () => mocks, usePathname: () => "/onboarding/models" }));
vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({ user: { id: "user-1" }, authLoading: false }),
}));
vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({
        profile: { personalWorkspaceDisabled: mocks.managed, onboardingComplete: false, apiKeys: mocks.apiKeys, apiKeySettings: {} },
        loading: false,
        completeOnboarding: mocks.completeOnboarding,
        updateApiKey: mocks.updateApiKey,
        updateApiKeyEnabled: mocks.updateApiKeyEnabled,
    }),
}));
vi.mock("@/app/lib/mikeApi", async (original) => ({
    ...await original<typeof import("@/app/lib/mikeApi")>(),
    listOrgs: mocks.listOrgs,
    getOrgApiKeys: mocks.getOrgApiKeys,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
    MfaVerificationPopup: () => null,
    needsMfaVerification: vi.fn().mockResolvedValue(false),
}));
vi.mock("@/app/components/settings/RouterSettingsSection", () => ({
    RouterSettingsSection: () => null,
}));
vi.mock("@/app/components/site-logo", () => ({ SiteLogo: () => <div>Mike</div> }));

function noKeys() {
    return Object.fromEntries(
        API_KEY_PROVIDERS.map((provider) => [provider, { configured: false, source: null }]),
    );
}

const DEFAULT_COPY = /Add an API key for at least one provider/;

describe("OnboardingModelsPage", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.localStorage.clear();
        mocks.apiKeys = noKeys();
        mocks.managed = false;
        mocks.completeOnboarding.mockResolvedValue(true);
        mocks.updateApiKey.mockResolvedValue(true);
        mocks.listOrgs.mockResolvedValue([]);
        mocks.getOrgApiKeys.mockResolvedValue({ effective: {} });
    });

    it("offers every provider and finishes onboarding without a key", async () => {
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        expect(screen.getByText("Step 3 of 3")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Skip" })).not.toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Connect a model" })).toBeVisible();
        expect(screen.getByText(DEFAULT_COPY)).toBeVisible();
        // Nothing is saved yet, so there is no Saved list to show.
        expect(screen.queryByRole("region", { name: "Saved Providers" })).not.toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "Available Providers" })).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Add a provider Choose a provider" }));
        expect(within(screen.getByRole("menu")).getAllByRole("menuitem")).toHaveLength(13);
        await user.keyboard("{Escape}");

        const finish = screen.getByRole("button", { name: "Finish" });
        expect(finish).toBeEnabled();
        await user.click(finish);
        expect(mocks.completeOnboarding).toHaveBeenCalledExactlyOnceWith();
        expect(mocks.replace).toHaveBeenCalledWith("/assistant");
        expect(mocks.listOrgs).not.toHaveBeenCalled();
    });

    it("tells a firm-managed account nothing about a Personal workspace or keys of its own", () => {
        mocks.managed = true;
        render(<OnboardingModelsPage />);
        expect(screen.queryByText(DEFAULT_COPY)).toBeNull();
        expect(screen.queryByRole("button", { name: /^Add a provider/ })).toBeNull();
        expect(screen.getByRole("button", { name: "Finish" })).toBeEnabled();
    });

    it("saves a key through the same provider dialog as settings", async () => {
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        await user.click(screen.getByRole("button", { name: "Add a provider Choose a provider" }));
        await user.click(screen.getByRole("menuitem", { name: "OpenAI" }));
        const dialog = await screen.findByRole("dialog", { name: "OpenAI" });
        await user.type(within(dialog).getByLabelText("OpenAI API Key"), "sk-test");
        await user.click(within(dialog).getByRole("button", { name: "Save" }));
        expect(mocks.updateApiKey).toHaveBeenCalledWith("openai", "sk-test", undefined);
        expect(mocks.completeOnboarding).not.toHaveBeenCalled();
    });

    it("reports a saved key, lists its provider under Saved and leaves it out of the menu", async () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        expect(screen.getByText(/Your key is saved/)).toBeVisible();
        const saved = screen.getByRole("region", { name: "Saved Providers" });
        expect(within(saved).getByRole("switch", { name: "Use OpenAI" })).toBeChecked();

        await user.click(screen.getByRole("button", { name: "Add another provider Choose a provider" }));
        const menu = screen.getByRole("menu");
        expect(within(menu).getAllByRole("menuitem")).toHaveLength(12);
        expect(within(menu).queryByRole("menuitem", { name: "OpenAI" })).not.toBeInTheDocument();
    });

    it("opens a saved provider's dialog from its row, with its switch", async () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        await user.click(screen.getByRole("button", { name: "OpenAI Change key" }));
        const dialog = await screen.findByRole("dialog", { name: "OpenAI" });
        expect(within(dialog).getByRole("switch", { name: "Use OpenAI" })).toBeChecked();
        expect(within(dialog).getByRole("button", { name: "Clear" })).toBeEnabled();
    });

    it("switches a saved provider off from its row", async () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        mocks.updateApiKeyEnabled.mockResolvedValue(true);
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        await user.click(screen.getByRole("switch", { name: "Use OpenAI" }));
        expect(mocks.updateApiKeyEnabled).toHaveBeenCalledExactlyOnceWith("openai", false);
        // The switch is its own control: it does not open the dialog.
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("keeps the whole step in one narrow card, with no card inside it and no wide width", () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        render(<OnboardingModelsPage />);
        const card = screen
            .getByRole("heading", { name: "Connect a model" })
            .closest<HTMLElement>(".liquid-glass-flat")!;
        // The Back button is glass too; no other surface sits in the card.
        expect(card.querySelectorAll(".liquid-glass-flat:not(button)")).toHaveLength(0);
        expect(card).toContainElement(screen.getByRole("region", { name: "Saved Providers" }));
        expect(card).toContainElement(screen.getByRole("button", { name: "Add another provider Choose a provider" }));
        expect(card).toContainElement(screen.getByRole("button", { name: "Finish" }));
        // The narrow card every other step uses; the page no longer asks for width="wide".
        expect(card.parentElement).toHaveClass("max-w-md");
        expect(card.parentElement).not.toHaveClass("max-w-2xl");
    });

    it("says so in place of the field once every provider has a key", () => {
        for (const provider of API_KEY_PROVIDERS) {
            mocks.apiKeys[provider] = { configured: true, enabled: true, source: "user" };
        }
        render(<OnboardingModelsPage />);
        expect(screen.getByText("Every provider has a key saved.")).toBeVisible();
        expect(screen.queryByRole("button", { name: /^Add (a|another) provider/ })).not.toBeInTheDocument();
        expect(screen.getAllByRole("switch")).toHaveLength(13);
    });

    it("says when the deployment already provides models", () => {
        mocks.apiKeys.claude = { configured: true, enabled: true, source: "env" };
        render(<OnboardingModelsPage />);
        expect(screen.getByText(/This deployment already provides models/)).toBeVisible();
        // An environment key is not the person's own: nothing is Saved yet.
        expect(screen.queryByRole("region", { name: "Saved Providers" })).not.toBeInTheDocument();
    });

    it("says the firm already gives the models, and lets the person skip their own keys", async () => {
        window.localStorage.setItem("mike.activeWorkspace.user-1", "org-1");
        mocks.listOrgs.mockResolvedValue([{ id: "org-1", name: "Example LLP", role: "member" }]);
        mocks.getOrgApiKeys.mockResolvedValue({
            effective: { claude: true, sources: { claude: "org" } },
            allow_personal_keys: { ai: true, web_search: true, scan: true },
        });
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        expect(await screen.findByText(/Example LLP already gives you models; you can add your own if you like/)).toBeVisible();
        expect(mocks.getOrgApiKeys).toHaveBeenCalledWith("org-1");
        expect(screen.getByRole("heading", { name: "Your own AI keys (optional)" })).toBeVisible();
        expect(screen.getByText("Step 3 of 3")).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Skip" }));
        expect(mocks.completeOnboarding).toHaveBeenCalledOnce();
        expect(mocks.replace).toHaveBeenCalledWith("/assistant");
        // The firm joined stays the workspace the app opens in.
        expect(window.localStorage.getItem("mike.activeWorkspace.user-1")).toBe("org-1");
    });

    it("says plainly when the joined firm has no models yet, and does not offer to skip", async () => {
        window.localStorage.setItem("mike.activeWorkspace.user-1", "org-1");
        mocks.listOrgs.mockResolvedValue([{ id: "org-1", name: "Example LLP", role: "member" }]);
        mocks.getOrgApiKeys.mockResolvedValue({ effective: { claude: false } });
        render(<OnboardingModelsPage />);
        expect(await screen.findByText(/Example LLP has no models set up yet/)).toBeVisible();
        expect(screen.getByRole("heading", { name: "Connect a model" })).toBeVisible();
        expect(screen.queryByRole("button", { name: "Skip" })).not.toBeInTheDocument();
    });

    it("keeps the general wording when the firm cannot be looked up", async () => {
        window.localStorage.setItem("mike.activeWorkspace.user-1", "org-1");
        mocks.listOrgs.mockRejectedValue(new Error("down"));
        render(<OnboardingModelsPage />);
        await vi.waitFor(() => expect(mocks.listOrgs).toHaveBeenCalled());
        expect(await screen.findByText("Step 3 of 3")).toBeVisible();
        expect(screen.getByText(DEFAULT_COPY)).toBeVisible();
    });

    it("keeps the general wording when the stored firm is no longer listed", async () => {
        window.localStorage.setItem("mike.activeWorkspace.user-1", "org-1");
        mocks.listOrgs.mockResolvedValue([]);
        render(<OnboardingModelsPage />);
        expect(await screen.findByText("Step 3 of 3")).toBeVisible();
        expect(screen.getByText(DEFAULT_COPY)).toBeVisible();
    });

    it("returns to practice without completing onboarding", async () => {
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        await user.click(screen.getByRole("button", { name: "Back" }));
        expect(mocks.push).toHaveBeenCalledWith("/onboarding/practice");
        expect(mocks.completeOnboarding).not.toHaveBeenCalled();
    });

    it("allows retrying when completion fails", async () => {
        mocks.completeOnboarding.mockResolvedValueOnce(false);
        const user = userEvent.setup();
        render(<OnboardingModelsPage />);
        await user.click(screen.getByRole("button", { name: "Finish" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Unable to finish setup");
        expect(mocks.replace).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Finish" }));
        expect(mocks.completeOnboarding).toHaveBeenCalledTimes(2);
        expect(mocks.replace).toHaveBeenCalledWith("/assistant");
    });
});
