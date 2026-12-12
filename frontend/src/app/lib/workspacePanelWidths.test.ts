import { describe, expect, it } from "vitest";
import {
    DOCUMENT_USEFUL_MIN,
    explorerFoldsForRoom,
    fitPanelWidths,
    fitsAtMinimum,
    panelEdge,
    RAIL_WIDTH,
    resizeChatSplit,
    resizePanel,
    workspaceRoom,
    workspaceView,
} from "./workspacePanelWidths";

const widths = { explorer: 280, chat: 420, sideChat: 420, document: 480 };
const oneChat = { explorerCollapsed: false, sideChatOpen: false };
const twoChats = { explorerCollapsed: false, sideChatOpen: true };

/** What is left for the document view. */
function documentWidth(
    fitted: typeof widths,
    workspaceWidth: number,
    layout: typeof oneChat,
) {
    return (
        workspaceWidth -
        (layout.explorerCollapsed ? 48 : fitted.explorer + 12) -
        fitted.chat -
        (layout.sideChatOpen ? fitted.sideChat + 6 : 0)
    );
}

describe("fitPanelWidths", () => {
    it("leaves panels that fit alone", () => {
        expect(fitPanelWidths(widths, 1400, oneChat)).toBe(widths);
        expect(fitPanelWidths(widths, 1600, twoChats)).toBe(widths);
    });

    it("ignores a closed side chat", () => {
        // 280 + 420 + 12 leaves the document 388 of 1100.
        expect(fitPanelWidths(widths, 1100, oneChat)).toBe(widths);
    });

    it("narrows the panels when a second chat opens, keeping the document's minimum", () => {
        const fitted = fitPanelWidths(widths, 1300, twoChats);
        expect(fitted.explorer).toBeLessThan(widths.explorer);
        expect(fitted.chat).toBeLessThan(widths.chat);
        expect(fitted.sideChat).toBeLessThan(widths.sideChat);
        expect(documentWidth(fitted, 1300, twoChats)).toBeCloseTo(320);
    });

    it("stops at each panel's minimum", () => {
        expect(fitPanelWidths(widths, 900, twoChats)).toEqual({
            explorer: 160,
            chat: 320,
            sideChat: 320,
            document: 480,
        });
    });

    it("leaves a collapsed explorer's width untouched", () => {
        const collapsed = { explorerCollapsed: true, sideChatOpen: true };
        const fitted = fitPanelWidths(widths, 1100, collapsed);
        expect(fitted.explorer).toBe(280);
        expect(documentWidth(fitted, 1100, collapsed)).toBeCloseTo(320);
    });
});

describe("resizePanel", () => {
    it("holds a panel to what the others and the document leave", () => {
        // 1400 - 320 (document) - 18 (dividers) - 280 - 420 = 362.
        expect(resizePanel(widths, "chat", 900, 1400, twoChats).chat).toBe(362);
        expect(resizePanel(widths, "chat", 900, 1400, oneChat).chat).toBe(788);
    });

    it("never goes below the panel's minimum", () => {
        expect(resizePanel(widths, "chat", 10, 1400, oneChat).chat).toBe(320);
        expect(
            resizePanel(widths, "explorer", 10, undefined, oneChat).explorer,
        ).toBe(160);
    });
});

describe("resizeChatSplit", () => {
    it("trades width between the chats, leaving the document alone", () => {
        expect(resizeChatSplit(widths, 50)).toEqual({
            explorer: 280,
            chat: 470,
            sideChat: 370,
            document: 480,
        });
    });

    it("keeps both chats at their minimum", () => {
        expect(resizeChatSplit(widths, 500).sideChat).toBe(320);
        expect(resizeChatSplit(widths, -500).chat).toBe(320);
    });
});

