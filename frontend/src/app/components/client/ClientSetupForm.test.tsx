import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import { ClientSetupForm } from "./ClientSetupForm";

// The form a client's invitation opens (docs/client-accounts.md, C7-4): password, the QR code and code of the second factor, the
// client terms. The server judges every field; the page tells which one was wrong next to it and never shows the server's prose.
const mocks = vi.hoisted(() => ({
    getClientTotpSetup: vi.fn(),
    completeClientInvitation: vi.fn(),
    notifyError: vi.fn(),
    replace: vi.fn(),
}));
// One router object for every render, as Next gives (an effect that depends on it must not run again).
const router = vi.hoisted(() => ({ replace: mocks.replace, push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getClientTotpSetup: mocks.getClientTotpSetup,
    completeClientInvitation: mocks.completeClientInvitation,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: mocks.notifyError,
}));

const SETUP = {
    secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    otpauth_uri: "otpauth://totp/LiTT%20(Despacho%20Aurora)?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=LiTT",
    qr_code: "data:image/svg+xml;base64,PHN2Zy8+",
    terms_version: "2026-12-20",
    firm_name: "Despacho Aurora",
};
const api = (status: number, code: string, params?: Record<string, string>) => new MikeApiError({ message: "x", status, code, params: params ?? null });

async function fill(user: ReturnType<typeof userEvent.setup>, { password = "una contraseña larga y buena", code = "123 456", terms = true } = {}) {
    await user.type(await screen.findByLabelText("Password"), password);
    await user.type(screen.getByLabelText("6-digit code"), code);
    if (terms) await user.click(screen.getByRole("checkbox"));
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getClientTotpSetup.mockResolvedValue(SETUP);
    mocks.completeClientInvitation.mockResolvedValue(undefined);
});

