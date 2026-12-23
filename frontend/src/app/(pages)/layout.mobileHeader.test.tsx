import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MikeLayout from "./layout";

const navigation = vi.hoisted(() => ({
    pathname: "/assistant/chat/chat-1",
    push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
    usePathname: () => navigation.pathname,
    useRouter: () => ({ push: navigation.push }),
}));
vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({
        isAuthenticated: true,
        authLoading: false,
    }),
}));
vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    ChatHistoryProvider: ({ children }: { children: React.ReactNode }) =>
        children,
}));
// Records what the layout actually renders the sidebar with, so the
// persistence tests can compare it against the stored preference.
const sidebarState = vi.hoisted(() => ({
    isOpen: false,
    rendered: [] as boolean[],
    onToggle: () => {},
}));
vi.mock("@/app/components/shared/AppSidebar", () => ({
    AppSidebar: ({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }) => {
        sidebarState.isOpen = isOpen;
        sidebarState.rendered.push(isOpen);
        sidebarState.onToggle = onToggle;
        return null;
    },
}));
// The sidebar's own button (desktop) and anything else that opens it.
const toggleSidebar = () => act(() => sidebarState.onToggle());
vi.mock("@/app/components/shared/FullScreenLoader", () => ({
    FullScreenLoader: () => null,
}));

beforeEach(() => {
    navigation.pathname = "/assistant/chat/chat-1";
    navigation.push.mockReset();
    localStorage.clear();
    sidebarState.isOpen = false;
    sidebarState.rendered = [];
});

describe("mobile page header", () => {
    it("names the open workspace beside the sidebar button, even with the sidebar closed", () => {
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]');
        expect(header).toHaveTextContent("My personal workspace");
    });

    it("floats transparently over chat pages", () => {
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]');
        expect(header).toHaveClass(
            "fixed",
            "inset-x-0",
            "top-0",
            "bg-transparent",
        );
    });

    it("blurs what scrolls under the floating chat header lightly (16-20 px), not at 40 px", () => {
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]')!;
        const blur = header.querySelector('[class*="backdrop-blur"]')!;
        expect(blur.className).toMatch(/backdrop-blur-\[(1[6-9]|20)px\]/);
        expect(blur.className).not.toContain("backdrop-blur-2xl");
    });

    it("backs the workspace label with the solid page colour and lets it shrink before the actions", () => {
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        const badge = document.querySelector('[data-slot="workspace-badge"]');
        expect(badge).toHaveClass("bg-app-background", "min-w-0", "shrink");
        expect(badge?.className).not.toMatch(/bg-app-background\//);
        expect(badge?.nextElementSibling).toHaveClass("shrink-0");
    });

    // A long firm name beside the three project tabs was squeezed to a few
    // letters per line (docs/design-system.md, content-fitting rules): the row
    // wraps and the label keeps room to read, instead of shrinking to nothing.
    it("lets the header wrap and gives the workspace label room to read", () => {
        navigation.pathname = "/projects/project-1";
        render(
            <MikeLayout>
                <div>Project</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]');
        expect(header).toHaveClass("flex-wrap");
        const badge = document.querySelector('[data-slot="workspace-badge"]');
        expect(badge).toHaveClass("basis-40", "grow");
        expect(badge?.className).not.toContain("overflow-hidden");
    });

    // In a conversation the first row is the back button and the chat's
    // actions; the firm's name, never cut, gets a line of its own under them.
    it.each([
        "/assistant/chat/chat-1",
        "/projects/project-1/assistant/chat/chat-1",
    ])("gives the workspace label its own line on %s", (pathname) => {
        navigation.pathname = pathname;
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]')!;
        expect(header).toHaveClass("flex-wrap");
        const badge = header.querySelector('[data-slot="workspace-badge"]');
        expect(badge).toHaveClass("order-last");
        expect(badge?.className).not.toContain("overflow-hidden");
        const lineBreak = badge?.previousElementSibling;
        expect(lineBreak).toHaveClass("order-last", "basis-full");
    });

    it("keeps the header clear of the notch and the shell clear of the home indicator", () => {
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]');
        expect(header?.className).toContain("env(safe-area-inset-top)");
        expect(header?.className).toContain("env(safe-area-inset-left)");
        expect(header?.className).toContain("env(safe-area-inset-right)");
        const shell = header?.closest(".h-dvh");
        expect(shell?.className).toContain("pb-[env(safe-area-inset-bottom)]");
    });

    // Floating, the sidebar button covered the Explorer title on a phone.
    it.each([
        "/projects/project-1/assistant/chat/chat-1",
        "/projects/project-1/assistant/chat",
    ])("keeps the header in flow above the project workspace on %s", (pathname) => {
        navigation.pathname = pathname;
        render(
            <MikeLayout>
                <div>Project chat</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]');
        expect(header).toHaveClass("relative", "shrink-0");
        expect(header).not.toHaveClass("fixed");
    });

    // Under 768 px the tab bar is the navigation (MobileTabBar): the header
    // has no sidebar button, and a conversation leads out with a back link.
    it.each([
        ["/assistant/chat/chat-1", "/assistant", "Assistant"],
        ["/projects/project-1/assistant/chat/chat-1", "/projects/project-1", "Project"],
    ])("leads out of the conversation on %s with a back link", (pathname, href, name) => {
        navigation.pathname = pathname;
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );

        expect(screen.queryByRole("button", { name: "Open sidebar" })).toBeNull();
        const header = document.querySelector<HTMLElement>('[data-slot="mobile-header"]')!;
        const back = within(header).getByRole("link", { name });
        expect(back).toHaveAttribute("href", href);
        expect(back.parentElement).toHaveClass("bg-surface-sheet", "rounded-full");
    });

    it("has no back link outside a conversation", () => {
        navigation.pathname = "/projects";
        render(
            <MikeLayout>
                <div>Projects</div>
            </MikeLayout>,
        );
        const header = document.querySelector('[data-slot="mobile-header"]')!;
        expect(header.querySelector("a")).toBeNull();
    });

    it("keeps the mobile header in normal flow on non-chat pages", () => {
        navigation.pathname = "/projects";
        render(
            <MikeLayout>
                <div>Projects</div>
            </MikeLayout>,
        );

        const header = document.querySelector('[data-slot="mobile-header"]');
        expect(header).toHaveClass("relative", "shrink-0");
        expect(header).not.toHaveClass("fixed");
    });
});