describe("panels with nothing left to give or take", () => {
    const atMinimum = { explorer: 160, chat: 320, sideChat: 320, document: 320 };

    it("leaves panels already at their minimum alone, however little room there is", () => {
        expect(fitPanelWidths(atMinimum, 900, twoChats)).toBe(atMinimum);
    });

    it("fits a single chat beside a collapsed explorer", () => {
        const collapsed = { explorerCollapsed: true, sideChatOpen: false };
        // 800 - 320 (document) - 48 (42px rail + 6px gap) = 432 for the chat.
        expect(
            fitPanelWidths({ ...widths, chat: 600 }, 800, collapsed).chat,
        ).toBeCloseTo(432);
        expect(resizePanel(widths, "chat", 900, 800, collapsed).chat).toBe(432);
    });

    it("returns the same widths when a resize changes nothing", () => {
        expect(resizePanel(widths, "chat", 420, 1400, oneChat)).toBe(widths);
        expect(resizeChatSplit(widths, 0)).toBe(widths);
        // Already at its minimum: it cannot give any more to the other.
        const sideAtMinimum = { ...widths, sideChat: 320 };
        expect(resizeChatSplit(sideAtMinimum, 40)).toBe(sideAtMinimum);
    });

    it("does not split two chats that are both below their minimum", () => {
        const cramped = { explorer: 160, chat: 300, sideChat: 300, document: 480 };
        expect(resizeChatSplit(cramped, 20)).toBe(cramped);
    });
});

describe("fitsAtMinimum", () => {
    it("says when a second chat needs the explorer's room", () => {
        expect(fitsAtMinimum(1100, oneChat)).toBe(true);
        expect(fitsAtMinimum(1100, twoChats)).toBe(false);
        expect(fitsAtMinimum(1200, twoChats)).toBe(true);
    });

    it("needs less room when the explorer is folded", () => {
        const folded = { explorerCollapsed: true, sideChatOpen: true };
        // Document 320 + two chats 640 + folded explorer 48 (42 rail + 6 gap) + divider 6.
        expect(fitsAtMinimum(1013, folded)).toBe(false);
        expect(fitsAtMinimum(1014, folded)).toBe(true);
    });
});

describe("workspaceRoom", () => {
    // Explorer 160 + document 320 + chat 320 + two 6 px dividers = 812; a
    // second chat adds 320 + 6 = 1138.
    it("splits the workspace only where every panel fits at its minimum", () => {
        // A 768 px tablet with the sidebar folded leaves about 690 px.
        expect(workspaceRoom(690)).toBe("single");
        expect(workspaceRoom(811)).toBe("single");
        expect(workspaceRoom(812)).toBe("split");
        expect(workspaceRoom(1137)).toBe("split");
        expect(workspaceRoom(1138)).toBe("splitWithSideChat");
    });
});

describe("workspaceRoom with a folded explorer", () => {
    // Folded explorer 48 + document 320 + chat 320 = 688; a second chat adds
    // 320 + 6 = 1014.
    it("offers the side chat where the open explorer would not fit it", () => {
        expect(workspaceRoom(1013, true)).toBe("split");
        expect(workspaceRoom(1014, true)).toBe("splitWithSideChat");
        expect(workspaceRoom(1014, false)).toBe("split");
        expect(workspaceRoom(687, true)).toBe("single");
        expect(workspaceRoom(688, true)).toBe("split");
    });
});

describe("workspaceView", () => {
    it("is one panel until the room is measured", () => {
        expect(workspaceView(null, false)).toEqual({
            singleView: true,
            sideChatShown: false,
            closeSideChat: false,
        });
        // A side chat in the address is kept until we know it cannot fit.
        expect(workspaceView(null, true).closeSideChat).toBe(false);
    });

    it("shows the panels side by side where they fit", () => {
        expect(workspaceView("split", false)).toEqual({
            singleView: false,
            sideChatShown: false,
            closeSideChat: false,
        });
        expect(workspaceView("splitWithSideChat", true)).toEqual({
            singleView: false,
            sideChatShown: true,
            closeSideChat: false,
        });
    });

    it("closes an open side chat that stops fitting", () => {
        expect(workspaceView("split", true)).toEqual({
            singleView: true,
            sideChatShown: false,
            closeSideChat: true,
        });
        expect(workspaceView("single", true).closeSideChat).toBe(true);
        expect(workspaceView("single", false).closeSideChat).toBe(false);
    });
});

