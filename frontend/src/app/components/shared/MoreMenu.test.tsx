import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const signOut = vi.fn();
vi.mock("@/app/contexts/AuthContext", () => ({ useAuth: () => ({ signOut }) }));

const setWorkspace = vi.fn();
const firm = { id: "org-1", name: "Montes y Salas Abogados" };
vi.mock("@/app/contexts/WorkspaceContext", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/contexts/WorkspaceContext")>()),
    useWorkspace: () => ({
        workspaceId: "org-1",
        organizations: [firm],
        activeOrganization: firm,
        personalWorkspaceDisabled: false,
        setWorkspace,
    }),
}));
vi.mock("@/app/components/shared/WorkspaceMenuIcon", () => ({ WorkspaceMenuIcon: () => null }));
const notifyWorkspaceSwitched = vi.fn();
vi.mock("@/app/hooks/useItemWorkspace", () => ({ notifyWorkspaceSwitched: (name: string) => notifyWorkspaceSwitched(name) }));
const notifyError = vi.fn();
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }));

import { MoreMenu } from "./MoreMenu";

let wide = false;
function renderMenu() {
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(min-width: 768px)" ? wide : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    }));
    return render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <MoreMenu />
        </IntlClientProvider>,
    );
}

describe("MoreMenu", () => {
    beforeEach(() => {
        wide = false;
        vi.clearAllMocks();
    });

    afterEach(() => vi.unstubAllGlobals());

    it("lists the tools the tabs leave out and the account", () => {
        renderMenu();
        for (const [name, href] of [
            ["Skills", "/skills"],
            ["Playbooks", "/playbooks"],
            ["IDE", "/ide"],
            ["Ajustes", "/settings/menu"],
            ["Ayuda", "/help"],
        ]) {
            expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
        }
        expect(screen.getByRole("link", { name: "Ajustes del despacho" })).toHaveAttribute(
            "href",
            expect.stringContaining("org-1"),
        );
        expect(router.replace).not.toHaveBeenCalled();
    });

    it("leads home from 768 px, where the sidebar has all of it", () => {
        wide = true;
        renderMenu();
        expect(router.replace).toHaveBeenCalledWith("/assistant");
    });

    it("switches to another workspace and opens it at its home", () => {
        renderMenu();
        fireEvent.click(screen.getByRole("button", { name: /Montes y Salas Abogados/ }));
        fireEvent.click(screen.getByRole("radio", { name: "Mi espacio personal" }));
        expect(setWorkspace).toHaveBeenCalledWith("personal");
        expect(notifyWorkspaceSwitched).toHaveBeenCalledWith("Personal");
        expect(router.push).toHaveBeenCalledWith("/assistant");
    });

    it("keeps the open workspace when it is picked again", () => {
        renderMenu();
        fireEvent.click(screen.getByRole("button", { name: /Montes y Salas Abogados/ }));
        const current = screen.getByRole("radio", { name: /Montes y Salas Abogados/ });
        expect(current).toHaveAttribute("aria-checked", "true");
        fireEvent.click(current);
        expect(setWorkspace).not.toHaveBeenCalled();
    });

    it("signs out and leads to the sign-in page", async () => {
        signOut.mockResolvedValue(undefined);
        renderMenu();
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
        });
        expect(router.push).toHaveBeenCalledWith("/login");
    });

    it("says so when signing out fails, and offers to try again", async () => {
        signOut.mockRejectedValue(new Error("offline"));
        renderMenu();
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
        });
        expect(notifyError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ dedupeKey: "sign-out" }));
        expect(router.push).not.toHaveBeenCalled();
    });
});
