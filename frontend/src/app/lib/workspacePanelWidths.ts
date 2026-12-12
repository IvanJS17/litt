/**
 * Widths of the IDE's resizable panels. The panel in the center is the
 * flexible one: it takes whatever the others leave, and never less than
 * `DOCUMENT_MIN`. That is the document viewer, or the chat when the viewer is
 * on the right (`documentPosition: "side"`) or folded into its rail.
 */
export type WorkspacePanelWidths = {
    explorer: number;
    chat: number;
    /** The second chat panel, when one is open beside the first. */
    sideChat: number;
    /** The viewer's own width while it sits on the right. */
    document: number;
};

/** Where the document viewer sits: in the center, or on the right. */
export type DocumentPosition = "center" | "side";

export type WorkspacePanelLayout = {
    explorerCollapsed: boolean;
    sideChatOpen: boolean;
    /** Defaults to the center. */
    documentPosition?: DocumentPosition;
    /** Folded into its rail, in its own place. Defaults to shown. */
    documentHidden?: boolean;
};

const EXPLORER_MIN = 160;
export const EXPLORER_DEFAULT = 280;
export const DOCUMENT_MIN = 320;
export const CHAT_MIN = 320;
export const CHAT_DEFAULT = 420;
/** The viewer's width on the right; the center needs no width of its own. */
export const DOCUMENT_SIDE_DEFAULT = 480;
/**
 * The least width at which the viewer's header fits whole (name, version,
 * status, actions). Below it the explorer folds to its rail
 * (`explorerFoldsForRoom`) before the viewer is compressed; `DOCUMENT_MIN`
 * stays the hard floor that decides when one panel shows at a time.
 */
export const DOCUMENT_USEFUL_MIN = 420;
const DIVIDER_WIDTH = 6;
/** Both rails (explorer and viewer) are this wide: design-system.md "rail de 42px". */
export const RAIL_WIDTH = 42;
/** The explorer's rail and the 6px gap that follows it. */
const COLLAPSED_EXPLORER_FOOTPRINT = RAIL_WIDTH + DIVIDER_WIDTH;
/** The viewer's rail beside the divider that already sat there. */
const DOCUMENT_RAIL_WIDTH = RAIL_WIDTH;

type PanelKey = keyof WorkspacePanelWidths;

const PANEL_MIN: Record<PanelKey, number> = {
    explorer: EXPLORER_MIN,
    chat: CHAT_MIN,
    sideChat: CHAT_MIN,
    document: DOCUMENT_MIN,
};

/**
 * The panels with a width of their own. The one in the center is flexible
 * and left out: the viewer, or the chat when the viewer is on the right or
 * folded away.
 */
function shownPanels(layout: WorkspacePanelLayout): PanelKey[] {
    const chatFixed =
        layout.documentPosition !== "side" && !layout.documentHidden;
    const documentFixed =
        layout.documentPosition === "side" && !layout.documentHidden;
    return [
        ...(layout.explorerCollapsed ? [] : (["explorer"] as const)),
        ...(chatFixed ? (["chat"] as const) : []),
        ...(layout.sideChatOpen ? (["sideChat"] as const) : []),
        ...(documentFixed ? (["document"] as const) : []),
    ];
}

/** What the resizable panels may share once the document has its minimum. */
function availablePanelWidth(
    workspaceWidth: number,
    layout: WorkspacePanelLayout,
): number {
    const chrome =
        (layout.explorerCollapsed
            ? COLLAPSED_EXPLORER_FOOTPRINT
            : DIVIDER_WIDTH * 2) +
        (layout.sideChatOpen ? DIVIDER_WIDTH : 0) +
        (layout.documentHidden ? DOCUMENT_RAIL_WIDTH : 0);
    return workspaceWidth - DOCUMENT_MIN - chrome;
}

/** The widths panels start at, used until the person has sized them. */
const DEFAULT_PANEL_WIDTHS: WorkspacePanelWidths = {
    explorer: EXPLORER_DEFAULT,
    chat: CHAT_DEFAULT,
    sideChat: CHAT_DEFAULT,
    document: DOCUMENT_SIDE_DEFAULT,
};