describe("the viewer on the right (chat in the center)", () => {
    const side = { explorerCollapsed: false, sideChatOpen: false, documentPosition: "side" as const };
    const sideTwo = { ...side, sideChatOpen: true };

    /** What is left for the chat in the center. */
    const centerWidth = (
        fitted: typeof widths,
        workspaceWidth: number,
        layout: typeof side,
    ) =>
        workspaceWidth -
        (layout.explorerCollapsed ? 48 : fitted.explorer + 12) -
        fitted.document -
        (layout.sideChatOpen ? fitted.sideChat + 6 : 0);

    it("leaves panels that fit alone and ignores the chat's own width", () => {
        expect(fitPanelWidths(widths, 1400, side)).toBe(widths);
        expect(fitPanelWidths({ ...widths, chat: 9999 }, 1400, side)).toEqual({
            ...widths,
            chat: 9999,
        });
    });

    it("shrinks the viewer, the explorer and the side chat to keep the center's minimum", () => {
        const fitted = fitPanelWidths(widths, 1300, sideTwo);
        expect(fitted.document).toBeLessThan(widths.document);
        expect(fitted.explorer).toBeLessThan(widths.explorer);
        expect(fitted.sideChat).toBeLessThan(widths.sideChat);
        expect(fitted.chat).toBe(widths.chat);
        expect(centerWidth(fitted, 1300, sideTwo)).toBeCloseTo(320);
    });

    it("stops the viewer at 320", () => {
        expect(fitPanelWidths(widths, 700, side).document).toBe(320);
    });

    it("sizes the viewer between 320 and what the others leave", () => {
        expect(resizePanel(widths, "document", 100, 1400, side).document).toBe(320);
        expect(resizePanel(widths, "document", 5000, 1400, side).document).toBe(
            1400 - 320 - 280 - 12,
        );
        expect(resizePanel(widths, "document", 5000, 1400, sideTwo).document).toBe(
            1400 - 320 - 280 - 18 - 420,
        );
        expect(resizePanel(widths, "document", 600, undefined, side).document).toBe(600);
    });

    it("gives the same room, and fits at the same widths, as the chat in the center", () => {
        const center = { explorerCollapsed: false, sideChatOpen: false };
        for (const px of [600, 700, 960, 1000, 1100, 1300, 1400]) {
            for (const collapsed of [false, true]) {
                for (const open of [false, true]) {
                    expect(
                        fitsAtMinimum(px, { explorerCollapsed: collapsed, sideChatOpen: open, documentPosition: "side" }),
                    ).toBe(
                        fitsAtMinimum(px, { explorerCollapsed: collapsed, sideChatOpen: open }),
                    );
                }
            }
        }
        expect(workspaceRoom(1400)).toBe("splitWithSideChat");
        expect(fitsAtMinimum(1000, center)).toBe(true);
    });
});

describe("a hidden viewer", () => {
    const hidden = { explorerCollapsed: false, sideChatOpen: false, documentHidden: true };
    const hiddenTwo = { ...hidden, sideChatOpen: true };

    it("makes the chat the flexible panel: its width stops counting", () => {
        // 280 + 12 + rail 42 = 334; the chat keeps 320 of 700 beside them.
        expect(fitPanelWidths({ ...widths, chat: 9999 }, 700, hidden).chat).toBe(9999);
        expect(fitPanelWidths(widths, 1400, hidden)).toBe(widths);
    });

    it("counts the rail in the room the other panels share", () => {
        const fitted = fitPanelWidths(widths, 900, hiddenTwo);
        // 900 - 320 (chat) - 12 - 6 - 42 (rail) = 520 for explorer + side chat.
        expect(fitted.explorer + fitted.sideChat).toBeCloseTo(520);
        expect(fitted.chat).toBe(widths.chat);
        expect(fitted.document).toBe(widths.document);
    });

    it("resizes the side chat with the rail's room, in either position", () => {
        const bothHidden = { ...hiddenTwo, documentPosition: "side" as const };
        for (const layout of [hiddenTwo, bothHidden]) {
            expect(resizePanel(widths, "sideChat", 5000, 1400, layout).sideChat).toBe(
                1400 - 320 - 280 - 18 - 42,
            );
        }
    });

    it("needs less room than with the viewer shown", () => {
        // Hidden: explorer 160 + 12 + rail 42 + a flexible chat of 320 = 534.
        expect(fitsAtMinimum(533, hidden)).toBe(false);
        expect(fitsAtMinimum(534, hidden)).toBe(true);
        // Shown: explorer 160 + 12 + chat 320 + viewer 320 = 812.
        expect(fitsAtMinimum(811, { ...hidden, documentHidden: false })).toBe(false);
        expect(fitsAtMinimum(812, { ...hidden, documentHidden: false })).toBe(true);
    });

    it("ignores the explorer's rail when the viewer is hidden too", () => {
        const both = { ...hidden, explorerCollapsed: true };
        expect(fitPanelWidths(widths, 1400, both)).toBe(widths);
    });
});

