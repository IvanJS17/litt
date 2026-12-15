import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeConfiguredModelOptions, ModelToggle } from "./ModelToggle";
import { routerModelOptions } from "@mike/client";
import type {
    ApiKeyState,
    ConfiguredModelOption,
} from "@/app/lib/mikeApi";

const { configuredModels, workspace } = vi.hoisted(() => ({
    configuredModels: [] as ConfiguredModelOption[],
    // Personal unless a test says otherwise.
    workspace: {
        workspaceId: "personal" as string | null,
        orgApiKeys: null as { allow_personal_keys: { ai: boolean, web_search: boolean, scan: boolean } } | null,
    },
}));

vi.mock("@/app/hooks/useOllamaModels", () => ({
    useOllamaModels: () => [],
}));
vi.mock("@/app/hooks/useConfiguredModels", () => ({
    useConfiguredModels: () => configuredModels,
}));

vi.mock("@/app/contexts/WorkspaceContext", () => ({
    PERSONAL_WORKSPACE: "personal",
    useWorkspace: () => workspace,
}));

beforeEach(() => {
    configuredModels.splice(0);
    workspace.workspaceId = "personal";
    workspace.orgApiKeys = null;
});

it("lets deployment configuration override a duplicate catalog id", () => {
    expect(
        mergeConfiguredModelOptions(
            [{ id: "same", label: "Configured", group: "Configured" }],
            [{ id: "same", label: "Static", group: "OpenAI" }],
        ),
    ).toEqual([{ id: "same", label: "Configured", group: "Configured" }]);
});

function keys(configured: Partial<Record<keyof ApiKeyState, boolean>>) {
    const providers = [
        "claude",
        "gemini",
        "openai",
        "bedrock",
        "azure",
        "openrouter",
        "vercel",
        "opencode-go",
    ] as const;
    return Object.fromEntries(
        providers.map((provider) => [
            provider,
            {
                configured: configured[provider] ?? false,
                source: configured[provider] ? "user" : null,
            },
        ]),
    ) as ApiKeyState;
}

