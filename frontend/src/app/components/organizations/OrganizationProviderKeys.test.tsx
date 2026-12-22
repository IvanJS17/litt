import type { ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY_PROVIDERS } from "@/app/lib/apiKeyState";
import { MikeApiError, type OrgApiKeySettings } from "@/app/lib/mikeApi";

const mocks = vi.hoisted(() => ({
  getOrgApiKeys: vi.fn(),
  saveOrgApiKey: vi.fn(),
  setOrgApiKeyEnabled: vi.fn(),
  setOrgPersonalApiKeysAllowed: vi.fn(),
  saveOrgRouterModels: vi.fn(),
  refreshOrgApiKeys: vi.fn(async () => {}),
  updateApiKey: vi.fn(async () => true),
  modelsSaved: vi.fn(),
}));

vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({
    open,
    onVerified,
  }: {
    open: boolean;
    onVerified: () => void;
  }) =>
    open ? (
      <button type="button" onClick={onVerified}>
        Verify MFA
      </button>
    ) : null,
  needsMfaVerification: vi.fn().mockResolvedValue(false),
}));
// The Model Selections field has its own tests. This stand-in shows what it
// was handed and lets a test save a list through it.
vi.mock("@/app/components/settings/RouterSettingsSection", () => ({
  RouterSettingsSection: ({
    provider,
    store,
  }: {
    provider: string;
    store?: {
      workspace: string;
      selections: Record<string, string[]>;
      save: (provider: string, models: string[]) => Promise<boolean>;
    };
  }) => (
    <div data-testid="model-selections">
      <p>
        {provider}|{store?.workspace ?? "personal"}|
        {store?.selections[provider]?.join(",")}
      </p>
      <button
        type="button"
        onClick={() =>
          void store
            ?.save(provider, ["vendor/new"])
            .then((saved) => mocks.modelsSaved(saved))
        }
      >
        Save models
      </button>
    </div>
  ),
}));
vi.mock("@/app/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ refreshOrgApiKeys: mocks.refreshOrgApiKeys }),
}));
// The key dialog is shared with a person's own keys. Here it must never
// read or write them.
vi.mock("@/app/contexts/UserProfileContext", () => ({
  useUserProfile: () => ({
    profile: {
      apiKeys: Object.fromEntries(
        API_KEY_PROVIDERS.map((provider) => [
          provider,
          { configured: true, enabled: true, source: "user" },
        ]),
      ),
      apiKeySettings: { bedrock: { region: "personal-region" } },
    },
    updateApiKey: mocks.updateApiKey,
  }),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getOrgApiKeys: mocks.getOrgApiKeys,
  saveOrgApiKey: mocks.saveOrgApiKey,
  setOrgApiKeyEnabled: mocks.setOrgApiKeyEnabled,
  setOrgPersonalApiKeysAllowed: mocks.setOrgPersonalApiKeysAllowed,
  saveOrgRouterModels: mocks.saveOrgRouterModels,
}));

vi.mock("./OrganizationMemberKeyLimits", () => ({
  OrganizationMemberKeyLimits: ({ orgId, viewerIsOwner }: { orgId: string; viewerIsOwner?: boolean }) => (
    <p data-testid="member-key-limits">{`${orgId} ${viewerIsOwner === true ? "owner" : "not-owner"}`}</p>
  ),
}));

vi.mock("@/app/components/usage/ApiKeyUsageSection", () => ({
  ApiKeyUsageSection: ({ orgId }: { orgId: string | null }) => (
    <section aria-label="Use of the firm’s keys" data-testid="api-key-usage">
      <h2>Use of the firm’s keys</h2>
      {orgId}
    </section>
  ),
}));

import { OrganizationProviderKeys } from "./OrganizationProviderKeys";

type Saved = Record<
  string,
  { enabled?: boolean; settings?: object; models?: string[] }
>;

