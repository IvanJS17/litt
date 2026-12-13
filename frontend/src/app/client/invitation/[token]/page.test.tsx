import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import esMX from "../../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import ClientInvitationPage from "./page";

// The page a client's invitation link opens (docs/client-accounts.md): the state and the firm's name, nothing to fill in.
const mocks = vi.hoisted(() => ({ getClientInvitationCheck: vi.fn(), notifyError: vi.fn(), token: "tok-en" }));
vi.mock("next/navigation", () => ({ useParams: () => ({ token: mocks.token }) }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getClientInvitationCheck: mocks.getClientInvitationCheck,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: mocks.notifyError,
}));
vi.mock("@/app/components/auth/AuthPageShell", () => ({ AuthPageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const notFound = () => Object.assign(new Error("Not found"), { name: "MikeApiError", status: 404, code: null });

beforeEach(() => {
    vi.clearAllMocks();
});

describe("the invitation page", () => {
    it("shows a loading state, then says the invitation is valid with the firm's name and offers nothing to do", async () => {
        let resolve!: (value: unknown) => void;
        mocks.getClientInvitationCheck.mockReturnValue(new Promise((done) => (resolve = done)));
        render(<ClientInvitationPage />);
        expect(screen.getByRole("heading", { name: "Checking your invitation" })).toBeInTheDocument();
        resolve({ state: "valid", firm_name: "Despacho Aurora" });
        expect(await screen.findByRole("heading", { name: "Your invitation is valid" })).toBeInTheDocument();
        expect(screen.getByText(/Despacho Aurora invited you to its client portal/)).toBeInTheDocument();
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        expect(mocks.getClientInvitationCheck).toHaveBeenCalledWith("tok-en", expect.any(AbortSignal));
    });

    it.each([
        ["expired", "This invitation has expired", /Ask Despacho Aurora to send you a new invitation/],
        ["used", "This invitation was already used", /talk to Despacho Aurora/],
        ["closed", "This invitation is no longer available", /talk to Despacho Aurora/],
    ])("says «%s» in words", async (state, title, body) => {
        mocks.getClientInvitationCheck.mockResolvedValue({ state, firm_name: "Despacho Aurora" });
        render(<ClientInvitationPage />);
        expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
        expect(screen.getByText(body)).toBeInTheDocument();
    });

    it("a link that names nothing is «not found», not a failure: nothing is reported", async () => {
        mocks.getClientInvitationCheck.mockRejectedValue(notFound());
        render(<ClientInvitationPage />);
        expect(await screen.findByRole("heading", { name: "We could not find this invitation" })).toBeInTheDocument();
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("any other failure is reported once, with one retry, and shows no detail", async () => {
        const user = userEvent.setup();
        mocks.getClientInvitationCheck.mockRejectedValueOnce(Object.assign(new Error("secret db detail"), { status: 500 }));
        mocks.getClientInvitationCheck.mockResolvedValue({ state: "valid", firm_name: "Despacho Aurora" });
        render(<ClientInvitationPage />);
        expect(await screen.findByRole("alert")).toHaveTextContent("Could not check the invitation.");
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Retry" }));
        expect(await screen.findByRole("heading", { name: "Your invitation is valid" })).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    });

    it("reads in Spanish", async () => {
        mocks.getClientInvitationCheck.mockResolvedValue({ state: "valid", firm_name: "Despacho Aurora" });
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <ClientInvitationPage />
            </IntlClientProvider>,
        );
        expect(await screen.findByRole("heading", { name: "Tu invitación es válida" })).toBeInTheDocument();
        expect(screen.getByText(/Despacho Aurora te invitó a su portal de clientes. El acceso se habilitará pronto/)).toBeInTheDocument();
        await waitFor(() => expect(mocks.getClientInvitationCheck).toHaveBeenCalledTimes(1));
    });
});
