import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientConnection } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import { ClientPortalConnections } from "./ClientPortalConnections";

// «Apps conectadas» of the client's portal (docs/client-accounts.md, C7-6): the AI apps connected to the person's matter, what each may do,
// when it was last used, and removing its access. The calls are mocked; the server decides which connections are theirs.
const mocks = vi.hoisted(() => ({ list: vi.fn(), revoke: vi.fn(), notifyError: vi.fn(), end: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getClientConnections: mocks.list,
    revokeClientConnection: mocks.revoke,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: mocks.notifyError,
}));

const URL_ = "https://mcp.litt.example/client-mcp";
const claude = (over: Partial<ClientConnection> = {}): ClientConnection => ({
    id: "g1", client_id: "https://claude.ai/x", client_name: "Claude", app: "claude", scopes: ["litt.client.read", "litt.client.send"],
    created_at: "2026-12-10T12:00:00Z", last_used_at: "2026-12-12T12:00:00Z", expires_at: "2027-03-10T12:00:00Z", ...over,
});
const other = (): ClientConnection => claude({ id: "g2", client_name: "Mi app", app: null, scopes: ["litt.client.read"], last_used_at: null });
const err = (status: number, code?: string) => new MikeApiError({ message: "x", status, code });
const renderIt = (locale: "en-US" | "es-MX" = "en-US") => {
    const tree = <ClientPortalConnections onAccessEnd={mocks.end} />;
    return render(locale === "es-MX" ? <IntlClientProvider locale="es-MX" messages={esMX as never}>{tree}</IntlClientProvider> : tree);
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue({ connections: [claude(), other()], server_url: URL_ });
    mocks.revoke.mockResolvedValue(undefined);
});

describe("«Apps conectadas»", () => {
    it("lists each app with what it may do and its dates, says signing out does not disconnect, and gives the address to connect another", async () => {
        renderIt();
        expect(await screen.findByRole("heading", { name: "Connected apps" })).toBeInTheDocument();
        expect(screen.getByText("Signing out of the portal does not disconnect your apps. Remove their access here.")).toBeInTheDocument();
        const items = await screen.findAllByTestId("portal-connection");
        expect(items).toHaveLength(2);
        expect(within(items[0]).getByText("Claude")).toBeInTheDocument();
        expect(within(items[0]).getByText("Ask Donna and read your pieces and requests")).toBeInTheDocument();
        expect(within(items[0]).getByText("Send drafts to your lawyer")).toBeInTheDocument();
        expect(within(items[0]).getByText(/Last used: December 12, 2026/)).toBeInTheDocument();
        expect(within(items[1]).queryByText("Send drafts to your lawyer")).not.toBeInTheDocument();
        expect(within(items[1]).getByText("Not used yet")).toBeInTheDocument();
        expect(screen.getByTestId("portal-connections-url")).toHaveTextContent(URL_);
        expect(screen.getByText("These apps are services of their providers, not of LiTT or of your firm.")).toBeInTheDocument();
    });

    it("speaks Spanish", async () => {
        renderIt("es-MX");
        expect(await screen.findByRole("heading", { name: "Apps conectadas" })).toBeInTheDocument();
        expect((await screen.findAllByRole("button", { name: "Quitar acceso" })).length).toBe(2);
    });

    it("says there are none, with the address still shown", async () => {
        mocks.list.mockResolvedValue({ connections: [], server_url: URL_ });
        renderIt();
        expect(await screen.findByText("You have no connected apps.")).toBeInTheDocument();
        expect(screen.getByTestId("portal-connections-url")).toHaveTextContent(URL_);
    });

    it("asks before removing, removes only that app, and cancelling leaves it", async () => {
        const user = userEvent.setup();
        renderIt();
        const items = await screen.findAllByTestId("portal-connection");
        await user.click(within(items[0]).getByRole("button", { name: "Remove access" }));
        expect(screen.getByText("Remove Claude's access? Its next request will be refused.")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Cancel" }));
        expect(mocks.revoke).not.toHaveBeenCalled();
        await user.click(within(items[0]).getByRole("button", { name: "Remove access" }));
        await user.click(screen.getByRole("button", { name: "Yes, remove access" }));
        await waitFor(() => expect(mocks.revoke).toHaveBeenCalledWith("g1"));
        await waitFor(() => expect(screen.getAllByTestId("portal-connection")).toHaveLength(1));
        expect(screen.queryByText("Claude")).not.toBeInTheDocument();
    });

    it("reads the list again when the app was already gone (404), tells a failure with a way to retry, and hands a lost session to the page", async () => {
        const user = userEvent.setup();
        renderIt();
        const items = await screen.findAllByTestId("portal-connection");
        mocks.revoke.mockRejectedValueOnce(err(404, "connection_not_found"));
        mocks.list.mockResolvedValueOnce({ connections: [other()], server_url: URL_ });
        await user.click(within(items[0]).getByRole("button", { name: "Remove access" }));
        await user.click(screen.getByRole("button", { name: "Yes, remove access" }));
        await waitFor(() => expect(screen.getAllByTestId("portal-connection")).toHaveLength(1));
        expect(mocks.list).toHaveBeenCalledTimes(2);

        mocks.revoke.mockRejectedValueOnce(new Error("boom"));
        await user.click(screen.getByRole("button", { name: "Remove access" }));
        await user.click(screen.getByRole("button", { name: "Yes, remove access" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ action: "remove this app's access" })));

        mocks.revoke.mockRejectedValueOnce(err(401, "client_session_required"));
        await user.click(screen.getByRole("button", { name: "Yes, remove access" }));
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
    });

    it("is not shown at all where the server offers no connections (404)", async () => {
        mocks.list.mockRejectedValue(err(404));
        const { container } = renderIt();
        await waitFor(() => expect(mocks.list).toHaveBeenCalled());
        await waitFor(() => expect(container).toBeEmptyDOMElement());
    });

    it("tells a failure to load with a retry, and hands a lost session or new terms to the page", async () => {
        const user = userEvent.setup();
        mocks.list.mockRejectedValueOnce(new Error("boom"));
        renderIt();
        expect(await screen.findByText("Your connected apps could not be loaded.")).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findAllByTestId("portal-connection")).toHaveLength(2);
        mocks.list.mockRejectedValueOnce(err(401, "client_session_required"));
        renderIt();
        await waitFor(() => expect(mocks.end).toHaveBeenCalledWith({ kind: "signed_out" }));
    });
});