/** The server's answer for an organization with these saved providers. */
function orgSettings(
  saved: Saved,
  overrides: Partial<OrgApiKeySettings> = {},
): OrgApiKeySettings {
  const keys: Record<string, unknown> = Object.fromEntries(
    API_KEY_PROVIDERS.map((provider) => [provider, false]),
  );
  const sources: Record<string, string | null> = {};
  const enabled: Record<string, boolean> = {};
  const settings: Record<string, object> = {};
  const routerModels: Record<string, string[]> = {};
  for (const [provider, row] of Object.entries(saved)) {
    if (row.models) routerModels[provider] = row.models;
    keys[provider] = row.enabled !== false;
    sources[provider] = "org";
    enabled[provider] = row.enabled !== false;
    if (row.settings) settings[provider] = row.settings;
  }
  const status = { ...keys, sources, enabled, settings };
  return {
    keys: status,
    effective: status,
    router_models: routerModels,
    effective_router_models: routerModels,
    allow_personal_keys: { ai: true, web_search: true, scan: true },
    can_manage: true,
    ...overrides,
  } as OrgApiKeySettings;
}

const renderTab = (props: { notice?: ReactNode; viewerRole?: "owner" | "admin" | "member" } = {}) =>
  render(<OrganizationProviderKeys orgId="org-1" orgName="Acme LLP" {...props} />);
// The providers to add open with «Add provider».
const openProviders = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole("button", { name: "Add provider" }));
const savedSection = () =>
  screen.getByRole("region", { name: "AI keys of Acme LLP" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getOrgApiKeys.mockResolvedValue(orgSettings({}));
});

