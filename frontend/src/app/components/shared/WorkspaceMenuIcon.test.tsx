import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearOrganizationLogoCache } from "@/app/hooks/useOrganizationLogo";
import { avatarColour } from "@/app/components/ui/user-avatar";
import { WorkspaceMenuIcon } from "./WorkspaceMenuIcon";

const mocks = vi.hoisted(() => ({ getOrgLogo: vi.fn() }));

vi.mock("@/app/lib/mikeApi", () => ({ getOrgLogo: mocks.getOrgLogo }));
vi.mock("@mike/ui", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mike/ui")>()),
    LittMonogramPixel: () => <span data-testid="litt-monogram" />,
}));

const LOGO = "data:image/png;base64,AAAA";
const acme = (logo_updated_at: string | null) => ({
    id: "org-acme",
    name: "Acme LLP",
    logo_updated_at,
});

beforeEach(() => {
    vi.clearAllMocks();
    clearOrganizationLogoCache();
    mocks.getOrgLogo.mockResolvedValue(LOGO);
});

describe("WorkspaceMenuIcon", () => {
    it("is the app's monogram for the personal workspace", () => {
        render(<WorkspaceMenuIcon organization={null} />);
        expect(screen.getByTestId("litt-monogram")).toBeInTheDocument();
        expect(mocks.getOrgLogo).not.toHaveBeenCalled();
    });

    it("is the initial of a firm with no logo, on the colour of that firm alone", () => {
        const { container } = render(<WorkspaceMenuIcon organization={acme(null)} />);
        const initial = container.querySelector('[data-slot="workspace-menu-initial"]')!;
        expect(initial).toHaveTextContent("A");
        expect(initial).toHaveAttribute("aria-hidden", "true");
        expect(initial).toHaveClass(
            "h-4",
            "w-4",
            "rounded-full",
            "font-serif",
            "text-3xs",
            "text-white",
            avatarColour(null, "org-acme"),
        );
    });

    it("is the firm's own logo when it has one, holding its place while it loads", async () => {
        const { container } = render(<WorkspaceMenuIcon organization={acme("v1")} />);
        expect(container.querySelector('[data-slot="workspace-menu-logo-loading"]')).not.toBeNull();
        expect(container.querySelector('[data-slot="workspace-menu-initial"]')).toBeNull();
        await waitFor(() =>
            expect(container.querySelector('[data-slot="workspace-menu-logo"]')).toHaveAttribute("src", LOGO),
        );
    });

    it("falls back to the initial when the logo cannot be read", async () => {
        mocks.getOrgLogo.mockRejectedValue(new Error("gone"));
        const { container } = render(<WorkspaceMenuIcon organization={acme("v1")} />);
        await waitFor(() =>
            expect(container.querySelector('[data-slot="workspace-menu-initial"]')).toHaveTextContent("A"),
        );
    });
});
