import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import ClientTermsPage from "./page";

// The client terms page (docs/client-accounts.md): legal has not written the text, so it carries none. Outside production it says
// so; in production it does not exist (the firm's switch cannot be on while the terms are pending, so no client reaches it).
const mocks = vi.hoisted(() => ({
    notFound: vi.fn(() => {
        throw new Error("NEXT_NOT_FOUND");
    }),
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/app/components/auth/AuthPageShell", () => ({ AuthPageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
});

describe("the client terms page", () => {
    it("shows its title and that the text is pending legal review, and no terms text, in both languages", () => {
        const view = render(<ClientTermsPage />);
        expect(screen.getByRole("heading", { name: "Client terms" })).toBeInTheDocument();
        expect(screen.getByText("The text of these terms is pending legal review.")).toBeInTheDocument();
        view.unmount();
        render(
            <IntlClientProvider locale="es-MX" messages={esMX as never}>
                <ClientTermsPage />
            </IntlClientProvider>,
        );
        expect(screen.getByRole("heading", { name: "Términos para clientes" })).toBeInTheDocument();
        expect(screen.getByText("El texto de estos términos está pendiente de revisión legal.")).toBeInTheDocument();
        expect(mocks.notFound).not.toHaveBeenCalled();
    });

    it("does not exist in production", () => {
        vi.stubEnv("NODE_ENV", "production");
        expect(() => render(<ClientTermsPage />)).toThrow("NEXT_NOT_FOUND");
        expect(mocks.notFound).toHaveBeenCalled();
    });
});
