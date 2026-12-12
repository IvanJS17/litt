/**
 * Where F6 / Shift+F6 and «Saltar al contenido» take the keyboard in the
 * project workspace. The DOM order of the panels is fixed (swapping the viewer
 * and the chat is CSS `order` alone, so nothing remounts); the keyboard follows
 * what the person SEES instead, left to right.
 */
export type WorkspaceFocusStop =
    | "explorer"
    | "explorer-rail"
    | "document"
    | "document-rail"
    | "chat"
    | "sideChat";

export type WorkspaceFocusLayout = {
    /** The viewer in the center (A) or on the right (B). */
    documentPosition: "center" | "side";
    documentHidden: boolean;
    explorerFolded: boolean;
    sideChatShown: boolean;
    /** One panel at a time: a switcher picks it, there is no order to walk. */
    singleView: boolean;
};

/** The panels left to right, each at the place it is drawn (a folded one is its rail). */
export function workspaceFocusStops(layout: WorkspaceFocusLayout): WorkspaceFocusStop[] {
    if (layout.singleView) return [];
    const viewer: WorkspaceFocusStop = layout.documentHidden ? "document-rail" : "document";
    const chats: WorkspaceFocusStop[] = layout.sideChatShown ? ["chat", "sideChat"] : ["chat"];
    return [
        layout.explorerFolded ? "explorer-rail" : "explorer",
        ...(layout.documentPosition === "side" ? [...chats, viewer] : [viewer, ...chats]),
    ];
}

/**
 * The stop after (or, with `backwards`, before) `current`, wrapping around.
 * From outside the workspace (`null`) it enters at the first stop, or the last
 * going backwards.
 */
export function nextFocusStop(
    stops: readonly WorkspaceFocusStop[],
    current: WorkspaceFocusStop | null,
    backwards: boolean,
): WorkspaceFocusStop | null {
    if (stops.length === 0) return null;
    const index = current === null ? -1 : stops.indexOf(current);
    if (index === -1) return backwards ? stops[stops.length - 1] : stops[0];
    const step = backwards ? -1 : 1;
    return stops[(index + step + stops.length) % stops.length];
}

/**
 * The center panel, what «Saltar al contenido» is for: the viewer in A, the
 * chat in B and whenever the viewer is folded. Null where one panel shows at a
 * time: the page itself is the target.
 */
export function skipToContentStop(layout: WorkspaceFocusLayout): WorkspaceFocusStop | null {
    if (layout.singleView) return null;
    return layout.documentPosition === "center" && !layout.documentHidden ? "document" : "chat";
}

/**
 * A panel the keyboard can be sent to (`tabIndex={-1}`): it shows a ring only
 * for the keyboard, drawn inside its edge so the panel's clipping hides nothing.
 */
export const WORKSPACE_PANEL_FOCUS_CLASS =
    "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus";

/** Which stop holds `element`, by the markers each panel carries; null outside the panels. */
export function focusStopOf(element: Element | null, root: Element | null): WorkspaceFocusStop | null {
    const panel = element?.closest<HTMLElement>("[data-workspace-panel], [data-chat-pane]");
    if (!panel || !root?.contains(panel)) return null;
    if (panel.dataset.chatPane) return panel.dataset.chatPane === "side" ? "sideChat" : "chat";
    const name = panel.dataset.workspacePanel;
    return name === "explorer" || name === "explorer-rail" || name === "document" || name === "document-rail"
        ? name
        : null;
}

/** The element that takes the focus for `stop`: the panel, or the button of a rail. */
export function focusTargetOf(root: Element | null, stop: WorkspaceFocusStop): HTMLElement | null {
    if (!root) return null;
    const selector =
        stop === "chat" ? '[data-chat-pane="primary"]'
        : stop === "sideChat" ? '[data-chat-pane="side"]'
        : `[data-workspace-panel="${stop}"]`;
    const panel = root.querySelector<HTMLElement>(selector);
    return stop.endsWith("-rail") ? panel?.querySelector<HTMLElement>("button") ?? null : panel;
}