describe("panelEdge", () => {
    const edges = (layout: Parameters<typeof panelEdge>[1]) =>
        (["explorer", "document", "chat", "sideChat"] as const)
            .filter((panel) => panel !== "sideChat" || layout.sideChatOpen)
            .map((panel) => panelEdge(panel, layout));

    it("follows the screen order with the viewer in the center", () => {
        expect(edges(oneChat)).toEqual(["first", "middle", "last"]);
        expect(edges(twoChats)).toEqual(["first", "middle", "middle", "last"]);
    });

    it("follows the screen order with the viewer on the right", () => {
        const side = { ...oneChat, documentPosition: "side" as const };
        expect(edges(side)).toEqual(["first", "last", "middle"]);
        expect(
            edges({ ...twoChats, documentPosition: "side" as const }),
        ).toEqual(["first", "last", "middle", "middle"]);
    });

    it("does not move the viewer's rail", () => {
        expect(edges({ ...oneChat, documentHidden: true })).toEqual(edges(oneChat));
    });
});

describe("rails (design-system.md: a 42px rail)", () => {
    it("is 42px wide, the width the explorer and viewer rails are drawn at", () => {
        expect(RAIL_WIDTH).toBe(42);
    });
});

describe("explorerFoldsForRoom (the explorer folds before the viewer is crushed)", () => {
    const minimum = { explorer: 160, chat: 320, sideChat: 320, document: 320 };

    it("folds the explorer at 900px, with the viewer in the center or on the right", () => {
        expect(DOCUMENT_USEFUL_MIN).toBe(420);
        expect(explorerFoldsForRoom(900, oneChat)).toBe(true);
        expect(explorerFoldsForRoom(900, { ...oneChat, documentPosition: "side" })).toBe(true);
    });

    it("judges by the widths the panels have now: default widths fold up to 1132px", () => {
        // 280 + 420 + 12 + 420 = 1132. The old test on the minimum widths left
        // the viewer at 320-420 between ~912 and 1132 without folding.
        expect(explorerFoldsForRoom(1000, oneChat)).toBe(true);
        expect(explorerFoldsForRoom(1131, oneChat)).toBe(true);
        expect(explorerFoldsForRoom(1132, oneChat)).toBe(false);
        expect(explorerFoldsForRoom(1400, oneChat)).toBe(false);
    });

    it("never leaves the viewer under its useful minimum while the explorer is open", () => {
        for (let width = 700; width <= 1600; width += 7) {
            for (const layout of [oneChat, twoChats]) {
                if (explorerFoldsForRoom(width, layout)) continue;
                const fitted = fitPanelWidths(widths, width, layout);
                expect(documentWidth(fitted, width, layout)).toBeGreaterThanOrEqual(DOCUMENT_USEFUL_MIN);
            }
            if (!explorerFoldsForRoom(width, { ...oneChat, documentPosition: "side" })) {
                const fitted = fitPanelWidths(widths, width, { ...oneChat, documentPosition: "side" });
                expect(fitted.document).toBeGreaterThanOrEqual(DOCUMENT_USEFUL_MIN);
            }
        }
    });

    it("follows a narrower explorer and chat the person chose: 160 + 320 + 12 + 420 = 912", () => {
        expect(explorerFoldsForRoom(911, oneChat, minimum)).toBe(true);
        expect(explorerFoldsForRoom(912, oneChat, minimum)).toBe(false);
    });

    it("unfolds by itself when room returns, with nothing remembered", () => {
        expect(explorerFoldsForRoom(1131, oneChat)).toBe(true);
        expect(explorerFoldsForRoom(1132, oneChat)).toBe(false);
    });

    it("folds when narrow and unfolds when wide again, in A and in B, judged on the widths the person chose", () => {
        // The squeezed widths (what a narrow window shows) are never the input: they
        // would keep the explorer folded once the window widens.
        for (const layout of [oneChat, { ...oneChat, documentPosition: "side" as const }]) {
            expect(explorerFoldsForRoom(900, layout, widths)).toBe(true);
            expect(explorerFoldsForRoom(1366, layout, widths)).toBe(false);
            expect(explorerFoldsForRoom(1600, layout, widths)).toBe(false);
        }
    });

    it("needs more room with a second chat", () => {
        // 280 + 420 + 420 + 18 + 420 = 1558.
        expect(explorerFoldsForRoom(1557, twoChats)).toBe(true);
        expect(explorerFoldsForRoom(1558, twoChats)).toBe(false);
    });

    it("does not apply when the person folded the explorer or the viewer is hidden", () => {
        expect(explorerFoldsForRoom(900, { ...oneChat, explorerCollapsed: true })).toBe(false);
        expect(explorerFoldsForRoom(900, { ...oneChat, documentHidden: true })).toBe(false);
    });

    it("leaves the viewer at least its useful minimum at 900px once folded, in both layouts", () => {
        const folded = { ...oneChat, explorerCollapsed: true };
        const center = fitPanelWidths(widths, 900, folded);
        expect(900 - 48 - 6 - center.chat).toBeGreaterThanOrEqual(DOCUMENT_USEFUL_MIN);
        const side = { ...folded, documentPosition: "side" as const };
        expect(fitPanelWidths(widths, 900, side).document).toBeGreaterThanOrEqual(DOCUMENT_USEFUL_MIN);
    });
});

