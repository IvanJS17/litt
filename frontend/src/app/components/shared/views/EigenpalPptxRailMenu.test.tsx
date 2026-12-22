import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import PptxRenderer from "./EigenpalPptxRenderer";

// The real editor, not a mock: the viewer is read-only, so nothing in it may offer slide
// actions. `contextMenu={false}` only silences the canvas menu; the slide rail has its own.

vi.mock("@pptx-editor.dev/core/styles/editor.css", () => ({}));
afterEach(cleanup);
beforeAll(() => {
    // jsdom has no layout engine; the editor only needs these to exist.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});

const deck = new Uint8Array(readFileSync(path.join(__dirname, "__fixtures__/pptx/three-slides.pptx")));
const bytes = deck.buffer as ArrayBuffer;

it("offers no slide menu on a right click or the ContextMenu key over a rail thumbnail", async () => {
    const onReady = vi.fn();
    const { container } = render(<PptxRenderer bytes={bytes} onReady={onReady} onRefused={vi.fn()} />);
    await waitFor(() => expect(container.querySelectorAll(".pptx-rail__item").length).toBe(3), { timeout: 15000 });

    const thumb = container.querySelector(".pptx-rail__item") as HTMLElement;
    fireEvent.contextMenu(thumb, { clientX: 20, clientY: 20 });
    fireEvent.keyDown(thumb, { key: "ContextMenu" });
    fireEvent.keyDown(thumb, { key: "F10", shiftKey: true });

    // Give a menu the time to mount, then look at the whole document, portals included.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.querySelector(".pptx-contextmenu, [role='menu']")).toBeNull();
});
