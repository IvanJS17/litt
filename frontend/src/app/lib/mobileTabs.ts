/**
 * The phone's tab bar (under 768 px): five places, always one tap away.
 * Pure functions, so the bar, the layout and their tests agree on which tab a
 * page belongs to and where the bar steps aside.
 */

/** Asks the page on screen to load its lists again (pull to refresh, or the open tab tapped at the top). */
export const MOBILE_REFRESH_EVENT = "litt:mobile-refresh";

export type MobileTabId = "assistant" | "projects" | "tabular" | "library" | "more";

export interface MobileTab {
    id: MobileTabId;
    /** The tab's own first page. */
    href: string;
    labelKey: string;
    /** Pages that belong to the tab: the href itself and what opens from it. */
    prefixes: readonly string[];
}

export const MOBILE_TABS: readonly MobileTab[] = [
    { id: "assistant", href: "/assistant", labelKey: "shared.appSidebar.navAssistant", prefixes: ["/assistant"] },
    { id: "projects", href: "/projects", labelKey: "shared.appSidebar.navProjects", prefixes: ["/projects"] },
    {
        id: "tabular",
        href: "/tabular-reviews",
        labelKey: "shared.appSidebar.navTabularReview",
        prefixes: ["/tabular-reviews"],
    },
    { id: "library", href: "/library", labelKey: "shared.appSidebar.navLibrary", prefixes: ["/library"] },
    {
        id: "more",
        href: "/more",
        labelKey: "shared.mobileTabBar.more",
        // What the sidebar lists below the four tabs, and the account's pages.
        prefixes: ["/more", "/skills", "/playbooks", "/ide", "/help", "/settings", "/organizations", "/history"],
    },
];

const startsWithSegment = (pathname: string, prefix: string) =>
    pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The tab a page belongs to, or null for a page outside the five. */
export function mobileTabFor(pathname: string): MobileTabId | null {
    return MOBILE_TABS.find((tab) => tab.prefixes.some((prefix) => startsWithSegment(pathname, prefix)))?.id ?? null;
}

/** A conversation with the assistant: on the web app's own page, or inside a project. */
const CONVERSATION_PATHS = [/^\/assistant\/chat\/[^/]+\/?$/, /^\/projects\/[^/]+\/assistant\/chat(?:\/[^/]+)?\/?$/];

/**
 * A conversation takes the whole screen, as in Messages: the bar steps aside
 * so the chat box sits at the bottom edge, and a back button leads out.
 */
export function mobileTabBarHidden(pathname: string): boolean {
    return CONVERSATION_PATHS.some((pattern) => pattern.test(pathname));
}

/** The phone's list of past conversations (the Asistente tab's second page). */
export const CHAT_HISTORY_HREF = "/assistant/chats";

/**
 * Where the phone header's back button leads: from a conversation or the chat
 * history, the page it came from. Null where the tab bar is the way out.
 */
export function mobileParentHref(pathname: string): string | null {
    if (/^\/assistant\/chats\/?$/.test(pathname)) return "/assistant";
    if (/^\/assistant\/chat\/[^/]+\/?$/.test(pathname)) return "/assistant";
    const project = pathname.match(/^\/projects\/([^/]+)\/assistant\/chat(?:\/[^/]+)?\/?$/);
    return project ? `/projects/${project[1]}` : null;
}

/**
 * The page a page sits under, where its own back button leads (the header's,
 * Settings', a skill's or a playbook's). Checked in order; the first match
 * wins. A page with none sits under its tab's first page.
 */
const PARENT_PAGES: ReadonlyArray<[RegExp, (match: RegExpMatchArray) => string]> = [
    [/^\/settings\/menu$/, () => "/more"],
    [/^\/settings(?:\/.*)?$/, () => "/settings/menu"],
    // An add-on pack opens inside the Add-ons section and closes back to it.
    [/^\/skills\/addons\/packs\/.+$/, () => "/skills/addons"],
    [/^\/(skills|playbooks)\/.+$/, (match) => `/${match[1]}`],
    [/^\/projects\/([^/]+)\/.+$/, (match) => `/projects/${match[1]}`],
];

