import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";

let pathname = "/projects";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/app/contexts/WorkspaceContext", () => ({ useWorkspace: () => ({ workspaceId: "org-1" }) }));

import { MobileTabBar } from "./MobileTabBar";

function renderBar() {
    return render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <MobileTabBar />
        </IntlClientProvider>,
    );
}

describe("MobileTabBar", () => {
    beforeEach(() => {
        sessionStorage.clear();
        pathname = "/projects";
    });

    it("names the five places and marks the open one", () => {
        renderBar();
        const nav = screen.getByRole("navigation", { name: "Navegación principal" });
        const links = Array.from(nav.querySelectorAll("a"));
        expect(links.map((link) => link.textContent)).toEqual([
            "Asistente",
            "Proyectos",
            "Revisión tabular",
            "Biblioteca",
            "Más",
        ]);
        expect(screen.getByRole("link", { name: "Proyectos" })).toHaveAttribute("aria-current", "page");
        expect(screen.getByRole("link", { name: "Asistente" })).not.toHaveAttribute("aria-current");
    });

    it("counts Skills and Settings as «Más»", () => {
        pathname = "/settings/appearance";
        renderBar();
        expect(screen.getByRole("link", { name: "Más" })).toHaveAttribute("aria-current", "page");
    });

    it("reopens a tab where it was left", () => {
        sessionStorage.setItem("litt:mobile-tab:org-1:projects", "/projects/p1");
        pathname = "/assistant";
        renderBar();
        expect(screen.getByRole("link", { name: "Proyectos" })).toHaveAttribute("href", "/projects/p1");
        expect(screen.getByRole("link", { name: "Asistente" })).toHaveAttribute("href", "/assistant");
    });

    it("reloads the open tab's first page when tapped again at the top", () => {
        const refresh = vi.fn();
        window.addEventListener("litt:mobile-refresh", refresh);
        renderBar();
        fireEvent.click(screen.getByRole("link", { name: "Proyectos" }));
        expect(refresh).toHaveBeenCalledOnce();
        window.removeEventListener("litt:mobile-refresh", refresh);
    });

    it("steps aside, out of reach, in a conversation", () => {
        pathname = "/assistant/chat/c1";
        renderBar();
        const nav = screen.getByRole("navigation", { hidden: true });
        expect(nav).toHaveAttribute("data-hidden");
        expect(nav).toHaveAttribute("inert");
    });

    it("steps aside while a text field has the on-screen keyboard", () => {
        vi.stubGlobal("matchMedia", (query: string) => ({
            matches: query === "(pointer: coarse)",
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
        }));
        renderBar();
        const input = document.createElement("input");
        document.body.append(input);
        act(() => {
            input.focus();
            fireEvent.focusIn(input);
        });
        expect(screen.getByRole("navigation", { hidden: true })).toHaveAttribute("data-hidden");
        input.remove();
        vi.unstubAllGlobals();
    });
});
