import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY_PROVIDERS } from "@/app/lib/apiKeyState";
import { MODEL_API_KEY_FIELDS, PROVIDER_GROUPS } from "./modelProviders";
import { PersonalProviderKeys } from "./PersonalProviderKeys";

const mocks = vi.hoisted(() => ({
    loading: false,
    managed: false,
    apiKeys: {} as Record<
        string,
        { configured: boolean; enabled?: boolean; source: string | null }
    >,
    updateApiKeyEnabled: vi.fn(),
}));

vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({
        profile: mocks.loading
            ? null
            : { apiKeys: mocks.apiKeys, apiKeySettings: {} },
        loading: mocks.loading,
        updateApiKey: vi.fn(),
        updateApiKeyEnabled: mocks.updateApiKeyEnabled,
    }),
}));
vi.mock("@/app/components/settings/KeyScope", () => ({
    useKeyScope: () => ({ managed: mocks.managed }),
    usePersonalKeysScope: () => "scope",
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
    MfaVerificationPopup: () => null,
    needsMfaVerification: vi.fn().mockResolvedValue(false),
}));
vi.mock("@/app/components/settings/RouterSettingsSection", () => ({
    RouterSettingsSection: () => null,
}));

const GROUPS = {
    "Straight from the model's maker": [
        "Anthropic (Claude)",
        "Google (Gemini)",
        "OpenAI",
        "Mistral AI",
        "xAI",
    ],
    "In your firm's cloud (AWS, Azure, Google Cloud)": [
        "Amazon Bedrock",
        "Azure OpenAI",
        "Azure AI Foundry",
        "Google Vertex AI",
    ],
    "Many models with one key": ["OpenRouter", "Vercel AI Gateway", "OpenCode Go"],
    "Another service": ["OpenAI-compatible endpoint"],
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("PersonalProviderKeys as a step", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.loading = false;
        mocks.managed = false;
        mocks.apiKeys = Object.fromEntries(
            API_KEY_PROVIDERS.map((provider) => [
                provider,
                { configured: false, source: null },
            ]),
        );
    });

    it("draws no grid and no card: one field and nothing else when nothing is saved", () => {
        const { container } = render(<PersonalProviderKeys variant="step" />);
        expect(screen.getByRole("button", { name: "Add a provider Choose a provider" })).toBeEnabled();
        expect(screen.queryByRole("region")).not.toBeInTheDocument();
        expect(screen.queryByRole("switch")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Add [A-Z]/ })).not.toBeInTheDocument();
        expect(container.querySelector(".grid")).toBeNull();
        expect(container.querySelector(".liquid-glass-flat")).toBeNull();
    });

    it("leaves the settings page on its two grids", () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        render(<PersonalProviderKeys />);
        expect(
            within(screen.getByRole("region", { name: "Saved Providers" })).getByRole(
                "switch",
                { name: "OpenAI provider" },
            ),
        ).toBeChecked();
        expect(
            within(screen.getByRole("region", { name: "Available Providers" })).getAllByRole(
                "button",
                { name: /^Add / },
            ),
        ).toHaveLength(12);
        expect(screen.queryByRole("button", { name: /^Add a provider/ })).not.toBeInTheDocument();
    });

    it("names the field by its label and the value it shows, with no aria-label hiding it", () => {
        render(<PersonalProviderKeys variant="step" />);
        const field = screen.getByRole("button", { name: "Add a provider Choose a provider" });
        expect(field).not.toHaveAttribute("aria-label");
        const [labelId, valueId] = (field.getAttribute("aria-labelledby") ?? "").split(" ");
        expect(document.getElementById(labelId)).toHaveTextContent("Add a provider");
        expect(document.getElementById(valueId)).toHaveTextContent("Choose a provider");
    });

    it("names the field «Add another provider» once one is saved", () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        render(<PersonalProviderKeys variant="step" />);
        expect(screen.getByRole("button", { name: "Add another provider Choose a provider" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Add a provider/ })).not.toBeInTheDocument();
    });

    it("holds the menu shut and lists nothing as saved while the profile loads", () => {
        mocks.loading = true;
        render(<PersonalProviderKeys variant="step" />);
        const field = screen.getByRole("button", { name: "Add a provider Loading providers…" });
        expect(field).toBeDisabled();
        expect(field).toHaveAttribute("aria-busy", "true");
        expect(field).toHaveTextContent("Loading providers…");
        expect(screen.queryByRole("region", { name: "Saved Providers" })).not.toBeInTheDocument();
    });

    it("sorts the providers into one named group per kind", async () => {
        const user = userEvent.setup();
        render(<PersonalProviderKeys variant="step" />);
        await user.click(screen.getByRole("button", { name: "Add a provider Choose a provider" }));
        const menu = screen.getByRole("menu");
        const groups = within(menu).getAllByRole("group");
        expect(groups.map((group) => group.getAttribute("aria-labelledby"))).not.toContain(null);
        expect(
            Object.fromEntries(
                Object.keys(GROUPS).map((name) => [
                    name,
                    within(within(menu).getByRole("group", { name }))
                        .getAllByRole("menuitem")
                        .map((item) => item.textContent),
                ]),
            ),
        ).toEqual(GROUPS);
        expect(groups).toHaveLength(4);
    });

    it("gives every model provider a group of its own choosing", () => {
        for (const field of MODEL_API_KEY_FIELDS) {
            expect(PROVIDER_GROUPS[field.provider], field.provider).toBeDefined();
        }
    });

    it("lists only the providers not saved, and hides a group left empty", async () => {
        for (const provider of ["claude", "gemini", "openai", "mistral", "xai"]) {
            mocks.apiKeys[provider] = { configured: true, enabled: true, source: "user" };
        }
        const user = userEvent.setup();
        render(<PersonalProviderKeys variant="step" />);
        await user.click(screen.getByRole("button", { name: "Add another provider Choose a provider" }));
        const menu = screen.getByRole("menu");
        expect(within(menu).getAllByRole("group")).toHaveLength(3);
        expect(
            within(menu).queryByRole("group", { name: "Straight from the model's maker" }),
        ).not.toBeInTheDocument();
        expect(within(menu).getAllByRole("menuitem")).toHaveLength(8);
        expect(within(menu).queryByRole("menuitem", { name: "OpenAI" })).not.toBeInTheDocument();
    });

    it("keeps focus in the dialog a pick opens, and returns it to the field when the dialog closes", async () => {
        const user = userEvent.setup();
        render(<PersonalProviderKeys variant="step" />);
        const add = screen.getByRole("button", { name: "Add a provider Choose a provider" });

        add.focus();
        await user.keyboard("{Enter}");
        await user.click(await screen.findByRole("menuitem", { name: "OpenAI" }));
        const dialog = await screen.findByRole("dialog");
        // Past the menu's own hand-back of focus, which comes on a timer once
        // the menu has gone.
        await settle();

        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
        expect(dialog).toContainElement(document.activeElement as HTMLElement);

        await user.keyboard("{Escape}");

        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(add).toHaveFocus();
    });

    it("returns focus to the field when the menu is closed without a pick", async () => {
        const user = userEvent.setup();
        render(<PersonalProviderKeys variant="step" />);
        const add = screen.getByRole("button", { name: "Add a provider Choose a provider" });

        await user.click(add);
        await screen.findByRole("menu");
        await user.keyboard("{Escape}");
        await settle();

        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(add).toHaveFocus();
    });

    it("names a saved row by its visible text, and its switch «Use {name}»", async () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        const user = userEvent.setup();
        render(<PersonalProviderKeys variant="step" />);
        const saved = screen.getByRole("region", { name: "Saved Providers" });
        // No aria-label: the name is what the row shows, hint included.
        const row = within(saved).getByRole("button", { name: "OpenAI Change key" });
        expect(row).not.toHaveAttribute("aria-label");
        expect(row).toHaveAttribute("aria-haspopup", "dialog");
        expect(row).toHaveClass("pointer-coarse:min-h-11", "focus-visible:ring-focus");
        expect(within(saved).getByRole("switch", { name: "Use OpenAI" })).toBeChecked();

        await user.click(row);
        const dialog = await screen.findByRole("dialog", { name: "OpenAI" });
        expect(within(dialog).getByRole("switch", { name: "Use OpenAI" })).toBeChecked();
    });

    it("switches a provider off without moving its row or opening the dialog", async () => {
        mocks.apiKeys.openai = { configured: true, enabled: true, source: "user" };
        mocks.apiKeys.claude = { configured: true, enabled: true, source: "user" };
        mocks.updateApiKeyEnabled.mockImplementation(async (provider: string, enabled: boolean) => {
            mocks.apiKeys[provider] = { configured: true, enabled, source: "user" };
            return true;
        });
        const user = userEvent.setup();
        const { rerender } = render(<PersonalProviderKeys variant="step" />);
        const order = () =>
            within(screen.getByRole("region", { name: "Saved Providers" }))
                .getAllByRole("listitem")
                .map((item) => item.textContent);
        const before = order();
        await user.click(screen.getByRole("switch", { name: "Use OpenAI" }));
        expect(mocks.updateApiKeyEnabled).toHaveBeenCalledExactlyOnceWith("openai", false);
        rerender(<PersonalProviderKeys variant="step" />);
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.getByRole("switch", { name: "Use OpenAI" })).not.toBeChecked();
        expect(order()).toEqual(before);
        expect(screen.getByRole("button", { name: "OpenAI Change key" })).toHaveClass("text-gray-500");
    });

    it("says so in place of the field once every provider has a key", () => {
        for (const provider of API_KEY_PROVIDERS) {
            mocks.apiKeys[provider] = { configured: true, enabled: true, source: "user" };
        }
        const { container } = render(<PersonalProviderKeys variant="step" />);
        expect(screen.getByText("Every provider has a key saved.")).toBeVisible();
        // Nothing to add, so no label either: it would name no control.
        expect(screen.queryByText(/^Add (a|another) provider$/)).not.toBeInTheDocument();
        expect(container.querySelector("label[for]")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Add (a|another) provider/ })).not.toBeInTheDocument();
        expect(screen.getAllByRole("switch")).toHaveLength(13);
    });

    it("draws nothing for a firm-managed account", () => {
        mocks.managed = true;
        const { container } = render(<PersonalProviderKeys variant="step" />);
        expect(container).toBeEmptyDOMElement();
    });
});
