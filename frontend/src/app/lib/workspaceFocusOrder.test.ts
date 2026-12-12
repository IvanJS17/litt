import { afterEach, describe, expect, it } from "vitest";
import {
    focusStopOf,
    focusTargetOf,
    nextFocusStop,
    skipToContentStop,
    workspaceFocusStops,
    type WorkspaceFocusLayout,
} from "./workspaceFocusOrder";

const A: WorkspaceFocusLayout = {
    documentPosition: "center",
    documentHidden: false,
    explorerFolded: false,
    sideChatShown: false,
    singleView: false,
};
const B: WorkspaceFocusLayout = { ...A, documentPosition: "side" };

// F6 and Shift+F6 walk the panels in the order they are drawn, left to right,
// never the DOM order (which stays fixed so nothing remounts).
describe("workspaceFocusStops", () => {
    it("follows the screen in A: explorer, viewer, chat", () => {
        expect(workspaceFocusStops(A)).toEqual(["explorer", "document", "chat"]);
        expect(workspaceFocusStops({ ...A, sideChatShown: true })).toEqual([
            "explorer", "document", "chat", "sideChat",
        ]);
    });

    it("follows the screen in B: explorer, chat, viewer", () => {
        expect(workspaceFocusStops(B)).toEqual(["explorer", "chat", "document"]);
        expect(workspaceFocusStops({ ...B, sideChatShown: true })).toEqual([
            "explorer", "chat", "sideChat", "document",
        ]);
    });

    it("stops at a rail where its panel is folded, in the place the panel had", () => {
        expect(workspaceFocusStops({ ...A, documentHidden: true })).toEqual(["explorer", "document-rail", "chat"]);
        expect(workspaceFocusStops({ ...B, documentHidden: true })).toEqual(["explorer", "chat", "document-rail"]);
        expect(workspaceFocusStops({ ...A, explorerFolded: true })).toEqual(["explorer-rail", "document", "chat"]);
    });

    it("has no stops where one panel shows at a time (the switcher is the way)", () => {
        expect(workspaceFocusStops({ ...A, singleView: true })).toEqual([]);
    });
});

describe("nextFocusStop", () => {
    const stops = workspaceFocusStops(B);

    it("moves forward and wraps", () => {
        expect(nextFocusStop(stops, "explorer", false)).toBe("chat");
        expect(nextFocusStop(stops, "chat", false)).toBe("document");
        expect(nextFocusStop(stops, "document", false)).toBe("explorer");
    });

    it("moves backward and wraps with Shift", () => {
        expect(nextFocusStop(stops, "document", true)).toBe("chat");
        expect(nextFocusStop(stops, "explorer", true)).toBe("document");
    });

    it("enters at the first stop, or the last with Shift, from outside the workspace", () => {
        expect(nextFocusStop(stops, null, false)).toBe("explorer");
        expect(nextFocusStop(stops, null, true)).toBe("document");
        expect(nextFocusStop([], null, false)).toBeNull();
    });
});

describe("skipToContentStop (the center panel)", () => {
    it("is the viewer in A and the chat in B", () => {
        expect(skipToContentStop(A)).toBe("document");
        expect(skipToContentStop(B)).toBe("chat");
    });

    it("is the chat when the viewer is folded, wherever it sat", () => {
        expect(skipToContentStop({ ...A, documentHidden: true })).toBe("chat");
        expect(skipToContentStop({ ...B, documentHidden: true })).toBe("chat");
    });

    it("is the page itself where one panel shows at a time", () => {
        expect(skipToContentStop({ ...A, singleView: true })).toBeNull();
    });
});

describe("finding a stop in the page", () => {
    afterEach(() => { document.body.innerHTML = ""; });
    const page = () => {
        document.body.innerHTML = `
            <main id="root">
                <div data-workspace-panel="explorer" id="explorer"><button id="inside">row</button></div>
                <div data-workspace-panel="document-rail"><button id="rail">show</button></div>
                <div data-workspace-panel="unknown" id="odd"></div>
                <div data-chat-pane="primary" id="chat"><textarea id="composer"></textarea></div>
                <div data-chat-pane="side" id="side"></div>
            </main>
            <button id="outside">elsewhere</button>`;
        return document.getElementById("root");
    };

    it("tells which panel holds an element, by what the panel carries", () => {
        const root = page();
        expect(focusStopOf(document.getElementById("inside"), root)).toBe("explorer");
        expect(focusStopOf(document.getElementById("rail"), root)).toBe("document-rail");
        expect(focusStopOf(document.getElementById("composer"), root)).toBe("chat");
        expect(focusStopOf(document.getElementById("side"), root)).toBe("sideChat");
    });

    it("says nothing for an element outside the workspace, in an unknown panel, or no element", () => {
        const root = page();
        expect(focusStopOf(document.getElementById("outside"), root)).toBeNull();
        expect(focusStopOf(document.getElementById("odd"), root)).toBeNull();
        expect(focusStopOf(null, root)).toBeNull();
        expect(focusStopOf(document.getElementById("inside"), null)).toBeNull();
    });

    it("sends the keyboard to the panel, or to the button of a rail", () => {
        const root = page();
        expect(focusTargetOf(root, "explorer")?.id).toBe("explorer");
        expect(focusTargetOf(root, "chat")?.id).toBe("chat");
        expect(focusTargetOf(root, "sideChat")?.id).toBe("side");
        expect(focusTargetOf(root, "document-rail")?.id).toBe("rail");
        expect(focusTargetOf(root, "document")).toBeNull();
        expect(focusTargetOf(root, "explorer-rail")).toBeNull();
        expect(focusTargetOf(null, "chat")).toBeNull();
    });
});