describe("ModelToggle responsive trigger", () => {
    it("offers every supported reasoning level as a step of the ladder", async () => {
        const user = userEvent.setup();
        const onReasoningChange = vi.fn();
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
                reasoningLevel="high"
                onReasoningChange={onReasoningChange}
            />,
        );

        await user.click(screen.getByRole("button", { name: /^Choose a model/ }));
        const reasoning = screen.getByRole("slider", {
            name: "Reasoning level",
        });
        expect(reasoning).toHaveAttribute("aria-valuemin", "0");
        expect(reasoning).toHaveAttribute("aria-valuemax", "4");
        expect(reasoning).toHaveAttribute("aria-valuenow", "3");
        expect(reasoning).toHaveAttribute("aria-valuetext", "High");

        fireEvent.keyDown(reasoning, { key: "ArrowRight" });

        expect(onReasoningChange).toHaveBeenLastCalledWith("xhigh");
        expect(
            screen.getByRole("slider", { name: "Reasoning level" }),
        ).toBeInTheDocument();
    });

    it("offers Max for GPT-5.6 without offering Minimal", async () => {
        const onReasoningChange = vi.fn();
        render(
            <ModelToggle
                value="gpt-5.6-terra"
                onChange={vi.fn()}
                apiKeys={keys({ openai: true })}
                reasoningLevel="low"
                onReasoningChange={onReasoningChange}
            />,
        );

        await userEvent.click(
            screen.getByRole("button", { name: /^Choose a model/ }),
        );
        const reasoning = screen.getByRole("slider", {
            name: "Reasoning level",
        });
        expect(reasoning).toHaveAttribute("aria-valuemax", "5");
        expect(reasoning).toHaveAttribute("aria-valuenow", "1");
        expect(screen.queryByText("Minimal")).not.toBeInTheDocument();

        fireEvent.keyDown(reasoning, { key: "End" });
        expect(onReasoningChange).toHaveBeenLastCalledWith("max");
    });

    it("uses the provider-supported GPT-5.5 levels", async () => {
        const onReasoningChange = vi.fn();
        render(
            <ModelToggle
                value="gpt-5.5"
                onChange={vi.fn()}
                apiKeys={keys({ openai: true })}
                reasoningLevel="low"
                onReasoningChange={onReasoningChange}
            />,
        );

        await userEvent.click(
            screen.getByRole("button", { name: /^Choose a model/ }),
        );
        const reasoning = screen.getByRole("slider", {
            name: "Reasoning level",
        });
        expect(reasoning).toHaveAttribute("aria-valuemax", "4");
        expect(reasoning).toHaveAttribute("aria-valuenow", "1");
        expect(screen.queryByText("Minimal")).not.toBeInTheDocument();
    });

    it("reaches and changes reasoning with Radix keyboard navigation", async () => {
        const user = userEvent.setup();
        const onReasoningChange = vi.fn();
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
                reasoningLevel="high"
                onReasoningChange={onReasoningChange}
            />,
        );

        await user.click(screen.getByRole("button", { name: /^Choose a model/ }));
        await user.keyboard("{End}");

        const reasoning = screen.getByRole("slider", {
            name: "Reasoning level",
        });
        expect(reasoning).toHaveFocus();

        await user.keyboard("{ArrowRight}");
        expect(onReasoningChange).toHaveBeenLastCalledWith("xhigh");
    });

    it("names the active model, shortened, in a compact chat input", () => {
        render(
            <ModelToggle
                value="claude-fable-5-2"
                onChange={vi.fn()}
                apiKeys={keys({ claude: true })}
                compact
                compactShowsName
            />,
        );

        const trigger = screen.getByRole("button", { name: "Choose a model" });
        expect(trigger).toHaveClass("rounded-[9px]");
        expect(trigger).not.toHaveClass("w-7.5");
        expect(trigger).toHaveTextContent("Fable 5.2");
        expect(trigger).not.toHaveTextContent("Claude");
        // The full name is still the trigger's title.
        expect(trigger).toHaveAttribute("title", "Choose a model — Claude Fable 5.2");
    });

    it("keeps the icon in a compact host that did not ask for the name (the Word pane)", () => {
        render(<ModelToggle value="gemini-3.8-flash" onChange={vi.fn()} apiKeys={keys({ gemini: true })} compact />);
        const trigger = screen.getByRole("button", { name: "Choose a model" });
        expect(trigger).toHaveClass("w-7.5");
        expect(trigger).not.toHaveTextContent("Gemini");
        expect(trigger.querySelector("svg")).toBeInTheDocument();
    });

    it("shows a chosen model in dark grey, and keeps the light grey for the placeholder", () => {
        const { rerender } = render(
            <ModelToggle value="gemini-3.8-flash" onChange={vi.fn()} apiKeys={keys({ gemini: true })} />,
        );
        expect(screen.getByRole("button", { name: "Choose a model" })).toHaveClass("text-gray-700");
        rerender(<ModelToggle value="" onChange={vi.fn()} apiKeys={keys({ gemini: true })} />);
        expect(screen.getByRole("button", { name: "Choose a model" })).toHaveClass("text-gray-500");
    });

    it("rings the trigger for the keyboard only, not after a tap", () => {
        render(<ModelToggle value="gemini-3.8-flash" onChange={vi.fn()} apiKeys={keys({ gemini: true })} />);
        expect(screen.getByRole("button", { name: "Choose a model" })).toHaveClass("keyboard-focus-ring");
    });

    it("allows a wider model label in the regular trigger", () => {
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
            />,
        );

        expect(screen.getByText("Gemini 3.8 Flash")).toHaveClass("max-w-[200px]");
    });

    it("does not add an inset shadow to the selected model row", async () => {
        const user = userEvent.setup();
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Choose a model" }));

        const selectedRow = screen
            .getAllByText("Gemini 3.8 Flash")
            .find((element) => element.closest('[role="menuitem"]'))
            ?.closest('[role="menuitem"]');
        expect(selectedRow).toHaveClass("theme-dropdown-item", "litt-model-row", "text-gray-900");
        expect(selectedRow).toHaveClass("rounded-lg");
        expect(selectedRow).not.toHaveClass("rounded-xl");
        expect(selectedRow).toHaveAttribute("data-selected", "true");
        expect(selectedRow?.className).not.toContain("shadow-[inset_");
    });

    it("has no dot on model rows, and a check on the chosen one", async () => {
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
            />,
        );

        await userEvent.click(
            screen.getByRole("button", { name: "Choose a model" }),
        );

        const modelRow = screen
            .getAllByText("Gemini 3.8 Flash")
            .find((element) => element.closest('[role="menuitem"]'))
            ?.closest('[role="menuitem"]');
        const providerRow = screen
            .getByText("Google")
            .closest('[role="menuitem"]');

        expect(modelRow?.querySelector("span.rounded-full")).not.toBeInTheDocument();
        expect(providerRow?.querySelector("span.rounded-full")).not.toBeInTheDocument();
        expect(modelRow?.querySelector("svg")).toBeInTheDocument();
        expect(providerRow).not.toHaveAttribute("data-selected");
    });
});