/**
 * Where a swipe back from the screen's left edge leads, for a page that is not
 * the first page of its tab: the same place as the page's own back button.
 * Null on a tab's first page, where there is nothing to go back to.
 */
export function mobileBackTarget(pathname: string): string | null {
    const parent = mobileParentHref(pathname);
    if (parent) return parent;
    const tab = MOBILE_TABS.find((entry) => entry.id === mobileTabFor(pathname));
    if (!tab) return null;
    const path = pathname.replace(/\/$/, "");
    if (path === tab.href) return null;
    for (const [pattern, parentOf] of PARENT_PAGES) {
        const match = path.match(pattern);
        if (match) return parentOf(match);
    }
    return tab.href;
}

/**
 * Pages that are lists, where pulling down from the top reloads them. Not the
 * assistant (a composer), a conversation (it scrolls from the bottom), forms
 * (Settings) or menus («Más»).
 */
export function mobilePullToRefresh(pathname: string): boolean {
    if (mobileTabBarHidden(pathname)) return false;
    if (/^\/projects\/[^/]+\/assistant(?:\/|$)/.test(pathname)) return false;
    return [
        /^\/assistant\/chats\/?$/,
        /^\/projects(?:\/[^/]+)?\/?$/,
        /^\/projects\/[^/]+\/(?:tabular-reviews|papelera|folders\/[^/]+)\/?$/,
        /^\/tabular-reviews\/?$/,
        /^\/library(?:\/(?:files|templates))?\/?$/,
        /^\/(?:skills|playbooks)\/?$/,
    ].some((pattern) => pattern.test(pathname));
}

export type MobilePageMotion = "nav-forward" | "nav-back" | "nav-tab" | "none";

/**
 * A navigation a finger already played (the edge swipe slid the page away):
 * the next page change must not slide it a second time.
 */
export const pageMotionOverride: { next: MobilePageMotion | null } = { next: null };

const isConversation = (pathname: string) => CONVERSATION_PATHS.some((pattern) => pattern.test(pathname));

/**
 * How the phone moves from one page to the next, as iOS does: deeper into a
 * tab pushes in from the right, back up pops to the right, another tab
 * crossfades. A new conversation that gets its address after the first
 * message is the same screen and does not move.
 */
export function mobilePageMotion(previous: string, next: string): MobilePageMotion {
    const from = previous.replace(/\/$/, "") || "/";
    const to = next.replace(/\/$/, "") || "/";
    if (from === to) return "none";
    const fromTab = mobileTabFor(from);
    const toTab = mobileTabFor(to);
    if (!fromTab || !toTab) return "none";
    if (fromTab !== toTab) return "nav-tab";
    if (isConversation(to) && (from === "/assistant" || (isConversation(from) && to.startsWith(`${from}/`)))) {
        return "none";
    }
    // Forward when the new page sits somewhere under the old one, back when
    // the other way round. A conversation opened from the chat history sits
    // under it.
    const ancestors = (path: string) => {
        const chain: string[] = [];
        let parent = isConversation(path) && path.startsWith("/assistant/") ? CHAT_HISTORY_HREF : mobileBackTarget(path);
        while (parent && chain.length < 6 && !chain.includes(parent)) {
            chain.push(parent);
            parent = mobileBackTarget(parent);
        }
        return chain;
    };
    if (to.startsWith(`${from}/`) || ancestors(to).includes(from)) return "nav-forward";
    if (from.startsWith(`${to}/`) || ancestors(from).includes(to)) return "nav-back";
    // Two pages side by side in one tab (Skills and Playbooks).
    return "nav-tab";
}

/**
 * Where tapping a tab goes. The tab already open goes back to its first page
 * (the platform's "tap the tab again"). Another tab reopens where the person
 * left it, as long as that page still belongs to it.
 */
export function mobileTabTarget(
    tab: MobileTab,
    currentTab: MobileTabId | null,
    remembered: string | null | undefined,
): string {
    if (tab.id === currentTab || !remembered) return tab.href;
    const path = remembered.split(/[?#]/)[0];
    return mobileTabFor(path) === tab.id ? remembered : tab.href;
}
