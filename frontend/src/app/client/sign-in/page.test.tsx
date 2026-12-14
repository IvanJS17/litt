import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import ClientSignInPage from "./page";

// The sign-in of a client (docs/client-accounts.md): email, password and the code of the second factor; one sentence for any wrong
// field; no «forgot my password» (a person who lost their access asks the firm for a new invitation).
const mocks = vi.hoisted(() => ({ signInClient: vi.fn(), replace: vi.fn() }));
// One router object for every render, as Next gives (an effect that depends on it must not run again).
const router = vi.hoisted(() => ({ replace: mocks.replace, push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    signInClient: mocks.signInClient,
}));
vi.mock("@/app/components/auth/AuthPageShell", () => ({ AuthPageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText("Email"), "ana@cliente.example");
    await user.type(screen.getByLabelText("Password"), "una contraseña larga y buena");
    await user.type(screen.getByLabelText("Verification code"), "123 456");
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.signInClient.mockResolvedValue(undefined);
});

describe("the client sign-in page", () => {
    it("has the three fields with their autofill hints, and nothing about recovering a password by email", () => {
        render(<ClientSignInPage />);
        expect(screen.getByRole("heading", { name: "Sign in to the portal" })).toBeInTheDocument();
        expect(screen.getByLabelText("Email")).toHaveAttribute("autocomplete", "username");
        expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
        expect(screen.getByLabelText("Verification code")).toHaveAttribute("autocomplete", "one-time-code");
        expect(screen.getByText(/ask the firm to send you a new invitation/)).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /forgot/i })).not.toBeInTheDocument();
    });

    it("sends the three, with the code without its spaces, and goes to the portal", async () => {
        const user = userEvent.setup();
        render(<ClientSignInPage />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Sign in" }));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/client"));
        expect(mocks.signInClient).toHaveBeenCalledWith({ email: "ana@cliente.example", password: "una contraseña larga y buena", totp_code: "123456" });
    });

    it("says ONE sentence for any wrong field, with the same words whatever the server says", async () => {
        const user = userEvent.setup();
        mocks.signInClient.mockRejectedValue(new MikeApiError({ message: "no such email", status: 401, code: "client_sign_in_failed" }));
        render(<ClientSignInPage />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Sign in" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("The email, the password or the code is not correct.");
        expect(screen.queryByText(/no such email/)).not.toBeInTheDocument();
        expect(mocks.replace).not.toHaveBeenCalled();
        expect(screen.getByLabelText("Password")).toHaveValue("una contraseña larga y buena");
    });

    it("says it plainly when it is limited (429), without a word about the account, and shows no server text for a failure", async () => {
        const user = userEvent.setup();
        mocks.signInClient.mockRejectedValueOnce(new MikeApiError({ message: "Too many sign-in attempts. Please try again later.", status: 429, code: "rate_limited" }));
        render(<ClientSignInPage />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Sign in" }));
        expect(await screen.findByRole("alert")).toBeInTheDocument();
        expect(screen.getByRole("alert")).not.toHaveTextContent("The email, the password or the code is not correct.");
        mocks.signInClient.mockRejectedValueOnce(Object.assign(new Error("secret db detail"), { status: 500 }));
        await user.click(screen.getByRole("button", { name: "Sign in" }));
        await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
        expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
    });

    it("disables the button while it signs in", async () => {
        const user = userEvent.setup();
        let finish!: () => void;
        mocks.signInClient.mockReturnValue(new Promise<void>((done) => (finish = done)));
        render(<ClientSignInPage />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Sign in" }));
        expect(await screen.findByRole("button", { name: "Signing in" })).toBeDisabled();
        finish();
        await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
    });

    it("reads in Spanish", async () => {
        const user = userEvent.setup();
        mocks.signInClient.mockRejectedValue(new MikeApiError({ message: "x", status: 401, code: "client_sign_in_failed" }));
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <ClientSignInPage />
            </IntlClientProvider>,
        );
        expect(screen.getByRole("heading", { name: "Entrar al portal" })).toBeInTheDocument();
        await user.type(screen.getByLabelText("Correo electrónico"), "ana@cliente.example");
        await user.type(screen.getByLabelText("Contraseña"), "una contraseña larga y buena");
        await user.type(screen.getByLabelText("Código de verificación"), "123456");
        await user.click(screen.getByRole("button", { name: "Entrar" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("El correo, la contraseña o el código no son correctos.");
    });
});
