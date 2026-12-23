"use client";

import { useEffect, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Ellipsis, Folder, Library, MessageSquare, Table2, type LucideIcon } from "lucide-react";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import {
    MOBILE_REFRESH_EVENT,
    MOBILE_TABS,
    mobileTabBarHidden,
    mobileTabFor,
    mobileTabTarget,
    type MobileTabId,
} from "@/app/lib/mobileTabs";
import { cn } from "@/app/lib/utils";

const ICONS: Record<MobileTabId, LucideIcon> = {
    assistant: MessageSquare,
    projects: Folder,
    tabular: Table2,
    library: Library,
    more: Ellipsis,
};

/** Each tab remembers its last page for the visit, per workspace. */
const memoryKey = (workspace: string, tab: MobileTabId) => `litt:mobile-tab:${workspace}:${tab}`;

function readMemory(workspace: string): Partial<Record<MobileTabId, string>> {
    const out: Partial<Record<MobileTabId, string>> = {};
    try {
        for (const tab of MOBILE_TABS) {
            const value = sessionStorage.getItem(memoryKey(workspace, tab.id));
            if (value) out[tab.id] = value;
        }
    } catch {
        // Storage off (private mode): every tab opens on its first page.
    }
    return out;
}

/** A text field has focus on a touch screen: the on-screen keyboard is up. */
function useSoftKeyboardOpen(): boolean {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const coarse = window.matchMedia?.("(pointer: coarse)");
        const isEntry = (element: EventTarget | null) =>
            element instanceof HTMLTextAreaElement ||
            (element instanceof HTMLInputElement &&
                !["checkbox", "radio", "range", "button", "submit", "reset", "file", "image", "color"].includes(element.type)) ||
            (element instanceof HTMLElement && element.isContentEditable);
        const sync = () => setOpen(coarse?.matches === true && isEntry(document.activeElement));
        // Focus moving from one field to the next passes through <body>: wait
        // a frame, or the bar would flash up between them.
        let frame = 0;
        const onFocusOut = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(sync);
        };
        document.addEventListener("focusin", sync);
        document.addEventListener("focusout", onFocusOut);
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener("focusin", sync);
            document.removeEventListener("focusout", onFocusOut);
        };
    }, []);
    return open;
}

/** The page's own scroll area that has been scrolled, if any. */
function scrolledArea(): HTMLElement | null {
    const main = document.getElementById("main-content");
    if (!main) return null;
    if (main.scrollTop > 0) return main;
    for (const element of Array.from(main.querySelectorAll<HTMLElement>("*"))) {
        if (element.scrollTop > 0 && element.scrollHeight > element.clientHeight) return element;
    }
    return null;
}

/**
 * The phone's navigation (under 768 px): Asistente, Proyectos, Revisión
 * tabular, Biblioteca and Más, at the bottom where the thumb is. It steps
 * aside in a conversation and while the on-screen keyboard is up. From 768 px
 * the sidebar is the navigation and this is not drawn.
 */
export function MobileTabBar() {
    const t = useTranslations();
    const pathname = usePathname();
    const { workspaceId } = useWorkspace();
    const workspace = workspaceId ?? "personal";
    const current = mobileTabFor(pathname);
    const keyboard = useSoftKeyboardOpen();
    const hidden = mobileTabBarHidden(pathname) || keyboard;
    const [memory, setMemory] = useState<Partial<Record<MobileTabId, string>>>({});

    useEffect(() => {
        setMemory(readMemory(workspace));
    }, [workspace]);

    useEffect(() => {
        if (!current) return;
        const here = `${pathname}${window.location.search}`;
        try {
            sessionStorage.setItem(memoryKey(workspace, current), here);
        } catch {
            // See readMemory.
        }
        setMemory((previous) => (previous[current] === here ? previous : { ...previous, [current]: here }));
    }, [current, pathname, workspace]);

    const onTabClick = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
        // The open tab tapped again on its first page: back to the top, and
        // at the top, reload it (the button for pulling a list down).
        if (href !== pathname) return;
        event.preventDefault();
        const area = scrolledArea();
        if (!area) {
            window.dispatchEvent(new Event(MOBILE_REFRESH_EVENT));
            return;
        }
        area.scrollTo({
            top: 0,
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        });
    };

    return (
        <nav
            aria-label={t("shared.appSidebar.navLabel")}
            data-slot="mobile-tab-bar"
            data-hidden={hidden ? "" : undefined}
            inert={hidden}
            className={cn(
                "mobile-tab-bar fixed inset-x-0 bottom-0 z-40 md:hidden",
                "grid h-[calc(3.125rem+env(safe-area-inset-bottom))] grid-cols-5 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]",
            )}
        >
            {MOBILE_TABS.map((tab) => {
                const Icon = ICONS[tab.id];
                const active = tab.id === current;
                const href = mobileTabTarget(tab, current, memory[tab.id]);
                return (
                    <Link
                        key={tab.id}
                        href={href}
                        aria-current={active ? "page" : undefined}
                        onClick={(event) => onTabClick(event, href)}
                        className={cn(
                            "mobile-tab group/tab relative flex min-w-0 flex-col items-center justify-center gap-[3px] pt-1 text-[0.625rem] font-medium leading-none tracking-[-0.01em] whitespace-nowrap focus-visible:outline-none",
                            active ? "text-gray-900" : "text-gray-500",
                        )}
                    >
                        <Icon
                            aria-hidden="true"
                            strokeWidth={active ? 2.1 : 1.7}
                            className="size-6 transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] group-active/tab:scale-[0.86] motion-reduce:transition-none group-focus-visible/tab:rounded-md group-focus-visible/tab:outline-2 group-focus-visible/tab:outline-offset-2 group-focus-visible/tab:outline-focus"
                        />
                        <span>{t(tab.labelKey as Parameters<typeof t>[0])}</span>
                    </Link>
                );
            })}
        </nav>
    );
}