describe("ModelToggle availability states", () => {
    it("offers an authenticated deployment-configured model", async () => {
        configuredModels.push({
            id: "local-qwen",
            label: "Local Qwen",
            group: "Configured",
            location: "local",
            source: "Configured",
        });
        render(
            <ModelToggle
                value="local-qwen"
                onChange={vi.fn()}
                apiKeys={keys({})}
            />,
        );

        expect(
            screen.getByRole("button", { name: "Choose a model" }),
        ).toHaveTextContent("Local Qwen");
        await userEvent.click(
            screen.getByRole("button", { name: "Choose a model" }),
        );
        expect(screen.getByText("Configured")).toBeInTheDocument();
    });

    it("renders a neutral disabled trigger while keys are loading", () => {
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeysLoading
            />,
        );

        const trigger = screen.getByRole("button", { name: "Choose a model" });
        expect(trigger).toBeDisabled();
        // The load-time flash: never claim "No API Key" before we know.
        expect(trigger).not.toHaveTextContent("No API Key");
        expect(trigger).toHaveTextContent("Gemini 3.8 Flash");
    });

    it("fails open when key state is unknown after a failed load", () => {
        render(
            <ModelToggle value="gemini-3.8-flash" onChange={vi.fn()} />,
        );

        const trigger = screen.getByRole("button", { name: "Choose a model" });
        expect(trigger).toBeEnabled();
        expect(trigger).not.toHaveTextContent("No API Key");
        expect(trigger).toHaveTextContent("Gemini 3.8 Flash");
    });

    it("shows No Models and invokes the API-key warning when no providers are configured", async () => {
        const user = userEvent.setup();
        const onNoModelsClick = vi.fn();
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({})}
                onNoModelsClick={onNoModelsClick}
            />,
        );

        const trigger = screen.getByRole("button", {
            name: "No models available",
        });
        expect(trigger).toBeEnabled();
        expect(trigger).toHaveTextContent("No Models");
        expect(trigger.querySelector("svg")).not.toBeInTheDocument();
        await user.click(trigger);
        expect(onNoModelsClick).toHaveBeenCalledWith("api-keys");
    });

    it("invokes the router warning when a configured router has no saved models", async () => {
        const user = userEvent.setup();
        const onNoModelsClick = vi.fn();
        render(
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={keys({ openrouter: true })}
                routerSelections={{ openrouter: [] }}
                onNoModelsClick={onNoModelsClick}
            />,
        );

        await user.click(
            screen.getByRole("button", { name: "No models available" }),
        );
        expect(onNoModelsClick).toHaveBeenCalledWith("router-models");
    });

    it("says the organization has no models added when its router key has none", async () => {
        const user = userEvent.setup();
        const onNoModelsClick = vi.fn();
        workspace.workspaceId = "org-1";
        workspace.orgApiKeys = { allow_personal_keys: { ai: false, web_search: false, scan: false } };
        const orgKeys = keys({ openrouter: true });
        orgKeys.openrouter = { configured: true, enabled: true, source: "org" };
        render(
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={orgKeys}
                routerSelections={{ openrouter: [] }}
                onNoModelsClick={onNoModelsClick}
            />,
        );

        await user.click(
            screen.getByRole("button", { name: "No models available" }),
        );
        expect(onNoModelsClick).toHaveBeenCalledWith("org-router-models");
    });

    it("says the organization has set nothing up when it has no providers", async () => {
        const user = userEvent.setup();
        const onNoModelsClick = vi.fn();
        workspace.workspaceId = "org-1";
        workspace.orgApiKeys = { allow_personal_keys: { ai: false, web_search: false, scan: false } };
        render(
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={keys({})}
                onNoModelsClick={onNoModelsClick}
            />,
        );

        await user.click(
            screen.getByRole("button", { name: "No models available" }),
        );
        expect(onNoModelsClick).toHaveBeenCalledWith("org-api-keys");
    });

    it("filters to configured providers when keys are loaded", () => {
        render(
            <ModelToggle
                value="claude-fable-5-1"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
            />,
        );

        // Claude has no key: the stored selection is not offered, so the
        // trigger falls back to the picker prompt.
        expect(
            screen.getByRole("button", { name: "Choose a model" }),
        ).toHaveTextContent("Choose a model");
    });
});