/**
 * Whether the open explorer must fold to its rail because the panel in the CENTER (the viewer in
 * layout A, the chat in layout B, where the viewer sits on the right) would be under its useful
 * minimum (`DOCUMENT_USEFUL_MIN`, 420: the chat needs as much room as the viewer's header does),
 * or the viewer itself would, with the panels at their CURRENT widths (the defaults while none has
 * been measured or resized), after the layout has squeezed them to give the center its hard
 * minimum. Computing it on the minimum widths instead left the center at 320-420 between ~912 and
 * ~1132 px with the default widths, without the explorer folding.
 *
 * The rule protects whichever panel is in the center, so it is the same sum in both layouts:
 * explorer + the other fixed panel(s) + dividers + 420. With the default widths layout A folds
 * below 1132 px (280 + 420 chat + 12 + 420); layout B, whose fixed side panel is the viewer at its
 * default 480, folds below 1192 (the same sum with 60 px more on the right).
 *
 * Derived from the widths alone, never stored: it is not the person's choice,
 * so it is neither saved nor remembered, and the explorer opens again by
 * itself the moment the room returns. Does not apply when the person
 * already folded the explorer or the viewer is hidden (nothing to protect).
 */
export function explorerFoldsForRoom(
    workspaceWidth: number,
    layout: WorkspacePanelLayout,
    widths: WorkspacePanelWidths = DEFAULT_PANEL_WIDTHS,
): boolean {
    if (layout.explorerCollapsed || layout.documentHidden) return false;
    const fitted = fitPanelWidths(widths, workspaceWidth, layout);
    const sideChat = layout.sideChatOpen ? fitted.sideChat + DIVIDER_WIDTH : 0;
    const dividers = DIVIDER_WIDTH * 2;
    if (layout.documentPosition === "side") {
        // Viewer on the right (its own width); the chat is what the others leave in the center.
        const centre = workspaceWidth - fitted.explorer - fitted.document - sideChat - dividers;
        return fitted.document < DOCUMENT_USEFUL_MIN || centre < DOCUMENT_USEFUL_MIN;
    }
    // Viewer in the center: what the explorer, the chat(s) and the dividers leave.
    const viewer = workspaceWidth - fitted.explorer - fitted.chat - sideChat - dividers;
    return viewer < DOCUMENT_USEFUL_MIN;
}

/**
 * Shrinks the shown panels so the document keeps its minimum width, taking
 * from each in proportion to what it holds above its own minimum. Panels that
 * already fit, and panels that are not shown, are left as they are.
 */
export function fitPanelWidths(
    widths: WorkspacePanelWidths,
    workspaceWidth: number,
    layout: WorkspacePanelLayout,
): WorkspacePanelWidths {
    const panels = shownPanels(layout);
    const available = availablePanelWidth(workspaceWidth, layout);
    const total = panels.reduce((sum, key) => sum + widths[key], 0);
    if (total <= available) return widths;

    const minimumTotal = panels.reduce((sum, key) => sum + PANEL_MIN[key], 0);
    const extraTotal = total - minimumTotal;
    if (extraTotal <= 0) return widths;
    const scale = Math.max(0, available - minimumTotal) / extraTotal;

    const next = { ...widths };
    for (const key of panels) {
        next[key] = PANEL_MIN[key] + (widths[key] - PANEL_MIN[key]) * scale;
    }
    return next;
}

/**
 * Sets one panel's width, held between its minimum and what the other shown
 * panels and the document's minimum leave it. An unknown workspace width
 * (not laid out yet) applies only the minimum.
 */
export function resizePanel(
    widths: WorkspacePanelWidths,
    panel: PanelKey,
    requestedWidth: number,
    workspaceWidth: number | undefined,
    layout: WorkspacePanelLayout,
): WorkspacePanelWidths {
    const minimum = PANEL_MIN[panel];
    let width = Math.max(minimum, requestedWidth);
    if (workspaceWidth) {
        const others = shownPanels(layout)
            .filter((key) => key !== panel)
            .reduce((sum, key) => sum + widths[key], 0);
        const maximum = Math.max(
            minimum,
            availablePanelWidth(workspaceWidth, layout) - others,
        );
        width = Math.min(width, maximum);
    }
    return width === widths[panel] ? widths : { ...widths, [panel]: width };
}

