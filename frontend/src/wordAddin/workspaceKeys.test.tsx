/**
 * The pane decides models and keys with the workspace it is in, as the web
 * does: the firm's keys (plus the person's own where the firm allows them)
 * in a firm, the person's own in Personal.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../word-addin/src/taskpane/lib/errorReporting", () => ({
    reportNetworkFailure: vi.fn(),
    reportApiFailure: vi.fn(),
    reportError: vi.fn(),
}));

const { getWorkspaceKeys, workspace } = vi.hoisted(() => ({
    getWorkspaceKeys: vi.fn(),
    workspace: { workspaceId: "personal", ready: true },
}));
vi.mock("../../../word-addin/src/taskpane/api/mikeApi", () => ({ getWorkspaceKeys }));
vi.mock("../../../word-addin/src/taskpane/lib/addinWorkspace", () => ({
    useAddinWorkspace: () => workspace,
}));
const openExternalUrl = vi.hoisted(() => vi.fn());
vi.mock("../../../word-addin/src/taskpane/lib/openExternalUrl", () => ({
    WEB_APP_URL: "https://app.example.test",
    openExternalUrl,
}));

import { hasUsableModelKey, missingKeyAudience } from "@mike/client";
import {
    configureMikeApiClient,
    getWorkspaceKeys as realGetWorkspaceKeys,
} from "../../../word-addin/src/taskpane/api/client";
import { ApiKeyBanner } from "../../../word-addin/src/taskpane/components/shell/ApiKeyBanner";
import {
    noModelsReason,
    providerKeyStates,
} from "../../../word-addin/src/taskpane/lib/modelCatalog";

const ORG = "11111111-1111-4111-8111-111111111111";
const none = { claude: false, gemini: false, openai: false, mistral: false } as never;
const withClaude = { claude: true, gemini: false, openai: false, mistral: false } as never;
const keys = (status: unknown, extra: Record<string, unknown> = {}) => ({
    status,
    routerLists: null,
    canManage: false,
    allowPersonalAi: true,
    inOrganization: false,
    ...extra,
});

beforeEach(() => {
    sessionStorage.clear();
    getWorkspaceKeys.mockReset();
    openExternalUrl.mockReset();
    workspace.workspaceId = "personal";
});
afterEach(() => sessionStorage.clear());

describe("which workspace's keys the banner reads", () => {
    it("a managed account whose firm holds a key sees no banner", async () => {
        workspace.workspaceId = ORG;
        getWorkspaceKeys.mockResolvedValue(keys(withClaude, { inOrganization: true }));
        render(<ApiKeyBanner />);
        await waitFor(() => expect(getWorkspaceKeys).toHaveBeenCalledWith(ORG));
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("a firm without a key asks a member to ask whoever administers it, with no configure button", async () => {
        workspace.workspaceId = ORG;
        getWorkspaceKeys.mockResolvedValue(keys(none, { inOrganization: true, canManage: false }));
        render(<ApiKeyBanner />);
        expect(
            await screen.findByText("Ask whoever administers the firm to add a key."),
        ).toBeVisible();
        expect(screen.queryByRole("button", { name: /Set up/ })).toBeNull();
    });

    it("an administrator of a firm without a key is sent to the firm's keys, not to the personal ones", async () => {
        workspace.workspaceId = ORG;
        getWorkspaceKeys.mockResolvedValue(keys(none, { inOrganization: true, canManage: true }));
        render(<ApiKeyBanner />);
        await userEvent.click(await screen.findByRole("button", { name: "Set up the firm's API keys" }));
        expect(openExternalUrl).toHaveBeenCalledWith(
            `https://app.example.test/organizations/${ORG}/settings/providers`,
        );
    });

    it("Personal is unchanged: no key shows the old banner with its button", async () => {
        getWorkspaceKeys.mockResolvedValue(keys(none));
        render(<ApiKeyBanner />);
        expect(await screen.findByText("No AI provider key is set up.")).toBeVisible();
        await userEvent.click(screen.getByRole("button", { name: "Set up API keys" }));
        expect(openExternalUrl).toHaveBeenCalledWith("https://app.example.test/settings/byok");
    });

    it("switching workspace reads the keys again and never shows one workspace's answer under another", async () => {
        getWorkspaceKeys.mockImplementation(async (id: string) =>
            id === ORG ? keys(withClaude, { inOrganization: true }) : keys(none),
        );
        const view = render(<ApiKeyBanner />);
        expect(await screen.findByText("No AI provider key is set up.")).toBeVisible();

        workspace.workspaceId = ORG;
        view.rerender(<ApiKeyBanner />);
        // Not shown for the new workspace while its keys are still unread.
        expect(screen.queryByRole("status")).toBeNull();
        await waitFor(() => expect(getWorkspaceKeys).toHaveBeenLastCalledWith(ORG));
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("dismissing it for one workspace does not hide it in another", async () => {
        getWorkspaceKeys.mockResolvedValue(keys(none));
        const view = render(<ApiKeyBanner />);
        await userEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
        expect(screen.queryByRole("status")).toBeNull();
        workspace.workspaceId = ORG;
        getWorkspaceKeys.mockResolvedValue(keys(none, { inOrganization: true }));
        view.rerender(<ApiKeyBanner />);
        expect(await screen.findByRole("status")).toBeVisible();
    });

    it("an unreadable answer stays silent rather than nagging", async () => {
        getWorkspaceKeys.mockRejectedValue(new Error("offline"));
        render(<ApiKeyBanner />);
        await waitFor(() => expect(getWorkspaceKeys).toHaveBeenCalled());
        expect(screen.queryByRole("status")).toBeNull();
    });
});

describe("the shared rule", () => {
    it("tells no key from an unknown one", () => {
        expect(hasUsableModelKey(null)).toBeNull();
        expect(hasUsableModelKey(providerKeyStates(none))).toBe(false);
        expect(hasUsableModelKey(providerKeyStates(withClaude))).toBe(true);
        // A key that is switched off does not count.
        expect(
            hasUsableModelKey({ claude: { configured: true, enabled: false } }),
        ).toBe(false);
    });

    it("names who can fix it", () => {
        expect(missingKeyAudience(false, false)).toBe("personal");
        expect(missingKeyAudience(true, true)).toBe("firm-admin");
        expect(missingKeyAudience(true, false)).toBe("firm-member");
    });

    it("an empty picker in a firm says to ask the firm's administrators", () => {
        expect(noModelsReason(none, {}, { allowPersonalKeys: false })).toBe("org-api-keys");
        expect(noModelsReason(none, {}, { allowPersonalKeys: true })).toBe("org-api-keys-or-own");
        expect(noModelsReason(none, {})).toBe("api-keys");
    });

    it("a firm's key that is not usable yet points at the firm, not at the person's own keys", () => {
        // The server marks the firm's keys "org" in its `effective` answer; the add-in keeps that origin.
        const firmRouter = { ...(none as object), openrouter: true, sources: { openrouter: "org" } } as never;
        expect(providerKeyStates(firmRouter).openrouter).toMatchObject({ configured: true, source: "org" });
        expect(noModelsReason(firmRouter, {}, { allowPersonalKeys: false })).toBe("org-router-models");
        const firmOff = { ...(withClaude as object), sources: { claude: "org" }, enabled: { claude: false } } as never;
        expect(noModelsReason(firmOff, {}, { allowPersonalKeys: false })).toBe("org-providers-disabled");
        // The same state from the person's own key stays a personal reason.
        const ownRouter = { ...(none as object), openrouter: true, sources: { openrouter: "user" } } as never;
        expect(noModelsReason(ownRouter, {}, { allowPersonalKeys: false })).toBe("router-models");
        // A status without origins (Personal, older server) reads as unknown, not as the firm's.
        expect(providerKeyStates(withClaude).claude).toMatchObject({ configured: true, source: null });
    });
});

describe("getWorkspaceKeys", () => {
    const fetchMock = vi.fn<typeof fetch>();
    const json = (body: unknown) =>
        new Response(JSON.stringify(body), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        });
    beforeEach(() => {
        fetchMock.mockReset();
        configureMikeApiClient({
            baseUrl: "https://api.example.test",
            getAuthHeaders: async () => ({}),
            fetchImpl: fetchMock,
        });
    });

    it("reads the person's own keys in Personal", async () => {
        fetchMock.mockResolvedValue(json({ claude: true }));
        const result = await realGetWorkspaceKeys("personal");
        expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.example.test/user/api-keys");
        expect(result).toMatchObject({ inOrganization: false, status: { claude: true } });
    });

    it("reads what the firm runs on, with the firm's model lists and who may change it", async () => {
        fetchMock.mockResolvedValue(
            json({
                keys: { claude: true },
                effective: { openrouter: true },
                effective_router_models: { openrouter: ["x/y"] },
                allow_personal_keys: { ai: false, web_search: true, scan: true },
                can_manage: true,
            }),
        );
        const result = await realGetWorkspaceKeys(ORG);
        expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`https://api.example.test/orgs/${ORG}/api-keys`);
        expect(result).toEqual({
            status: { openrouter: true },
            routerLists: { openrouter: ["x/y"] },
            canManage: true,
            allowPersonalAi: false,
            inOrganization: true,
        });
    });
});