describe("ClientSetupForm", () => {
    it("shows a loading state, then the password, the QR code with its alternative text and the key to type by hand, the code and the terms with their version", async () => {
        let resolve!: (value: unknown) => void;
        mocks.getClientTotpSetup.mockReturnValue(new Promise((done) => (resolve = done)));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        expect(screen.getByRole("status")).toHaveTextContent("Preparing two-step verification");
        resolve(SETUP);
        expect(await screen.findByRole("heading", { name: "Create your access" })).toBeInTheDocument();
        expect(screen.getByRole("img", { name: "QR code for your authenticator app" })).toHaveAttribute("src", SETUP.qr_code);
        expect(screen.getByText(SETUP.secret)).toBeInTheDocument();
        expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "new-password");
        expect(screen.getByLabelText("6-digit code")).toHaveAttribute("autocomplete", "one-time-code");
        expect(screen.getByLabelText(/I accept the client terms \(version 2026-12-20\)/)).not.toBeChecked();
        expect(screen.getByRole("link", { name: "Read the terms" })).toHaveAttribute("href", "/client/terms");
        expect(mocks.getClientTotpSetup).toHaveBeenCalledWith("tok-en", expect.any(AbortSignal));
    });

    it("does not send anything until the terms are accepted, and says so next to the checkbox", async () => {
        const user = userEvent.setup();
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user, { terms: false });
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Accept the terms to continue.");
        expect(mocks.completeClientInvitation).not.toHaveBeenCalled();
    });

    it("sends the password, the code without its spaces and the server's terms version, then goes to the portal", async () => {
        const user = userEvent.setup();
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/client"));
        expect(mocks.completeClientInvitation).toHaveBeenCalledWith("tok-en", { password: "una contraseña larga y buena", totp_code: "123456", accepted_terms_version: "2026-12-20" });
    });

    it.each([
        ["too_short", "The password must be at least 12 characters."],
        ["too_long", "The password can be up to 128 characters."],
        ["same_as_email", "The password cannot be your email."],
    ])("tells a password refused for «%s» next to the field, marks it invalid and keeps what was typed", async (reason, text) => {
        const user = userEvent.setup();
        mocks.completeClientInvitation.mockRejectedValue(api(400, "client_password_invalid", { reason }));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        expect(await screen.findByText(text)).toBeInTheDocument();
        const field = screen.getByLabelText("Password");
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(field).toHaveValue("una contraseña larga y buena");
        expect(mocks.notifyError).not.toHaveBeenCalled();
        expect(mocks.replace).not.toHaveBeenCalled();
    });

    it("tells a wrong code next to the code field", async () => {
        const user = userEvent.setup();
        mocks.completeClientInvitation.mockRejectedValue(api(400, "client_totp_code_invalid"));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        expect(await screen.findByText(/The code is not correct\. Check that your phone has the right time/)).toBeInTheDocument();
        expect(screen.getByLabelText("6-digit code")).toHaveAttribute("aria-invalid", "true");
    });

    it("says an invitation used or withdrawn meanwhile can no longer be used, and that the terms moved", async () => {
        const user = userEvent.setup();
        mocks.completeClientInvitation.mockRejectedValueOnce(api(409, "client_invitation_not_open"));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        expect(await screen.findByText("This invitation can no longer be used. Ask Despacho Aurora for a new invitation.")).toBeInTheDocument();
        mocks.completeClientInvitation.mockRejectedValueOnce(api(400, "client_terms_version_mismatch"));
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        expect(await screen.findByText("The terms changed. Reload the page to read them.")).toBeInTheDocument();
    });

    it("reports any other failure once, through notifyError, and shows no server text", async () => {
        const user = userEvent.setup();
        mocks.completeClientInvitation.mockRejectedValue(Object.assign(new Error("secret db detail"), { status: 500 }));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
        expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Could not create your access." });
        expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Create my access" })).toBeEnabled();
    });

    it("disables the button while it saves", async () => {
        const user = userEvent.setup();
        let finish!: () => void;
        mocks.completeClientInvitation.mockReturnValue(new Promise<void>((done) => (finish = done)));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        await fill(user);
        await user.click(screen.getByRole("button", { name: "Create my access" }));
        expect(await screen.findByRole("button", { name: "Creating your access" })).toBeDisabled();
        finish();
        await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
    });

    it("says the terms are pending when the server says so, and offers no form", async () => {
        mocks.getClientTotpSetup.mockRejectedValue(api(409, "client_terms_pending"));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        expect(await screen.findByRole("heading", { name: "The client terms are not available yet" })).toBeInTheDocument();
        expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
        expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("says an invitation that is not open, or names nothing, can no longer be used", async () => {
        mocks.getClientTotpSetup.mockRejectedValue(api(409, "client_invitation_not_open"));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        expect(await screen.findByRole("alert")).toHaveTextContent("This invitation can no longer be used. Ask Despacho Aurora for a new invitation.");
    });

    it("reports a failure to prepare once and offers one retry", async () => {
        const user = userEvent.setup();
        mocks.getClientTotpSetup.mockRejectedValueOnce(Object.assign(new Error("boom"), { status: 500 }));
        render(<ClientSetupForm token="tok-en" firmName="Despacho Aurora" />);
        expect(await screen.findByRole("alert")).toHaveTextContent("Could not prepare two-step verification.");
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole("button", { name: "Retry" }));
        expect(await screen.findByRole("heading", { name: "Create your access" })).toBeInTheDocument();
        expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    });

    it("reads in Spanish", async () => {
        const user = userEvent.setup();
        mocks.completeClientInvitation.mockRejectedValue(api(400, "client_password_invalid", { reason: "too_short" }));
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <ClientSetupForm token="tok-en" firmName="Despacho Aurora" />
            </IntlClientProvider>,
        );
        expect(await screen.findByRole("heading", { name: "Crea tu acceso" })).toBeInTheDocument();
        expect(screen.getByRole("img", { name: "Código QR para tu app de autenticación" })).toBeInTheDocument();
        expect(screen.getByLabelText(/Acepto los términos para clientes \(versión 2026-12-20\)/)).toBeInTheDocument();
        await user.type(screen.getByLabelText("Contraseña"), "una contraseña larga y buena");
        await user.type(screen.getByLabelText("Código de 6 dígitos"), "123456");
        await user.click(screen.getByRole("checkbox"));
        await user.click(screen.getByRole("button", { name: "Crear mi acceso" }));
        expect(await screen.findByText("La contraseña debe tener al menos 12 caracteres.")).toBeInTheDocument();
    });
});