describe("an owner or admin", () => {
  it("lists what is saved apart from what can be added", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab();
    const user = userEvent.setup();

    expect(
      await within(savedSection()).findByRole("switch", {
        name: "OpenAI provider",
      }),
    ).toBeChecked();
    const available = screen.getByRole("region", {
      name: "Available Providers",
    });
    // Closed until asked: the twelve cards are not on the page.
    const opener = within(available).getByRole("button", { name: "Add provider" });
    expect(opener).toHaveAttribute("aria-expanded", "false");
    expect(within(available).queryByRole("button", { name: "Add Anthropic (Claude)" })).not.toBeInTheDocument();
    expect(within(available).getByText(/available$/)).toBeInTheDocument();
    await user.click(opener);
    expect(opener).toHaveAttribute("aria-expanded", "true");
    expect(opener).toHaveAttribute("aria-controls");
    expect(
      within(available).getByRole("button", { name: "Add Anthropic (Claude)" }),
    ).toBeInTheDocument();
    expect(
      within(available).queryByRole("button", { name: "Add OpenAI" }),
    ).not.toBeInTheDocument();
    expect(mocks.getOrgApiKeys).toHaveBeenCalledExactlyOnceWith("org-1");
  });

  it("saves a key for the organization, not for themselves", async () => {
    const user = userEvent.setup();
    mocks.saveOrgApiKey.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab();

    await openProviders(user);
    await user.click(await screen.findByRole("button", { name: "Add OpenAI" }));
    // The caller has a key of their own for every provider; the dialog is
    // about the organization's, which has none.
    await user.type(screen.getByLabelText("OpenAI API Key"), " sk-org ");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mocks.saveOrgApiKey).toHaveBeenCalledExactlyOnceWith(
        "org-1",
        "openai",
        "sk-org",
        undefined,
      ),
    );
    expect(mocks.updateApiKey).not.toHaveBeenCalled();
    expect(
      await within(savedSection()).findByRole("switch", {
        name: "OpenAI provider",
      }),
    ).toBeChecked();
    // The model pickers are told the workspace's keys changed.
    expect(mocks.refreshOrgApiKeys).toHaveBeenCalledTimes(1);
  });

  it("saves a cloud key with the organization's own setting", async () => {
    const user = userEvent.setup();
    mocks.saveOrgApiKey.mockResolvedValue(
      orgSettings({ bedrock: { settings: { region: "eu-west-2" } } }),
    );
    renderTab();

    await openProviders(user);
    await user.click(
      await screen.findByRole("button", { name: "Add Amazon Bedrock" }),
    );
    // Not prefilled from the caller's personal region.
    expect(screen.getByLabelText("AWS region")).toHaveValue("");
    await user.type(screen.getByLabelText("Amazon Bedrock API Key"), "key");
    await user.type(screen.getByLabelText("AWS region"), "eu-west-2");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mocks.saveOrgApiKey).toHaveBeenCalledWith(
        "org-1",
        "bedrock",
        "key",
        { region: "eu-west-2" },
      ),
    );
  });

  it("names the organization in the dialog and manages its model list there", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(
      orgSettings({ openrouter: { models: ["firm/approved"] } }),
    );
    renderTab();

    await user.click(
      await screen.findByRole("button", { name: "Manage OpenRouter" }),
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Acme LLP")).toBeInTheDocument();
    // The organization's list, with catalogs listed on its key — not the
    // caller's own Model Selections.
    expect(
      within(dialog).getByText("openrouter|org-1|firm/approved"),
    ).toBeInTheDocument();
  });

  it("offers no model list until the organization has a key for the provider", async () => {
    const user = userEvent.setup();
    renderTab();

    await openProviders(user);
    await user.click(
      await screen.findByRole("button", { name: "Add OpenRouter" }),
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("model-selections")).not.toBeInTheDocument();
  });

  it("offers no model list for a provider that does not keep one", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab();

    await user.click(await screen.findByRole("button", { name: "Manage OpenAI" }));

    expect(screen.queryByTestId("model-selections")).not.toBeInTheDocument();
  });

  it("saves the organization's model list and tells the pickers", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openrouter: {} }));
    mocks.saveOrgRouterModels.mockResolvedValue(
      orgSettings({ openrouter: { models: ["vendor/new"] } }),
    );
    renderTab();

    await user.click(
      await screen.findByRole("button", { name: "Manage OpenRouter" }),
    );
    await user.click(screen.getByRole("button", { name: "Save models" }));

    await waitFor(() => expect(mocks.modelsSaved).toHaveBeenCalledWith(true));
    expect(mocks.saveOrgRouterModels).toHaveBeenCalledExactlyOnceWith(
      "org-1",
      "openrouter",
      ["vendor/new"],
    );
    expect(
      await screen.findByText("openrouter|org-1|vendor/new"),
    ).toBeInTheDocument();
    expect(mocks.refreshOrgApiKeys).toHaveBeenCalledTimes(1);
  });

  it("reports a failed model list save to the field", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openrouter: {} }));
    mocks.saveOrgRouterModels.mockRejectedValue(new Error("boom"));
    renderTab();

    await user.click(
      await screen.findByRole("button", { name: "Manage OpenRouter" }),
    );
    await user.click(screen.getByRole("button", { name: "Save models" }));

    await waitFor(() => expect(mocks.modelsSaved).toHaveBeenCalledWith(false));
    expect(mocks.refreshOrgApiKeys).not.toHaveBeenCalled();
  });

  it("holds a model list save for MFA, then completes it", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openrouter: {} }));
    mocks.saveOrgRouterModels
      .mockRejectedValueOnce(
        new MikeApiError({
          message: "MFA required",
          status: 403,
          code: "mfa_verification_required",
        }),
      )
      .mockResolvedValueOnce(
        orgSettings({ openrouter: { models: ["vendor/new"] } }),
      );
    renderTab();

    await user.click(
      await screen.findByRole("button", { name: "Manage OpenRouter" }),
    );
    await user.click(screen.getByRole("button", { name: "Save models" }));
    // Neither saved nor failed while the prompt is up.
    const verify = await screen.findByRole("button", { name: "Verify MFA" });
    expect(mocks.modelsSaved).not.toHaveBeenCalled();

    await user.click(verify);

    await waitFor(() => expect(mocks.modelsSaved).toHaveBeenCalledWith(true));
    expect(mocks.saveOrgRouterModels).toHaveBeenCalledTimes(2);
  });

  it("clears a saved key", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    mocks.saveOrgApiKey.mockResolvedValue(orgSettings({}));
    renderTab();

    await user.click(await screen.findByRole("button", { name: "Manage OpenAI" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() =>
      expect(mocks.saveOrgApiKey).toHaveBeenCalledWith(
        "org-1",
        "openai",
        null,
        undefined,
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openProviders(user);
    expect(
      await screen.findByRole("button", { name: "Add OpenAI" }),
    ).toBeInTheDocument();
  });

  it("switches a provider off without removing its key", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    mocks.setOrgApiKeyEnabled.mockResolvedValue(
      orgSettings({ openai: { enabled: false } }),
    );
    renderTab();

    const toggle = await screen.findByRole("switch", { name: "OpenAI provider" });
    await user.click(toggle);

    expect(mocks.setOrgApiKeyEnabled).toHaveBeenCalledExactlyOnceWith(
      "org-1",
      "openai",
      false,
    );
    // Off, it keeps its key and its place under the organization's providers.
    expect(
      await within(savedSection()).findByRole("switch", {
        name: "OpenAI provider",
      }),
    ).not.toBeChecked();
    expect(mocks.refreshOrgApiKeys).toHaveBeenCalledTimes(1);
  });

  it("stops members' own keys being used", async () => {
    const user = userEvent.setup();
    mocks.setOrgPersonalApiKeysAllowed.mockResolvedValue(
      orgSettings({}, { allow_personal_keys: { ai: false, web_search: true, scan: true } }),
    );
    renderTab();

    const toggle = await screen.findByRole("switch", {
      name: "Members can use their own AI keys",
    });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    expect(mocks.setOrgPersonalApiKeysAllowed).toHaveBeenCalledExactlyOnceWith(
      "org-1",
      "ai",
      false,
    );
    await waitFor(() => expect(toggle).not.toBeChecked());
    // Blocking one kind leaves the other two switches where they were.
    expect(
      screen.getByRole("switch", { name: "Members can use their own web search keys" }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", { name: /Members can use their own scan reading key/ }),
    ).toBeChecked();
  });

  it.each([
    ["Members can use their own web search keys", "web_search"],
    [
      "Members can use their own scan reading key (LandingAI)",
      "scan",
    ],
  ])("changes only the capability of the switch it presses: %s", async (name, capability) => {
    const user = userEvent.setup();
    mocks.setOrgPersonalApiKeysAllowed.mockResolvedValue(orgSettings({}));
    renderTab();

    await user.click(await screen.findByRole("switch", { name }));

    expect(mocks.setOrgPersonalApiKeysAllowed).toHaveBeenCalledExactlyOnceWith(
      "org-1",
      capability,
      false,
    );
  });

  it.each([
    ["brave", "Brave Search API Key"],
    ["tavily", "Tavily API Key"],
    ["deepseek", "DeepSeek Search API Key"],
  ])("saves the firm's %s search key for the firm, not for the caller", async (provider, label) => {
    const user = userEvent.setup();
    mocks.saveOrgApiKey.mockResolvedValue(orgSettings({ [provider]: {} }));
    renderTab();

    await user.type(await screen.findByLabelText(label), "synthetic-search");
    // Only the field that was typed into has something to save.
    const save = within(screen.getByRole("region", { name: "Web search keys" }))
      .getAllByRole("button", { name: /^Save/ })
      .find((button) => !(button as HTMLButtonElement).disabled);
    await user.click(save!);

    await waitFor(() =>
      expect(mocks.saveOrgApiKey).toHaveBeenCalledWith(
        "org-1",
        provider,
        "synthetic-search",
        undefined,
      ),
    );
  });

  it("asks for MFA and then carries out the change", async () => {
    const user = userEvent.setup();
    mocks.setOrgPersonalApiKeysAllowed
      .mockRejectedValueOnce(
        new MikeApiError({
          message: "MFA required",
          status: 403,
          code: "mfa_verification_required",
        }),
      )
      .mockResolvedValueOnce(
        orgSettings({}, { allow_personal_keys: { ai: false, web_search: true, scan: true } }),
      );
    renderTab();

    await user.click(
      await screen.findByRole("switch", { name: "Members can use their own AI keys" }),
    );
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));

    await waitFor(() =>
      expect(mocks.setOrgPersonalApiKeysAllowed).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("switch", { name: "Members can use their own AI keys" }),
      ).not.toBeChecked(),
    );
  });

  it("says so when a change fails, and leaves the switch where it was", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    mocks.setOrgApiKeyEnabled.mockRejectedValue(new Error("boom"));
    renderTab();

    await user.click(
      await screen.findByRole("switch", { name: "OpenAI provider" }),
    );

    expect(
      await screen.findByText(
        "The provider could not be updated. Please try again.",
      ),
    ).toBeInTheDocument();
    // Nothing internal reaches the page.
    expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "OpenAI provider" })).toBeChecked();
    expect(mocks.refreshOrgApiKeys).not.toHaveBeenCalled();
  });
});

