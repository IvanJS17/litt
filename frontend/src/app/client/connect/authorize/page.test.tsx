import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientConnectConsent } from "@mike/contracts";
import esMX from "../../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import ClientConnectAuthorizePage from "./page";

// The consent page of the client's own AI app (docs/client-accounts.md, C7-6): under the CLIENT's session, it shows the app, where it
// returns to, what it asks, and the fixed notice that the app is its provider's. The calls are mocked; the server's own checks are in
// backend clientMcp.routes.test.ts.
const h = vi.hoisted(() => ({
    router: { replace: vi.fn() },
    params: new URLSearchParams("request=req-1"),
    get: vi.fn(),
    decide: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => h.router, useSearchParams: () => h.params }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getClientConnectRequest: h.get,
    decideClientConnect: h.decide,
}));
vi.mock("@/app/components/auth/AuthPageShell", () => ({ AuthPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const CONSENT: ClientConnectConsent = {
    client: { id: "litt_dcr_x", name: "Claude", kind: "dcr", app: null, uri: null, redirect_uri: "https://claude.ai/api/mcp/auth_callback", redirect_host: "claude.ai", loopback_only: false },
    scopes: ["litt.client.read", "litt.client.send"],
};
const assign = vi.fn();
const err = (status: number, code: string, params?: Record<string, unknown>) => new MikeApiError({ message: "x", status, code, params: params as never });

beforeEach(() => {
    vi.clearAllMocks();
    h.params = new URLSearchParams("request=req-1");
    h.get.mockResolvedValue(CONSENT);
    h.decide.mockResolvedValue({ redirect_url: "https://claude.ai/api/mcp/auth_callback?code=c" });
    Object.defineProperty(window, "location", { value: { assign, search: "" }, writable: true });
});

describe("the consent page of the client's own AI app", () => {
    it("shows the app, where it returns to and the provider notice; reading is chosen and required, sending is the person's to add", async () => {
        render(<ClientConnectAuthorizePage />);
        expect(await screen.findByRole("heading", { name: "Connect Claude to your portal" })).toBeInTheDocument();
        expect(screen.getByText(/claude\.ai/)).toBeInTheDocument();
        expect(screen.getByText("Claude is a service of its provider, not of LiTT or of your firm. Everything the app reads from your portal is sent to that provider, which handles it under its own terms.")).toBeInTheDocument();
        expect(screen.queryByText(/runs on your own computer/)).not.toBeInTheDocument();
        const read = screen.getByLabelText(/Ask Donna questions/) as HTMLInputElement;
        const send = screen.getByLabelText(/Send your lawyer a draft/) as HTMLInputElement;
        expect([read.checked, read.disabled, send.checked, send.disabled]).toEqual([true, true, false, false]);
        expect(screen.getByText(/unreviewed draft until they review it/)).toBeInTheDocument();
        expect(h.get).toHaveBeenCalledWith("req-1", expect.any(AbortSignal));
    });

    it("speaks Spanish with the same notice", async () => {
        render(<IntlClientProvider locale="es-MX" messages={esMX as never}><ClientConnectAuthorizePage /></IntlClientProvider>);
        expect(await screen.findByRole("heading", { name: "Conecta Claude con tu portal" })).toBeInTheDocument();
        expect(screen.getByText(/es un servicio de su proveedor, no de LiTT ni de tu despacho/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Permitir" })).toBeInTheDocument();
    });

    it("warns when the app runs on the person's own machine", async () => {
        h.get.mockResolvedValue({ ...CONSENT, client: { ...CONSENT.client, loopback_only: true } });
        render(<ClientConnectAuthorizePage />);
        expect(await screen.findByText(/runs on your own computer/)).toBeInTheDocument();
    });

    it("allows with the permissions chosen and goes back to the app; sending is sent only when ticked", async () => {
        const user = userEvent.setup();
        render(<ClientConnectAuthorizePage />);
        await user.click(await screen.findByLabelText(/Send your lawyer a draft/));
        await user.click(screen.getByRole("button", { name: "Allow" }));
        await waitFor(() => expect(assign).toHaveBeenCalledWith("https://claude.ai/api/mcp/auth_callback?code=c"));
        expect(h.decide).toHaveBeenCalledWith("req-1", { decision: "approve", scopes: ["litt.client.read", "litt.client.send"] });
    });

    it("allows with reading only by default", async () => {
        const user = userEvent.setup();
        render(<ClientConnectAuthorizePage />);
        await user.click(await screen.findByRole("button", { name: "Allow" }));
        await waitFor(() => expect(h.decide).toHaveBeenCalledWith("req-1", { decision: "approve", scopes: ["litt.client.read"] }));
    });

    it("denies with nothing else", async () => {
        const user = userEvent.setup();
        render(<ClientConnectAuthorizePage />);
        await user.click(await screen.findByRole("button", { name: "Deny" }));
        await waitFor(() => expect(h.decide).toHaveBeenCalledWith("req-1", { decision: "deny" }));
    });

    it("lists only the permissions the app asked for", async () => {
        h.get.mockResolvedValue({ ...CONSENT, scopes: ["litt.client.read"] });
        render(<ClientConnectAuthorizePage />);
        await screen.findByLabelText(/Ask Donna questions/);
        expect(screen.queryByLabelText(/Send your lawyer a draft/)).not.toBeInTheDocument();
    });

    it("says the request expired for an expired request and for a link with no request", async () => {
        h.get.mockRejectedValue(err(404, "mcp_request_expired"));
        const { unmount } = render(<ClientConnectAuthorizePage />);
        expect(await screen.findByText(/connection request has expired/)).toBeInTheDocument();
        unmount();
        h.params = new URLSearchParams("");
        render(<ClientConnectAuthorizePage />);
        expect(await screen.findByText(/connection request has expired/)).toBeInTheDocument();
        expect(h.get).toHaveBeenCalledTimes(1);
    });

    it("sends a person with no session to sign in and back here, and one who must accept the new terms to the portal", async () => {
        h.get.mockRejectedValue(err(401, "client_session_required"));
        const first = render(<ClientConnectAuthorizePage />);
        await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith(`/client/sign-in?next=${encodeURIComponent("/client/connect/authorize?request=req-1")}`));
        first.unmount();
        h.get.mockRejectedValue(err(403, "client_terms_acceptance_required", { terms_version: "2027-01-15" }));
        render(<ClientConnectAuthorizePage />);
        await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith("/client"));
    });

    it("shows a failure to load, and a failure to decide that leaves the choice open; an expired decision and a lost session are handled", async () => {
        const user = userEvent.setup();
        h.get.mockRejectedValueOnce(new Error("boom"));
        const failed = render(<ClientConnectAuthorizePage />);
        expect(await screen.findByRole("alert")).toBeInTheDocument();
        failed.unmount();

        h.decide.mockRejectedValueOnce(new Error("boom"));
        render(<ClientConnectAuthorizePage />);
        await user.click(await screen.findByRole("button", { name: "Allow" }));
        expect(await screen.findByRole("alert")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
        expect(assign).not.toHaveBeenCalled();
    });

    it("sends a person whose session ended while deciding to sign in again, and says an expired decision expired", async () => {
        const user = userEvent.setup();
        h.decide.mockRejectedValueOnce(err(401, "client_session_required"));
        const first = render(<ClientConnectAuthorizePage />);
        await user.click(await screen.findByRole("button", { name: "Allow" }));
        await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith(expect.stringContaining("/client/sign-in?next=")));
        first.unmount();

        h.decide.mockRejectedValueOnce(err(404, "mcp_request_expired"));
        render(<ClientConnectAuthorizePage />);
        await user.click(await screen.findByRole("button", { name: "Allow" }));
        expect(await screen.findByText(/connection request has expired/)).toBeInTheDocument();
    });
});