describe("ModelToggle with no model chosen yet", () => {
    it("asks for a model without flagging a missing key", () => {
        render(<ModelToggle value="" onChange={vi.fn()} apiKeys={keys({ gemini: true })} />);
        const trigger = screen.getByRole("button", { name: "Choose a model" });
        expect(trigger).toHaveTextContent("Choose a model");
        expect(trigger).not.toHaveAttribute("title", "API key missing for selected model");
    });

    it("still flags a chosen model whose key is missing", () => {
        render(<ModelToggle value="claude-fable-5-1" onChange={vi.fn()} apiKeys={keys({ gemini: true })} compact />);
        expect(screen.getByRole("button", { name: "Choose a model" })).toHaveAttribute(
            "title",
            "API key missing for selected model",
        );
    });
});

describe("ModelToggle provider grouping", () => {
    it("groups router rows under the router, not the model's maker", () => {
        expect(
            routerModelOptions("opencode-go", ["glm-5"]).map((m) => m.group),
        ).toEqual(["OpenCode Go"]);
        expect(
            routerModelOptions("openrouter", ["anthropic/claude-fable-5-1"]).map(
                (m) => m.group,
            ),
        ).toEqual(["OpenRouter"]);
    });

    it("offers the user's saved OpenCode Go models once the key is configured", async () => {
        const user = userEvent.setup();
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true, "opencode-go": true })}
                routerSelections={{ "opencode-go": ["glm-5"] }}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Choose a model" }));
        await user.click(await screen.findByText("OpenCode Go"));

        expect(await screen.findByText("Glm 5")).toBeInTheDocument();
    });

    it("hides the group when the OpenCode Go key is missing", async () => {
        const user = userEvent.setup();
        render(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
                routerSelections={{ "opencode-go": ["glm-5"] }}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Choose a model" }));

        expect(screen.queryByText("OpenCode Go")).not.toBeInTheDocument();
    });

    it("distinguishes direct and routed copies of the same model", async () => {
        const user = userEvent.setup();
        render(
            <ModelToggle
                value="claude-fable-5-1"
                onChange={vi.fn()}
                apiKeys={keys({ claude: true, openrouter: true })}
                routerSelections={{ openrouter: ["anthropic/claude-fable-5-1"] }}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Choose a model" }));

        expect(screen.getByText("Anthropic")).toBeInTheDocument();
        expect(screen.getByText("OpenRouter")).toBeInTheDocument();
    });

    it.each([
        { source: "OpenRouter", provider: "openrouter", models: { openrouter: ["openai/gpt-4o"] }, id: "openrouter/openai/gpt-4o" },
        { source: "Azure OpenAI", provider: "azure", models: { azure: ["gpt-4o"] }, id: "azure/gpt-4o" },
        { source: "Amazon Bedrock", provider: "bedrock", models: { bedrock: ["us.anthropic.claude-sonnet-4-6-v1:0"] }, id: "bedrock/us.anthropic.claude-sonnet-4-6-v1:0" },
    ])("identifies $source even without a direct copy of the model", async ({ source, provider, models, id }) => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(
            <ModelToggle
                value={id}
                onChange={onChange}
                apiKeys={keys({ [provider]: true })}
                routerSelections={models}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Choose a model" }));
        // The router's group is open and holds the row.
        expect(screen.getByText(source)).toBeInTheDocument();
        await user.click(screen.getAllByRole("menuitem").at(-1)!);
        expect(onChange).toHaveBeenCalledWith(id);
    });
});

