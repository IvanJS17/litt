import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKeyStatus, OrgModelDefaults } from "@/app/lib/mikeApi";
import { OrganizationModelsSearch } from "./OrganizationModelsSearch";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  offered: vi.fn(),
  role: "owner" as "owner" | "member",
  notifyError: vi.fn(),
  keys: null as unknown,
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("./OrganizationSettingsShell", () => ({
  organizationSettingsHref: (orgId: string) => `/organizations/${orgId}/settings`,
  useOrganizationSettings: () => ({ orgId: "org-1", org: { id: "org-1", role: mocks.role } }),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getOrgModelDefaults: mocks.get,
  updateOrgModelDefaults: mocks.update,
  getOrgOfferedModels: mocks.offered,
}));
// The firm holds a Claude key and a Brave key.
const FIRM_STATUS = {
  claude: true,
  // The keys alone would make OpenAI models look available; the server's list decides.
  openai: true,
  brave: true,
  sources: { claude: "org", brave: "org" },
} as unknown as ApiKeyStatus;
vi.mock("@/app/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ orgApiKeys: { keys: mocks.keys ?? FIRM_STATUS, router_models: {} } }),
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notifyError }));
vi.mock("@/app/hooks/useConfiguredModels", () => ({ useConfiguredModels: () => [] }));

const NOTHING_SET: OrgModelDefaults = {
  models: { title_model: null, tabular_model: null, memory_curator_model: null },
  donna_model: null,
  donna_status: "no_model",
  web_search: { enabled: true, backend: null },
  can_manage: true,
  effective_tabular_model: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = "owner";
  mocks.keys = null;
  mocks.get.mockResolvedValue(NOTHING_SET);
  mocks.offered.mockResolvedValue({ models: ["claude-sonnet-5-5"], donnaModels: ["claude-sonnet-5-5"] });
});

describe("OrganizationModelsSearch: Donna's model", () => {
  const rowOf = async () => (await screen.findByText("Model for channel work")).closest("div")!.parentElement!;

  it("explains itself in one line and sets the one model of Donna's channel work, among those the firm's own key runs", async () => {
    mocks.offered.mockResolvedValue({ models: ["claude-sonnet-5-5", "gpt-6.1-sol"], donnaModels: ["claude-sonnet-5-5"] });
    mocks.update.mockResolvedValue({ ...NOTHING_SET, donna_model: "claude-sonnet-5-5", donna_status: "ready" });
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);
    expect(await screen.findByText(/What is this\? The model Donna uses for what arrives with no person behind it/)).toBeInTheDocument();
    const row = await rowOf();
    const trigger = await waitFor(() => {
      const button = within(row).getByRole("button");
      expect(button).toBeEnabled();
      return button;
    });
    await user.click(trigger);
    expect(screen.queryByRole("menuitem", { name: /GPT/ })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: /Sonnet/ }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("org-1", { donna_model: "claude-sonnet-5-5" }));
  });

  it("says the firm needs a key of its own when none can run Donna's model", async () => {
    mocks.offered.mockResolvedValue({ models: ["claude-sonnet-5-5"], donnaModels: [] });
    render(<OrganizationModelsSearch />);
    expect(await screen.findByText(/Save a key of the firm's own in Firm keys/)).toBeInTheDocument();
  });

  it("says what happens with no model, and shows nothing of it to a member", async () => {
    const { unmount } = render(<OrganizationModelsSearch />);
    expect(await screen.findByText(/Without a model, mail sent direct to Donna still creates the request, but Donna does not work on it/)).toBeInTheDocument();
    unmount();
    mocks.role = "member";
    render(<OrganizationModelsSearch />);
    await waitFor(() => expect(screen.queryByText("Model for channel work")).toBeNull());
  });
});

