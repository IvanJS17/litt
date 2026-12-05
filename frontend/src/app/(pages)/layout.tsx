"use client";

import { useCallback, useMemo, useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { PanelLeft } from "lucide-react";
import { useAuth } from "@/app/contexts/AuthContext";
import { ChatHistoryProvider } from "@/app/contexts/ChatHistoryContext";
import { ManagedAccountBanner } from "@/app/components/organizations/ManagedAccountBanner";
import { PersonalWorkspaceNotice } from "@/app/components/organizations/PersonalWorkspaceNotice";
import { WorkspaceProvider, useWorkspace } from "@/app/contexts/WorkspaceContext";
import { useWorkspaceFade } from "@/app/hooks/useWorkspaceFade";
import { WorkspaceBadge } from "@/app/components/shared/WorkspaceBadge";
import { SidebarContext } from "@/app/contexts/SidebarContext";
import { PageChromeContext } from "@/app/contexts/PageChromeContext";
import { AppSidebar } from "@/app/components/shared/AppSidebar";
import { useResponsiveSidebar } from "@/app/hooks/useResponsiveSidebar";
import { useContentAreaInsets } from "@/app/hooks/useContentAreaInsets";
import { preloadSidebarIcons } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { FullScreenLoader } from "@/app/components/shared/FullScreenLoader";
import { HeaderButtonUI, HeaderButtonsUI } from "@mike/ui";
import { useIsPhone } from "@/app/hooks/useIsPhone";
import { cn } from "@/app/lib/utils";
import { useTranslations } from "next-intl";

const MAIN_CONTENT_ID = "main-content";

/**
 * The page itself. It is the target of "Skip to content" (focusable, but not
 * in the tab order) and fades in for 150 ms when the workspace changes.
 */
function PageMain({ children }: { children: React.ReactNode }) {
    const { workspaceId } = useWorkspace();
    const fading = useWorkspaceFade(workspaceId);
    return (
        <main
            id={MAIN_CONTENT_ID}
            tabIndex={-1}
            className={cn(
                "flex h-full w-full flex-1 flex-col overflow-y-auto outline-none md:overflow-hidden",
                fading && "workspace-fade",
            )}
        >
            {children}
        </main>
    );
}

/**
 * The project workspace (explorer, documents and chat). "New chat" renders
 * the same page without a chat id.
 */
const PROJECT_WORKSPACE_PATH =
    /^\/projects\/[^/]+\/assistant\/chat(?:\/[^/]+)?\/?$/;

export default function MikeLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const t = useTranslations();
    preloadSidebarIcons();
    // While this boundary hydrates, useAuth answers the server's loading
    // state even if the session already settled (see useOptionalAuth).
    const { isAuthenticated, authLoading } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const isPhone = useIsPhone();
    const isProjectWorkspace = PROJECT_WORKSPACE_PATH.test(pathname);
    // Only the chat page lets its thread scroll under a floating header. The
    // project workspace keeps the header in flow above its panels: floating,
    // the sidebar button covered the Explorer title on a phone.
    const isChatPage = /^\/assistant\/chat\/[^/]+\/?$/.test(pathname);
    const [mobileActionsContainer, setMobileActionsContainer] =
        useState<HTMLDivElement | null>(null);

    // Where the page beside the sidebar sits, for confirmations to centre on.
    const contentAreaRef = useContentAreaInsets();

    // Open on a wide window, collapsed to its icons on a middle one and a
    // drawer on a phone; the project workspace starts collapsed to make room
    // (opening the sidebar and collapsing it once the page mounts slides the
    // whole workspace sideways as it loads).
    const {
        isOpen: isSidebarOpen,
        toggle: handleSidebarToggle,
        setOpen: setSidebarOpen,
        close: closeSidebar,
    } = useResponsiveSidebar({ startCollapsed: isProjectWorkspace });

    // Client navigation keeps this layout mounted, so the initializer above
    // does not run again. Collapse in the same render that enters the
    // workspace (React's "adjust state while rendering" pattern) so the
    // sidebar is never painted open there.
    const [wasProjectWorkspace, setWasProjectWorkspace] =
        useState(isProjectWorkspace);
    if (wasProjectWorkspace !== isProjectWorkspace) {
        setWasProjectWorkspace(isProjectWorkspace);
        if (isProjectWorkspace) closeSidebar();
    }

    // On a phone the sidebar is an overlay: picking a section, project or
    // chat in it navigates, and the menu must not stay over the new page.
    const [lastPathname, setLastPathname] = useState(pathname);
    if (lastPathname !== pathname) {
        setLastPathname(pathname);
        if (typeof window !== "undefined" && window.innerWidth < 768) {
            closeSidebar();
        }
    }

    const handleMobileActionsContainerRef = useCallback(
        (node: HTMLDivElement | null) => {
            setMobileActionsContainer(node);
        },
        [],
    );

    const pageChromeValue = useMemo(
        () => ({ mobileActionsContainer }),
        [mobileActionsContainer],
    );

    const sidebarValue = useMemo(() => ({ setSidebarOpen }), [setSidebarOpen]);

    useEffect(() => {
        if (!authLoading && !isAuthenticated) {
            router.push("/login");
        }
    }, [authLoading, isAuthenticated, router]);

    if (authLoading) {
        return <FullScreenLoader />;
    }

    if (!isAuthenticated) return null;

    return (
        <WorkspaceProvider>
            <ChatHistoryProvider>
                <PageChromeContext.Provider value={pageChromeValue}>
                    <SidebarContext.Provider value={sidebarValue}>
                        {/* Safe areas: the sidebar, header and notices handle their own top and
                            edges; this keeps the pane clear of the home indicator and of a
                            notch in landscape. */}
                        <div className="h-dvh flex flex-col bg-app-background pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
                            {/* First stop for the keyboard and a screen reader:
                                jumps past the sidebar to the page. */}
                            <a
                                href={`#${MAIN_CONTENT_ID}`}
                                onClick={(event) => {
                                    event.preventDefault();
                                    document
                                        .getElementById(MAIN_CONTENT_ID)
                                        ?.focus();
                                }}
                                className="skip-link"
                            >
                                {t("common.skipToContent")}
                            </a>
                            <div className="flex-1 flex min-w-0 overflow-visible">
                                <AppSidebar
                                    isOpen={isSidebarOpen}
                                    onToggle={handleSidebarToggle}
                                />
                                {/* With the sidebar open on a phone it is a window
                                    over the page: nothing behind it takes focus
                                    or is read out. */}
                                <div
                                    ref={contentAreaRef}
                                    data-slot="content-area"
                                    inert={isPhone && isSidebarOpen}
                                    className="flex-1 flex flex-col h-[calc(100dvh-env(safe-area-inset-bottom))] md:overflow-hidden relative w-full"
                                >
                                    {/* Mobile header */}
                                    <div
                                        data-slot="mobile-header"
                                        className={cn(
                                            "z-30 flex flex-wrap items-center gap-x-3 gap-y-1 overflow-visible md:hidden",
                                            // Clear of the notch. Floating, the
                                            // bar is viewport-relative, so it
                                            // also clears a landscape notch.
                                            isChatPage
                                                ? "pointer-events-none fixed inset-x-0 top-0 bg-transparent pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
                                                : "relative shrink-0 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]",
                                        )}
                                    >
                                        <HeaderButtonsUI
                                            className={cn(
                                                "pointer-events-auto",
                                                // Only the chat page floats this
                                                // bar over scrolling content.
                                                isChatPage && "backdrop-blur-[18px]",
                                            )}
                                        >
                                            <HeaderButtonUI
                                                iconOnly
                                                data-sidebar-trigger=""
                                                aria-expanded={isSidebarOpen}
                                                aria-controls="app-sidebar"
                                                onClick={handleSidebarToggle}
                                                title={t("common.openSidebar")}
                                                aria-label={t("common.openSidebar")}
                                            >
                                                <PanelLeft className="h-4 w-4" />
                                            </HeaderButtonUI>
                                        </HeaderButtonsUI>
                                        {/* The sidebar is closed on a phone: the
                                            workspace stays named up here. */}
                                        <WorkspaceBadge
                                            className={cn(
                                                "pointer-events-auto min-w-0 shrink grow basis-40 self-center",
                                                // Over scrolling chat text the
                                                // words need a solid backing.
                                                isChatPage &&
                                                    "rounded-md bg-app-background px-1.5 py-0.5",
                                            )}
                                        />
                                        <div
                                            ref={handleMobileActionsContainerRef}
                                            className="pointer-events-auto ml-auto flex shrink-0 items-center justify-end"
                                        />
                                    </div>
                                    <PageMain>
                                        <ManagedAccountBanner />
                                        <PersonalWorkspaceNotice />
                                        {children}
                                    </PageMain>
                                </div>
                            </div>
                        </div>
                    </SidebarContext.Provider>
                </PageChromeContext.Provider>
            </ChatHistoryProvider>
        </WorkspaceProvider>
    );
}