/**
 * The desktop sidebar has two pieces of state: `isSidebarOpen` (what is
 * rendered) and `isSidebarOpenDesktop` (what the toggle flips). Only the
 * former has a mount-time value on desktop — the initializer always starts
 * open — so the stored key has to mirror it. Storing the preference instead
 * makes the next mount restore a value that disagrees with the sidebar on
 * screen, and the first toggle click only re-syncs the two.
 * Live A/B: .claude/pr295-evidence/fr-03-sidebar-toggle-pr.log.
 */
describe("desktop sidebar persistence", () => {
    // The workspace collapses the sidebar; opening it first and collapsing it
    // after the page mounts slid the whole workspace sideways (CLS 0.11-0.17).
    // "New chat" (no chat id) renders the same workspace page.
    it.each([
        "/projects/project-1/assistant/chat/chat-1",
        "/projects/project-1/assistant/chat",
        "/projects/project-1/assistant/chat/",
    ])("renders the sidebar collapsed from the start on %s", (pathname) => {
        navigation.pathname = pathname;

        render(
            <MikeLayout>
                <div>Workspace</div>
            </MikeLayout>,
        );

        expect(sidebarState.rendered.length).toBeGreaterThan(0);
        expect(sidebarState.rendered.every((open) => open === false)).toBe(
            true,
        );
    });

    it.each(["/projects/project-1", "/projects/project-1/assistant/chats"])(
        "keeps the sidebar open on %s",
        (pathname) => {
            navigation.pathname = pathname;

            render(
                <MikeLayout>
                    <div>Page</div>
                </MikeLayout>,
            );

            expect(sidebarState.isOpen).toBe(true);
        },
    );

    // Client navigation keeps the layout mounted, so its initializer does not
    // run again: the sidebar must collapse in the render that shows the
    // workspace, never painting it open first.
    it.each([
        "/projects/project-1/assistant/chat/chat-1",
        "/projects/project-1/assistant/chat",
    ])("collapses without painting it open when navigating to %s", (pathname) => {
        navigation.pathname = "/projects/project-1";
        const view = render(
            <MikeLayout>
                <div>Project</div>
            </MikeLayout>,
        );
        expect(sidebarState.isOpen).toBe(true);
        sidebarState.rendered = [];

        navigation.pathname = pathname;
        view.rerender(
            <MikeLayout>
                <div>Workspace</div>
            </MikeLayout>,
        );

        expect(sidebarState.rendered.length).toBeGreaterThan(0);
        expect(sidebarState.rendered.every((open) => open === false)).toBe(
            true,
        );
    });

    it("stores the state the sidebar is rendered with", () => {
        localStorage.setItem("sidebarOpen", "false");

        render(
            <MikeLayout>
                <div>Page</div>
            </MikeLayout>,
        );

        expect(sidebarState.isOpen).toBe(true);
        expect(localStorage.getItem("sidebarOpen")).toBe("true");
    });

    it("collapses on the first toggle click after a remount", async () => {
        localStorage.setItem("sidebarOpen", "false");
        const first = render(
            <MikeLayout>
                <div>Page</div>
            </MikeLayout>,
        );
        first.unmount();

        // A reload re-reads the key written by the previous session.
        render(
            <MikeLayout>
                <div>Page</div>
            </MikeLayout>,
        );
        expect(sidebarState.isOpen).toBe(true);

        toggleSidebar();

        expect(sidebarState.isOpen).toBe(false);
        expect(localStorage.getItem("sidebarOpen")).toBe("false");
    });
});