describe("explorerFoldsForRoom protects the CENTER panel, whichever it is (A: viewer, B: chat)", () => {
    const layoutA = oneChat;
    const layoutB = { ...oneChat, documentPosition: "side" as const };

    it("A: the viewer in the center keeps 420 (folds below 1132) at 1100 / 1150 / 1200", () => {
        expect(explorerFoldsForRoom(1100, layoutA)).toBe(true);
        expect(explorerFoldsForRoom(1150, layoutA)).toBe(false);
        expect(explorerFoldsForRoom(1200, layoutA)).toBe(false);
    });

    it("B: the chat in the center keeps 420 too: it folds at 1100 and 1150, not at 1200", () => {
        // 280 explorer + 480 viewer + 12 + 420 chat = 1192 with the viewer's default width.
        expect(explorerFoldsForRoom(1100, layoutB)).toBe(true);
        expect(explorerFoldsForRoom(1150, layoutB)).toBe(true);
        expect(explorerFoldsForRoom(1191, layoutB)).toBe(true);
        expect(explorerFoldsForRoom(1192, layoutB)).toBe(false);
        expect(explorerFoldsForRoom(1200, layoutB)).toBe(false);
    });

    it("is the same threshold in A and B when the side panel has the same width (1132)", () => {
        const equal = { ...widths, document: 420 };
        for (const width of [1100, 1131, 1132, 1150, 1200]) {
            expect(explorerFoldsForRoom(width, layoutB, equal)).toBe(explorerFoldsForRoom(width, layoutA, equal));
        }
        expect(explorerFoldsForRoom(1131, layoutB, equal)).toBe(true);
        expect(explorerFoldsForRoom(1132, layoutB, equal)).toBe(false);
    });

    it("never leaves the chat in the center under 420 while the explorer is open in B", () => {
        for (let width = 700; width <= 1600; width += 5) {
            for (const layout of [layoutB, { ...layoutB, sideChatOpen: true }]) {
                if (explorerFoldsForRoom(width, layout)) continue;
                const fitted = fitPanelWidths(widths, width, layout);
                const centre =
                    width - fitted.explorer - fitted.document - (layout.sideChatOpen ? fitted.sideChat + 6 : 0) - 12;
                expect(centre).toBeGreaterThanOrEqual(DOCUMENT_USEFUL_MIN);
            }
        }
    });
});
