import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import esMX from "../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import ClientLandingPage from "./page";

// What a client sees after signing in (docs/client-accounts.md): a greeting and a way out, and nothing of the matter.
const mocks = vi.hoisted(() => ({ getClientSelf: vi.fn(), signOutClient: vi.fn(), acceptClientTerms: vi.fn(), notifyError: vi.fn(), replace: vi.fn() }));
// One router object for every render, as Next gives (an effect that depends on it must not run again).
const router = vi.hoisted(() => ({ replace: mocks.replace, push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getClientSelf: mocks.getClientSelf,
    signOutClient: mocks.signOutClient,
    acceptClientTerms: mocks.acceptClientTerms,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: mocks.notifyError,
}));
vi.mock("@/app/components/auth/AuthPageShell", () => ({ AuthPageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const SELF = { firm_name: "Despacho Aurora", name: "Ana Pérez" };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getClientSelf.mockResolvedValue(SELF);
    mocks.signOutClient.mockResolvedValue(undefined);
    mocks.acceptClientTerms.mockResolvedValue(undefined);
});

describe("the client landing", () => {
    it("shows a loading state, then the greeting and the firm, and nothing else of the matter", async () => {
        let resolve!: (value: unknown) => void;
        mocks.getClientSelf.mockReturnValue(new Promise((done) => (resolve = done)));
        render(<ClientLandingPage />);
        expect(screen.getByRole("heading", { name: "Loading your portal" })).toBeInTheDocument();
        resolve(SELF);
        expect(await screen.findByRole("heading", { name: "Hello Ana Pérez. Your portal will be available soon." })).toBeInTheDocument();
        expect(screen.getByText("Firm: Despacho Aurora")).toBeInTheDocument();
        expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Sign out"]);
    });

    it("greets in Spanish", async () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <ClientLandingPage />
            </IntlClientProvider>,
        );
        expect(await screen.findByRole("heading", { name: "Hola Ana Pérez. Tu portal estará disponible pronto." })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();
    });

    it("signs out and goes to the sign-in page, and treats a session already gone as signed out", async () => {
        const user = userEvent.setup();
        render(<ClientLandingPage />);
        await user.click(await screen.findByRole("button", { name: "Sign out" }));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/client/sign-in"));
        expect(mocks.signOutClient).toHaveBeenCalledTimes(1);
        mocks.replace.mockClear();
        mocks.signOutClient.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        await user.click(screen.getByRole("button", { name: "Sign out" }));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/client/sign-in"));
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("sends a person with no session to sign in, without reporting anything", async () => {
        mocks.getClientSelf.mockRejectedValue(new MikeApiError({ message: "x", status: 401, code: "client_session_required" }));
        render(<ClientLandingPage />);
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/client/sign-in"));
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("asks to accept the client terms again when the version moved, and shows the greeting after", async () => {
        const user = userEvent.setup();
        mocks.getClientSelf.mockRejectedValueOnce(new MikeApiError({ message: "x", status: 403, code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } }));
        render(<ClientLandingPage />);
        expect(await screen.findByRole("heading", { name: "Accept the terms to continue" })).toBeInTheDocument();
        expect(screen.getByText(/version 2027-01-15/)).toBeInTheDocument();
        expect(screen.queryByText(/Hello/)).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Accept the terms" }));
        expect(mocks.acceptClientTerms).toHaveBeenCalledWith("2027-01-15");
        expect(await screen.findByRole("heading", { name: /Hello Ana Pérez/ })).toBeInTheDocument();
    });

    it("lets a person sign out from the terms screen", async () => {
        const user = userEvent.setup();
        mocks.getClientSelf.mockRejectedValue(new MikeApiError({ message: "x", status: 403, code: "client_terms_acceptance_required", params: { terms_version: "2027-01-15" } }));
        render(<ClientLandingPage />);
        await user.click(await screen.findByRole("button", { name: "Sign out" }));
        await waitFor(() => expect(mocks.signOutClient).toHaveBeenCalled());
    });

    it("reports any other failure once, with one retry, and shows no detail", async () => {
        const user = userEvent.setup();
        mocks.getClientSelf.mockRejectedValueOnce(Object.assign(new Error("secret db detail"), { status: 500 }));
        render(<ClientLandingPage />);
        expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your portal.");
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Retry" }));
        expect(await screen.findByRole("heading", { name: /Hello Ana Pérez/ })).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    });
});