describe("sidebar overlay on a phone", () => {
    const setWidth = (w: number) =>
        Object.defineProperty(window, "innerWidth", {
            configurable: true,
            writable: true,
            value: w,
        });
    const original = window.innerWidth;
    afterEach(() => setWidth(original));

    it("closes when navigating on a screen under 768 px", async () => {
        setWidth(390);
        const view = render(
            <MikeLayout>
                <div>Page</div>
            </MikeLayout>,
        );
        toggleSidebar();
        expect(sidebarState.isOpen).toBe(true);

        navigation.pathname = "/projects";
        view.rerender(
            <MikeLayout>
                <div>Projects</div>
            </MikeLayout>,
        );

        expect(sidebarState.isOpen).toBe(false);
    });

    it("stays open when navigating on desktop", () => {
        setWidth(1280);
        const view = render(
            <MikeLayout>
                <div>Page</div>
            </MikeLayout>,
        );
        expect(sidebarState.isOpen).toBe(true);

        navigation.pathname = "/projects";
        view.rerender(
            <MikeLayout>
                <div>Projects</div>
            </MikeLayout>,
        );

        expect(sidebarState.isOpen).toBe(true);
    });
});

describe("page shell accessibility", () => {
    const width = window.innerWidth;
    beforeEach(() => {
        // A phone: the sidebar starts closed.
        window.innerWidth = 500;
    });
    afterEach(() => {
        window.innerWidth = width;
        vi.unstubAllGlobals();
    });

    it("starts with a Skip to content link that focuses the page", async () => {
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );
        const skip = screen.getByRole("link", { name: "Skip to content" });
        expect(skip).toHaveAttribute("href", "#main-content");
        expect(skip).toHaveClass("skip-link");
        await userEvent.click(skip);
        expect(document.activeElement).toBe(document.getElementById("main-content"));
        expect(document.getElementById("main-content")!.tagName).toBe("MAIN");
    });

    it("names the phone's navigation and leaves room for it", () => {
        navigation.pathname = "/projects";
        render(
            <MikeLayout>
                <div>Projects</div>
            </MikeLayout>,
        );
        const nav = screen.getByRole("navigation", { name: "Main navigation" });
        expect(nav).toHaveAttribute("data-slot", "mobile-tab-bar");
        expect(nav).toHaveClass("md:hidden");
        const shell = document.querySelector(".h-dvh");
        expect(shell?.className).toContain("max-md:pb-[calc(3.125rem+env(safe-area-inset-bottom))]");
    });

    it("makes the page inert while the sidebar is open on a phone", async () => {
        vi.stubGlobal("matchMedia", (query: string) => ({
            matches: query === "(max-width: 767px)",
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            onchange: null,
            dispatchEvent: () => false,
        }));
        render(
            <MikeLayout>
                <div>Chat</div>
            </MikeLayout>,
        );
        const page = document.getElementById("main-content")!.parentElement!;
        expect(page).not.toHaveAttribute("inert");
        toggleSidebar();
        expect(page).toHaveAttribute("inert");
    });
});
