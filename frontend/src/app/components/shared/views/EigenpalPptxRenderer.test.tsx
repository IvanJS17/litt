import type { ReactNode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PptxRenderer from "./EigenpalPptxRenderer";

const state = vi.hoisted(() => ({
    props: null as Record<string, unknown> | null,
    found: [] as unknown[],
    find: vi.fn(),
    clear: vi.fn(),
    setSelection: vi.fn(),
}));

vi.mock("@pptx-editor.dev/core/styles/editor.css", () => ({}));
vi.mock("@pptx-editor.dev/react", () => {
    const editor = (props: Record<string, unknown> & { children?: ReactNode }) => {
        state.props = props;
        return <div>{props.children}</div>;
    };
    const PptxEditor = Object.assign(editor, { SlideRail: { Collapse: () => null, Expand: () => null } });
    return {
        PptxEditor,
        useEditorState: (select: (snapshot: { status: string }) => unknown) => select({ status: "ready" }),
        useOpenFailure: () => ({ failure: null }),
        useDocumentSearch: () => ({ find: state.find, clear: state.clear }),
        usePptxEditor: () => ({ setSelection: state.setSelection }),
    };
});

beforeEach(() => {
    state.find.mockReset();
    state.clear.mockReset();
    state.setSelection.mockReset();
});
afterEach(cleanup);

const renderDeck = (quotes?: string[]) =>
    render(<PptxRenderer bytes={new ArrayBuffer(1)} quotes={quotes} onReady={vi.fn()} onRefused={vi.fn()} />);

describe("EigenpalPptxRenderer", () => {
    it("selects the first cited passage the deck holds", () => {
        state.find.mockReturnValue([{}]);
        renderDeck(["monthly rent"]);

        expect(state.find).toHaveBeenCalledWith(expect.any(String), { selectFirst: true });
        expect(state.clear).not.toHaveBeenCalled();
    });

    it("leaves nothing selected when the deck does not hold the quote", () => {
        state.find.mockReturnValue([]);
        renderDeck(["not in the deck"]);

        expect(state.clear).toHaveBeenCalled();
        expect(state.setSelection).toHaveBeenCalledWith({ kind: "none" });
    });

    it("gives the editor LiTT's catalog as its words, the library's holes intact", () => {
        renderDeck();

        const locale = state.props?.locale as Record<string, Record<string, string>>;
        // The test catalog is en-US; EigenpalPptxLocale.test.tsx holds the whole-catalog check.
        expect(locale.zoom.fit).toBe("Fit to window");
        expect(locale.link.announce).toBe("Link: {url}. Press F6 for its actions.");
        expect(locale.link.goToTarget).toBe("Go to {target}");
        expect(locale.rail.slideLabel).toBe("Slide {index}");
        expect(locale.disabled.viewing).toBe("The presentation is open for viewing");
    });

    it("turns off every menu that offers slide actions: the canvas's, the rail's and the sections'", () => {
        renderDeck();

        expect(state.props?.mode).toBe("view");
        expect(state.props?.contextMenu).toBe(false);
        // `contextMenu={false}` does not reach the rail; EigenpalPptxRailMenu.test.tsx drives the real editor.
        expect(state.props?.popups).toEqual({ railContextMenu: false, sectionContextMenu: false });
    });
});