describe("a member who cannot manage the organization", () => {
  const asMember = (saved: Saved, allowPersonal = true) =>
    mocks.getOrgApiKeys.mockResolvedValue(
      orgSettings(saved, {
        can_manage: false,
        allow_personal_keys: { ai: allowPersonal, web_search: allowPersonal, scan: allowPersonal },
      }),
    );

  it("sees what is set up and can change none of it", async () => {
    asMember({ openai: {}, claude: { enabled: false } }, false);
    renderTab();

    const saved = savedSection();
    expect(await within(saved).findByText("OpenAI")).toBeInTheDocument();
    expect(within(saved).getByText("Anthropic (Claude)")).toBeInTheDocument();
    // Status as plain text, not a control.
    expect(within(saved).getByText("On")).toBeInTheDocument();
    expect(within(saved).getByText("Off")).toBeInTheDocument();

    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^(Add|Manage) / }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Available Providers" }),
    ).not.toBeInTheDocument();
    // The members' own-keys policy is the managers' to change: a member
    // reads it in the notice above, not as a setting.
    expect(screen.queryByText(/A member's own key/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Members' own keys" })).not.toBeInTheDocument();
  });

  it("is told when nothing has been set up", async () => {
    asMember({});
    renderTab();

    expect(
      await screen.findByText(
        "This firm hasn’t set up an AI provider yet.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/A member's own key/)).not.toBeInTheDocument();
  });

  it("shows the notice it is given in place of the scope line", async () => {
    asMember({ openai: {} });
    renderTab({ notice: <p>Only said once.</p> });

    expect(await screen.findByText("Only said once.")).toBeInTheDocument();
    expect(screen.queryByText(/These keys belong to the firm/)).not.toBeInTheDocument();
  });
});

describe("Llaves del despacho, in the order the decision asks", () => {
  it("leads with the three switches of members' own keys, then AI, web search, scan reading and voice notes", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    const { container } = renderTab();
    await screen.findByRole("switch", { name: "OpenAI provider" });
    const headings = Array.from(container.querySelectorAll("h2")).map((h) => h.textContent);
    expect(headings).toEqual([
      "Members’ own keys",
      "AI keys of Acme LLP",
      "Use of the firm’s keys",
      "Available Providers",
      "Web search keys",
      "Scan reading",
      "Voice notes",
    ]);
    // Said once at the top, in one sentence; the lead and the short names sit in the card.
    expect(screen.getByText("Applies to the whole firm")).toBeVisible();
    expect(screen.getByText(/a member’s key is used only when the firm has none/)).toBeVisible();
    expect(screen.getByText("Members can use their own keys for…")).toBeVisible();
    for (const [short, whole] of [
      ["AI", "Members can use their own AI keys"],
      ["Web search", "Members can use their own web search keys"],
      ["Scan reading (LandingAI)", "Members can use their own scan reading key (LandingAI)"],
    ]) {
      expect(screen.getByText(short)).toBeVisible();
      // The switch's name holds the words that show (WCAG 2.5.3).
      expect(screen.getByRole("switch", { name: whole })).toBeVisible();
    }
    // The status line per row is gone: the switch already says it.
    expect(screen.queryByText(/Never used in this firm|Used when the firm has no key/)).toBeNull();
    // Web search is marked optional.
    expect(within(screen.getByRole("region", { name: "Web search keys" })).getByText("Optional")).toBeVisible();
  });

  it("shows the saved keys without opening anything", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab();
    expect(await within(savedSection()).findByRole("switch", { name: "OpenAI provider" })).toBeVisible();
  });
});