describe("ModelToggle tone", () => {
    it("uses the toolbar button colour for the default tone", () => {
        render(
            <ModelToggle
                tone="default"
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={keys({ gemini: true })}
            />,
        );

        expect(screen.getByRole("button", { name: "Choose a model" })).toHaveClass(
            "text-gray-700",
        );
    });
});

describe("ModelToggle asking for a model (composer)", () => {
    const claudeKeys = () => keys({ claude: true, openai: true });

    it("shows the needs-choice trigger only where the host asks for a choice", () => {
        const { rerender } = render(
            <ModelToggle value="" onChange={vi.fn()} apiKeys={claudeKeys()} askForChoice compact compactShowsName />,
        );
        // Label in Name (WCAG 2.5.3): the name starts with the visible text.
        const trigger = screen.getByRole("button", { name: "Choose a model. Needed to send." });
        expect(trigger).toHaveClass("ring-interactive-border");
        expect(trigger).toHaveTextContent("Choose a model");
        rerender(<ModelToggle value="" onChange={vi.fn()} apiKeys={claudeKeys()} />);
        expect(screen.getByRole("button", { name: "Choose a model" })).not.toHaveClass("ring-interactive-border");
    });

    it("opens with the reason and a hint under each model when a send was refused", async () => {
        const onChoiceHandled = vi.fn();
        const toggle = (choiceRequest: object | null) => (
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={claudeKeys()}
                askForChoice
                choiceRequest={choiceRequest}
                onChoiceHandled={onChoiceHandled}
            />
        );
        const { rerender } = render(toggle(null));
        rerender(toggle({}));
        expect(await screen.findByRole("status")).toHaveTextContent("To send your message, choose a model.");
        const sonnet = await screen.findByRole("menuitem", { name: /Claude Sonnet 5.5/ });
        expect(sonnet).toHaveTextContent("Data analysis and content");
        // No recommendation for the older Fable.
        expect(screen.getByRole("menuitem", { name: /Claude Fable 5.1/ })).not.toHaveTextContent(/analysis|research/i);
        await userEvent.keyboard("{Escape}");
        expect(onChoiceHandled).toHaveBeenCalled();
    });

    it("names the previous model that is gone, by cause: personal keys or the firm", async () => {
        const toggle = () => (
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={claudeKeys()}
                askForChoice
                previousModelId="gemini-3.8-flash"
            />
        );
        const { unmount } = render(toggle());
        await userEvent.click(screen.getByRole("button", { name: /Choose a model/ }));
        expect(await screen.findByRole("status")).toHaveTextContent(
            "Gemini 3.8 Flash is no longer available with your keys. Choose another.",
        );
        unmount();

        workspace.workspaceId = "org-1";
        workspace.orgApiKeys = { allow_personal_keys: { ai: false, web_search: false, scan: false } };
        render(toggle());
        await userEvent.click(screen.getByRole("button", { name: /Choose a model/ }));
        expect(await screen.findByRole("status")).toHaveTextContent(
            "Gemini 3.8 Flash is no longer available in your firm. Choose another.",
        );
    });

    it("says nothing about a previous model once one is chosen", async () => {
        render(
            <ModelToggle
                value="claude-sonnet-5-5"
                onChange={vi.fn()}
                apiKeys={claudeKeys()}
                askForChoice
                previousModelId="gemini-3.8-flash"
            />,
        );
        await userEvent.click(screen.getAllByRole("button")[0]!);
        await screen.findByRole("menu");
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("explains an empty picker instead of opening it", () => {
        const onNoModelsClick = vi.fn();
        const onChoiceHandled = vi.fn();
        const toggle = (choiceRequest: object | null) => (
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={keys({})}
                askForChoice
                choiceRequest={choiceRequest}
                onChoiceHandled={onChoiceHandled}
                onNoModelsClick={onNoModelsClick}
            />
        );
        const { rerender } = render(toggle(null));
        rerender(toggle({}));
        expect(onNoModelsClick).toHaveBeenCalledWith("api-keys");
        expect(onChoiceHandled).toHaveBeenCalled();
    });

    it("does not rewrite a saved max while no model is chosen (R240-W7)", () => {
        const onReasoningChange = vi.fn();
        const { rerender } = render(
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={claudeKeys()}
                reasoningLevel="max"
                onReasoningChange={onReasoningChange}
            />,
        );
        expect(onReasoningChange).not.toHaveBeenCalled();
        // With a model whose ladder lacks max, the stale level still moves.
        rerender(
            <ModelToggle
                value="gemini-3.8-flash"
                onChange={vi.fn()}
                apiKeys={claudeKeys()}
                reasoningLevel="max"
                onReasoningChange={onReasoningChange}
            />,
        );
        expect(onReasoningChange).toHaveBeenCalledWith("xhigh");
    });

    it("keeps a refused send queued while keys load, then opens the picker (R240-W5)", async () => {
        const onChoiceHandled = vi.fn();
        const toggle = (loading: boolean, request: object | null) => (
            <ModelToggle
                value=""
                onChange={vi.fn()}
                apiKeys={loading ? undefined : claudeKeys()}
                apiKeysLoading={loading}
                askForChoice
                choiceRequest={request}
                onChoiceHandled={onChoiceHandled}
            />
        );
        const request = {};
        const { rerender } = render(toggle(true, null));
        rerender(toggle(true, request));
        // Not dropped: still pending, nothing opened yet.
        expect(onChoiceHandled).not.toHaveBeenCalled();
        expect(screen.queryByRole("menu")).toBeNull();
        rerender(toggle(false, request));
        expect(await screen.findByRole("status")).toHaveTextContent(
            "To send your message, choose a model.",
        );
        expect(onChoiceHandled).not.toHaveBeenCalled();
    });

    it("«Which one should I pick?» opens the guide and «Use this» selects the model", async () => {
        const onChange = vi.fn();
        render(<ModelToggle value="" onChange={onChange} apiKeys={claudeKeys()} askForChoice />);
        await userEvent.click(screen.getByRole("button", { name: "Choose a model. Needed to send." }));
        await userEvent.click(await screen.findByRole("menuitem", { name: /Which one should I pick/ }));
        await userEvent.click(await screen.findByRole("button", { name: "Use Claude Opus 5.5" }));
        expect(onChange).toHaveBeenCalledWith("claude-opus-5-5");
    });

    it("offers max on the direct Claude ladder", async () => {
        render(
            <ModelToggle
                value="claude-opus-5-5"
                onChange={vi.fn()}
                apiKeys={claudeKeys()}
                reasoningLevel="max"
                onReasoningChange={vi.fn()}
            />,
        );
        await userEvent.click(screen.getByRole("button", { name: /Choose a model/ }));
        expect(await screen.findByRole("slider", { name: "Reasoning level" })).toHaveAttribute("aria-valuetext", "Max");
    });
});