describe("OrganizationModelsSearch", () => {
  it("sets a default model for a task, among the models the firm's keys can run", async () => {
    mocks.update.mockResolvedValue({
      ...NOTHING_SET,
      models: { ...NOTHING_SET.models, tabular_model: "claude-sonnet-5-5" },
    });
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith("org-1", expect.anything()));

    const row = (await screen.findByText("Tabular review model")).closest("div")!.parentElement!;
    const trigger = await waitFor(() => {
      const button = within(row).getByRole("button");
      expect(button).toBeEnabled();
      return button;
    });
    await user.click(trigger);
    // The picker lists what the server says the firm offers, nothing else.
    expect(mocks.offered).toHaveBeenCalledWith("org-1", expect.anything());
    expect(screen.queryByRole("menuitem", { name: /GPT/ })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: /Sonnet/ }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("org-1", { tabular_model: "claude-sonnet-5-5" }));
  });

  it("turns web search off for the firm's space, and offers only services the firm has a key for", async () => {
    mocks.update.mockResolvedValue({ ...NOTHING_SET, web_search: { enabled: false, backend: null } });
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);

    await user.click(await screen.findByRole("button", { name: /^Search service(?: |$)/ }));
    expect(screen.getByRole("menuitemradio", { name: /Brave Search/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: /Tavily/ })).toBeNull();
    await user.keyboard("{Escape}");

    const toggle = screen.getByRole("switch", { name: "Allow web search in the firm's space" });
    await waitFor(() => expect(toggle).toBeEnabled());
    await user.click(toggle);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("org-1", { web_search: { enabled: false } }));
  });

  it("does not offer a search service whose firm key is switched off", async () => {
    mocks.keys = { ...FIRM_STATUS, enabled: { brave: false } };
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);
    await user.click(await screen.findByRole("button", { name: /^Search service(?: |$)/ }));
    expect(screen.queryByRole("menuitemradio", { name: /Brave Search/ })).toBeNull();
  });

  it("offers no subagent model: chat subagents run on the user's own routes", async () => {
    render(<OrganizationModelsSearch />);
    await screen.findByText("Tabular review model");
    expect(screen.queryByText("Subagents")).toBeNull();
  });

  it("says when the firm's settings or its model list could not be read, and reads them again on «Retry»", async () => {
    mocks.get.mockRejectedValueOnce(new Error("boom"));
    mocks.offered.mockRejectedValueOnce(new Error("boom"));
    render(<OrganizationModelsSearch />);
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(2));
    const calls = mocks.notifyError.mock.calls.map(([, options]) => options);
    expect(calls.map((options) => options.dedupeKey).sort()).toEqual(["firm-model-defaults", "firm-offered-models"]);
    for (const options of calls) options.onRetry();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(mocks.offered).toHaveBeenCalledTimes(2);
  });

  it("chooses one search service for the whole firm", async () => {
    mocks.update.mockResolvedValue({ ...NOTHING_SET, web_search: { enabled: true, backend: "brave" } });
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);
    await user.click(await screen.findByRole("button", { name: /^Search service(?: |$)/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /Brave Search/ }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("org-1", { web_search: { backend: "brave" } }),
    );
  });

  it("keeps a saved service whose firm key was switched off visible as unavailable, and lets it be changed or cleared", async () => {
    mocks.keys = { ...FIRM_STATUS, enabled: { brave: false } };
    mocks.get.mockResolvedValue({ ...NOTHING_SET, web_search: { enabled: true, backend: "brave" } });
    mocks.update.mockResolvedValue(NOTHING_SET);
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);
    const trigger = await screen.findByRole("button", { name: /^Search service(?: |$)/ });
    await waitFor(() => expect(trigger).toBeEnabled());
    expect(trigger).toHaveTextContent("Brave Search (unavailable)");
    await user.click(trigger);
    await user.click(screen.getByRole("menuitemradio", { name: "Each person chooses" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("org-1", { web_search: { backend: null } }),
    );
  });

  it("tells a member why there is nothing to change and leads back to general settings", async () => {
    mocks.role = "member";
    const user = userEvent.setup();
    render(<OrganizationModelsSearch />);
    expect(mocks.get).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Back to General" }));
    expect(mocks.push).toHaveBeenCalledWith("/organizations/org-1/settings");
  });
});