describe("loading and failure", () => {
  it("offers nothing to press until the organization's keys are known", () => {
    mocks.getOrgApiKeys.mockReturnValue(new Promise(() => {}));
    renderTab();

    // The providers wait behind «Add provider», which cannot be pressed yet.
    // What each card's control is depends on the caller's role, so none is
    // drawn — and nothing claims a provider is on or off.
    const available = screen.getByRole("region", {
      name: "Available Providers",
    });
    expect(within(available).getByRole("button", { name: "Add provider" })).toBeDisabled();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByText(/^(On|Off)$/)).not.toBeInTheDocument();
  });

  it("offers a retry when the keys cannot be loaded", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(orgSettings({ openai: {} }));
    renderTab();

    expect(
      await screen.findByText(
        "The organization's model providers could not be loaded.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/network down/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("switch", { name: "OpenAI provider" }),
    ).toBeInTheDocument();
  });
});

describe("scan reading with LandingAI", () => {
  const card = () => screen.getByRole("region", { name: "Scan reading" });

  it("saves the organization's key, not the caller's own", async () => {
    const user = userEvent.setup();
    mocks.saveOrgApiKey.mockResolvedValue(orgSettings({ landingai: {} }));
    renderTab();

    await user.type(await screen.findByLabelText("LandingAI API key"), " synthetic-key ");
    await user.click(within(card()).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mocks.saveOrgApiKey).toHaveBeenCalledExactlyOnceWith(
        "org-1",
        "landingai",
        "synthetic-key",
        undefined,
      ),
    );
    expect(mocks.updateApiKey).not.toHaveBeenCalled();
    expect(screen.getByText(/sent in full to LandingAI/)).toBeInTheDocument();
  });

  it("turns the organization's key off without deleting it", async () => {
    const user = userEvent.setup();
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ landingai: {} }));
    mocks.setOrgApiKeyEnabled.mockResolvedValue(orgSettings({ landingai: { enabled: false } }));
    renderTab();

    const toggle = await within(card()).findByRole("switch", {
      name: "Turn on scan reading with LandingAI",
    });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    await waitFor(() =>
      expect(mocks.setOrgApiKeyEnabled).toHaveBeenCalledExactlyOnceWith("org-1", "landingai", false),
    );
    expect(mocks.saveOrgApiKey).not.toHaveBeenCalled();
  });

  it("is not repeated for a member: Features already says it, so this page leaves it out", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ landingai: {} }, { can_manage: false }));
    renderTab();

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Scan reading" })).toBeNull());
    expect(screen.queryByLabelText("LandingAI API key")).toBeNull();
  });
});