/**
 * Moves the line between the two chat panels `dx` pixels to the right. One
 * chat gives the other its width, so the document view does not move.
 */
export function resizeChatSplit(
    widths: WorkspacePanelWidths,
    dx: number,
): WorkspacePanelWidths {
    const total = widths.chat + widths.sideChat;
    const chat = Math.min(
        total - CHAT_MIN,
        Math.max(CHAT_MIN, widths.chat + dx),
    );
    if (total < CHAT_MIN * 2 || chat === widths.chat) return widths;
    return { ...widths, chat, sideChat: total - chat };
}

/** Whether every shown panel fits at its minimum beside the document. */
export function fitsAtMinimum(
    workspaceWidth: number,
    layout: WorkspacePanelLayout,
): boolean {
    const minimumTotal = shownPanels(layout).reduce(
        (sum, key) => sum + PANEL_MIN[key],
        0,
    );
    return availablePanelWidth(workspaceWidth, layout) >= minimumTotal;
}

/**
 * How much of the workspace can sit side by side: every panel with a second
 * chat, every panel with one chat, or just one panel at a time. A folded
 * explorer gives up its width, so it needs less room.
 */
export type WorkspaceRoom = "single" | "split" | "splitWithSideChat";

export function workspaceRoom(
    workspaceWidth: number,
    explorerCollapsed = false,
): WorkspaceRoom {
    if (
        fitsAtMinimum(workspaceWidth, { explorerCollapsed, sideChatOpen: true })
    )
        return "splitWithSideChat";
    if (
        fitsAtMinimum(workspaceWidth, {
            explorerCollapsed,
            sideChatOpen: false,
        })
    )
        return "split";
    return "single";
}

export type PanelEdge = "first" | "middle" | "last";

/**
 * Which panels sit on the workspace's edges, by where they are on screen:
 * the explorer is first; the last is the chat (or the side chat) with the
 * viewer in the center, and the viewer with it on the right. A hidden viewer
 * keeps its place (its rail stands there), so it does not change the order.
 */
export function panelEdge(
    panel: "explorer" | "document" | "chat" | "sideChat",
    layout: WorkspacePanelLayout,
): PanelEdge {
    const chats = layout.sideChatOpen
        ? (["chat", "sideChat"] as const)
        : (["chat"] as const);
    const order =
        layout.documentPosition === "side"
            ? ["explorer", ...chats, "document"]
            : ["explorer", "document", ...chats];
    const index = order.indexOf(panel);
    if (index === 0) return "first";
    return index === order.length - 1 ? "last" : "middle";
}

/** The corner rounding for each edge, from md up (a phone shows one panel). */
export const PANEL_EDGE_CLASS: Record<PanelEdge, string> = {
    first: "md:rounded-l-2xl md:rounded-r-lg",
    middle: "md:rounded-lg",
    last: "md:rounded-l-lg md:rounded-r-2xl",
};

export type WorkspaceView = {
    /** One panel at a time, chosen with the view switcher. */
    singleView: boolean;
    /** Whether a second chat can be opened or seen beside the others. */
    sideChatShown: boolean;
    /** An open side chat that no longer fits and must be closed. */
    closeSideChat: boolean;
};

/**
 * What the workspace shows for a measured `room`. Until it is measured
 * (`null`) the safe layout is one panel; a side chat is never left open where
 * it cannot be seen or closed.
 */
export function workspaceView(
    room: WorkspaceRoom | null,
    sideChatOpen: boolean,
): WorkspaceView {
    const sideChatFits = room === "splitWithSideChat";
    const closeSideChat = sideChatOpen && room !== null && !sideChatFits;
    const singleView = room === null || room === "single" || closeSideChat;
    return {
        singleView,
        sideChatShown: !singleView && sideChatFits,
        closeSideChat,
    };
}