describe("the monthly limit per member", () => {
  it("is offered to a manager once the firm has a key", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab();
    expect(await screen.findByTestId("member-key-limits")).toHaveTextContent("org-1 not-owner");
  });

  it("tells it whether the viewer is the owner, whose own limit only the owner sets", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab({ viewerRole: "owner" });
    expect(await screen.findByTestId("member-key-limits")).toHaveTextContent("org-1 owner");
  });

  it("is not offered while loading, before the firm has a key, or to a member", async () => {
    mocks.getOrgApiKeys.mockResolvedValueOnce(orgSettings({}));
    const first = renderTab();
    await screen.findByRole("region", { name: "AI keys of Acme LLP" });
    expect(screen.queryByTestId("member-key-limits")).toBeNull();
    first.unmount();

    mocks.getOrgApiKeys.mockResolvedValueOnce(
      orgSettings({ openai: {} }, { can_manage: false }),
    );
    renderTab();
    await screen.findByRole("region", { name: "AI keys of Acme LLP" });
    expect(screen.queryByRole("switch", { name: "OpenAI provider" })).toBeNull();
    expect(screen.queryByTestId("member-key-limits")).toBeNull();
  });
});

describe("the use of the firm's keys", () => {
  it("is shown to a manager, for this firm, once the firm has a key", async () => {
    mocks.getOrgApiKeys.mockResolvedValue(orgSettings({ openai: {} }));
    renderTab();
    expect(await screen.findByTestId("api-key-usage")).toHaveTextContent("org-1");
  });

  it("is not shown to a member, nor before the firm has a key", async () => {
    mocks.getOrgApiKeys.mockResolvedValueOnce(orgSettings({}));
    const first = renderTab();
    await screen.findByRole("region", { name: "AI keys of Acme LLP" });
    expect(screen.queryByTestId("api-key-usage")).toBeNull();
    first.unmount();

    mocks.getOrgApiKeys.mockResolvedValueOnce(
      orgSettings({ openai: {} }, { can_manage: false }),
    );
    renderTab();
    await screen.findByRole("region", { name: "AI keys of Acme LLP" });
    expect(screen.queryByTestId("api-key-usage")).toBeNull();
  });
});
