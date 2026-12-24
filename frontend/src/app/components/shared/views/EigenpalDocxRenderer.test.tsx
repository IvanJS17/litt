import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { docxModules } from "@/app/lib/docxReviewModule";
import DocxRenderer from "./EigenpalDocxRenderer";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import esMX from "../../../../../../packages/i18n/messages/es-MX.json";

const state = vi.hoisted(() => ({
    props: {} as Record<string, unknown>,
    user: { id: "user-1", email: "reviewer@example.test" } as { id: string; email: string } | null,
    name: "Signed-in reviewer" as string | null,
    failure: null as { reason: string } | null,
    panel: {} as Record<string, unknown>,
    editorKeyDown: vi.fn(),
}));
vi.mock("@docx-editor.dev/react", () => ({ useOpenFailure: () => ({ failure: state.failure }), DocxEditor: (props: Record<string, unknown> & { children?: React.ReactNode }) => { state.props = props; return <div>{props.children}<div className="docx-toolbar" role="toolbar" /><div className="docx-paginated-surface" /><div className="docx-editor__scroll-container" /><div contentEditable suppressContentEditableWarning tabIndex={0} aria-label="Document content" data-testid="docx-content" ref={(node) => { if (node) { node.addEventListener("keydown", state.editorKeyDown); } }} /></div>; } }));
vi.mock("@docx-editor.dev/fonts", () => ({ packagedFonts: () => ({}) }));
vi.mock("./DocxReviewPanel", () => ({ DocxReviewPanel: (props: Record<string, unknown>) => { state.panel = props; return null; } }));
vi.mock("@/app/contexts/AuthContext", () => ({ useOptionalAuth: () => ({ user: state.user }) }));
vi.mock("@/app/contexts/UserProfileContext", () => ({ useOptionalUserProfile: () => ({ profile: { displayName: state.name } }) }));

it("registers the open-source review module and updates author without replacing document bytes", () => {
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused: vi.fn(), onChange: vi.fn() };
    const { rerender } = render(<DocxRenderer {...props} />);
    const document = state.props.document;
    expect(state.props.modules).toBe(docxModules);
    expect(state.props.i18n).toEqual({
        formattingBar: { commentsAndChanges: "Comments" },
        contextMenu: { copyFormattingShortcut: "Ctrl+Alt+C" },
    });
    expect(state.props.author).toBe("Signed-in reviewer");
    expect(state.props.onChange).toBe(props.onChange);
    state.name = null;
    rerender(<DocxRenderer {...props} />);
    expect(state.props.author).toBe("reviewer@example.test");
    expect(state.props.document).toBe(document);
    state.user = null;
    rerender(<DocxRenderer {...props} />);
    expect(state.props.author).toBeUndefined();
    rerender(<DocxRenderer {...props} author="Standalone reviewer" />);
    expect(state.props.author).toBe("Standalone reviewer");
});


it("locks the native editor when Edit is off without replacing its document", () => {
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused: vi.fn() };
    const { rerender } = render(<DocxRenderer {...props} toolbarVisible={false} />);
    const document = state.props.document;
    expect(state.props.mode).toBe("view");
    rerender(<DocxRenderer {...props} toolbarVisible />);
    expect(state.props.mode).toBe("edit");
    expect(state.props.document).toBe(document);
    rerender(<DocxRenderer {...props} toolbarVisible={false} />);
    expect(state.props.mode).toBe("view");
    expect(state.props.document).toBe(document);
    rerender(<DocxRenderer {...props} mode="view" toolbarVisible />);
    expect(state.props.mode).toBe("view");
});

it("toggles navigation from More and follows the panel close action", async () => {
    const user = userEvent.setup();
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused: vi.fn() };
    const { unmount } = render(<DocxRenderer {...props} />);
    const editor = {
        snapshot: () => ({ reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
    };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const navigation = () => state.props.navigation as { toggle: boolean; open: boolean; onOpenChange: (open: boolean) => void };
    const more = within(screen.getByRole("toolbar")).getByRole("button", { name: "More" });
    expect(navigation().toggle).toBe(false);
    expect(navigation().open).toBe(false);
    expect(screen.queryByRole("button", { name: "Document navigation" })).toBeNull();
    await user.click(more);
    expect(screen.getByRole("menuitemcheckbox", { name: "Navigation pane" })).toHaveAttribute("aria-checked", "false");
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Navigation pane" }));
    expect(navigation().open).toBe(true);
    await user.click(more);
    expect(screen.getByRole("menuitemcheckbox", { name: "Navigation pane" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Navigation pane" }));
    expect(navigation().open).toBe(false);
    await user.click(more);
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Navigation pane" }));
    act(() => navigation().onOpenChange(false));
    await user.click(more);
    expect(screen.getByRole("menuitemcheckbox", { name: "Navigation pane" })).toHaveAttribute("aria-checked", "false");
    expect(props.onError).not.toHaveBeenCalled();
    unmount();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Navigation pane" })).toBeNull();
});


it("activates the exact native body revision, including paired replacements, and clears only its own highlight", () => {
    const onReady = vi.fn();
    render(<DocxRenderer bytes={new ArrayBuffer(1)} mode="edit" onReady={onReady} onError={vi.fn()} onRefused={vi.fn()} />);
    const revision = (key: string, ids: string[], partName: string, paragraphId: string) => ({
        kind: "revision", key, isActive: false,
        item: { addresses: ids.map((id) => ({ id })), ranges: [{ partName, start: { paragraphId } }] },
    });
    const editor = {
        snapshot: () => ({ reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
        getReviewItems: () => [
            revision("header", ["8"], "/word/header1.xml", "header-paragraph"),
            revision("other", ["18"], "/word/document.xml", "first-page"),
            revision("replacement", ["7", "8"], "/word/document.xml", "third-page"),
        ],
        setActiveReviewItem: vi.fn().mockReturnValue({ ok: true }),
        clearHighlights: vi.fn(),
        findMatches: vi.fn(),
    };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const surface = onReady.mock.calls[0][0];
    expect(surface.activateRevision({ ins: "8", del: "7" })).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith("replacement", { reveal: "center" });
    // The edit replaces any citation the viewer was showing.
    expect(editor.clearHighlights).toHaveBeenLastCalledWith("citation");
    expect(surface.activateRevision({ ins: "18" })).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith("other", { reveal: "center" });
    expect(surface.activateRevision({ ins: "missing" })).toBe(false);
    expect(editor.setActiveReviewItem).toHaveBeenCalledTimes(2);
    expect(editor.findMatches).not.toHaveBeenCalled();
    // A user moving to another review item must retain that activation.
    surface.clearRevisionHighlight();
    expect(editor.setActiveReviewItem).toHaveBeenCalledTimes(2);
    surface.activateRevision({ ins: "8", del: "7" });
    vi.spyOn(editor, "getReviewItems").mockReturnValue([
        { ...revision("replacement", ["7", "8"], "/word/document.xml", "third-page"), isActive: true },
    ]);
    surface.clearRevisionHighlight();
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith(null);
    editor.setActiveReviewItem.mockReturnValueOnce({ ok: false });
    expect(surface.activateRevision({ ins: "8", del: "7" })).toBe(false);

});

it.each([
    { ids: { ins: "8" }, anchor: 12, head: 20 },
    { ids: { del: "7" }, anchor: 4, head: 12 },
])("selects only the $ids half of a native replacement that pairs it with another edit", ({ ids, anchor, head }) => {
    const onReady = vi.fn();
    render(<DocxRenderer bytes={new ArrayBuffer(1)} mode="edit" onReady={onReady} onError={vi.fn()} onRefused={vi.fn()} />);
    const position = (offset: number) => ({ paragraphId: "p", offset });
    const range = (start: number, end: number) => ({ partName: "/word/document.xml", start: position(start), end: position(end) });
    const editor = {
        snapshot: () => ({ reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
        // An unrelated deletion directly before this insertion, with no space between them.
        getReviewItems: () => [{
            kind: "revision", key: "paired", isActive: false,
            item: {
                revisionKind: "replace", replacedRangeCount: 1,
                addresses: [{ id: "7" }, { id: "8" }], ranges: [range(4, 12), range(12, 20)],
            },
        }],
        setActiveReviewItem: vi.fn().mockReturnValue({ ok: true }),
        clearHighlights: vi.fn(),
        exec: vi.fn().mockReturnValue({ ok: true }),
        query: vi.fn(() => "edit"),
    };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const surface = onReady.mock.calls[0][0];
    expect(surface.activateRevision(ids)).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith(null);
    expect(editor.exec).toHaveBeenLastCalledWith({ type: "setSelection", range: { anchor: position(anchor), head: position(head) } });
});

it.each([false, true])("selects both separated revision ranges across paragraphs=%s and preserves subsequent user selection", (crossParagraphs) => {
    const onReady = vi.fn();
    render(<DocxRenderer bytes={new ArrayBuffer(1)} mode="edit" onReady={onReady} onError={vi.fn()} onRefused={vi.fn()} />);
    const anchor = { paragraphId: "first", offset: 7 };
    const head = { paragraphId: crossParagraphs ? "last" : "first", offset: 80 };
    const revision = (key: string, id: string, start: typeof anchor, end: typeof anchor) => ({
        kind: "revision", key, isActive: false,
        item: { addresses: [{ id }], ranges: [{ partName: "/word/document.xml", start, end }] },
    });
    let selectedText = "";
    const editor = {
        snapshot: () => ({ reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
        // Native document order, independent of the caller's insertion/deletion ID order.
        getReviewItems: () => [
            revision("deletion", "7", anchor, { ...anchor, offset: 35 }),
            revision("insertion", "8", { ...head, offset: 50 }, head),
        ],
        setActiveReviewItem: vi.fn().mockReturnValue({ ok: true }),
        clearHighlights: vi.fn(),
        exec: vi.fn(() => { selectedText = "deleted text with a gap then inserted text"; return { ok: true }; }),
        query: vi.fn(() => selectedText),
        findMatches: vi.fn(),
    };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const surface = onReady.mock.calls[0][0];
    expect(surface.activateRevision({ ins: "8", del: "7" })).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenCalledWith("deletion", { reveal: "center" });
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith(null);
    expect(editor.exec).toHaveBeenLastCalledWith({ type: "setSelection", range: { anchor, head } });
    expect(editor.findMatches).not.toHaveBeenCalled();
    surface.clearRevisionHighlight();
    expect(editor.exec).toHaveBeenLastCalledWith({ type: "setSelection", range: { anchor, head: anchor } });
    surface.activateRevision({ ins: "8", del: "7" });
    selectedText = "A later user selection";
    editor.exec.mockClear();
    surface.clearRevisionHighlight();
    expect(editor.exec).not.toHaveBeenCalled();
    editor.exec.mockReturnValueOnce({ ok: false });
    expect(surface.activateRevision({ ins: "8", del: "7" })).toBe(false);
});

it("paints a citation across table cells without touching the selection, centres it, and clears it on deselect", () => {
    const onReady = vi.fn();
    render(<DocxRenderer bytes={new ArrayBuffer(1)} mode="edit" onReady={onReady} onError={vi.fn()} onRefused={vi.fn()} />);
    const paragraph = (blockId: string, text: string) => ({ blockId, text, acceptedText: text, acceptedSpans: [{ start: 0, length: text.length, acceptedStart: 0 }] });
    const editor = {
        snapshot: () => ({ reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
        getParagraphs: () => [paragraph("first-cell", "P1"), paragraph("last-cell", "4 hours"), paragraph("body", "Who signs for the client?")],
        getReviewItems: () => [{ kind: "comment", key: "comment-1", id: "1", isActive: true, text: "Who signs for the client?" }],
        setActiveReviewItem: vi.fn().mockReturnValue({ ok: true }),
        setHighlights: vi.fn().mockReturnValue({ applied: 2, unavailable: 0 }),
        clearHighlights: vi.fn(),
        scrollToBlock: vi.fn(),
        selectMatch: vi.fn(),
        exec: vi.fn(),
    };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const surface = onReady.mock.calls[0][0];
    // Citation whitespace may differ from the document's paragraph breaks.
    expect(surface.selectText("P1 4 hours")).toBe(true);
    expect(editor.setHighlights).toHaveBeenCalledWith("citation", [
        { blockId: "first-cell", start: 0, length: 2 },
        { blockId: "last-cell", start: 0, length: 7 },
    ], { color: "var(--pdf-highlight-background)" });
    expect(editor.scrollToBlock).toHaveBeenCalledWith("first-cell", { block: "center" });
    // A citation is painted, never selected: the reader's caret stays put.
    expect(editor.selectMatch).not.toHaveBeenCalled();
    expect(editor.exec).not.toHaveBeenCalled();
    surface.clearTextSelection();
    expect(editor.clearHighlights).toHaveBeenLastCalledWith("citation");

    // Ranges that no longer paint report failure and leave nothing behind.
    editor.clearHighlights.mockClear();
    editor.setHighlights.mockReturnValueOnce({ applied: 0, unavailable: 2 });
    expect(surface.selectText("P1 4 hours")).toBe(false);
    expect(editor.clearHighlights).toHaveBeenCalledWith("citation");
    expect(surface.selectText("not in the document")).toBe(false);

    // A quote of a margin comment opens its thread in the comment column, and the next citation closes it.
    // Its label says so even when the body has the same words; without it, the body comes first.
    expect(surface.selectText("Who signs for the client?")).toBe(true);
    expect(editor.setActiveReviewItem).not.toHaveBeenCalled();
    expect(surface.selectText("Comentario: Who signs for the client?")).toBe(true);
    expect(editor.exec).toHaveBeenCalledWith({ type: "toggleReviewPane" });
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith("comment-1", { reveal: "center" });
    surface.clearRevisionHighlight();
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith(null);
});

it("keeps font failures non-fatal and permits dismissing their warning", () => {
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused: vi.fn() };
    render(<DocxRenderer {...props} />);
    const document = state.props.document;
    act(() => (state.props.onFontError as (error: Error) => void)(new Error("private font URL")));
    expect(screen.getByRole("status")).toHaveTextContent("Some document fonts could not be loaded");
    expect(screen.queryByText("private font URL")).toBeNull();
    expect(props.onError).not.toHaveBeenCalled();
    expect(state.props.document).toBe(document);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(state.props.document).toBe(document);
    act(() => (state.props.onReady as (editor: unknown) => void)({
        snapshot: () => ({ parseError: new Error("invalid file"), reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
    }));
    expect(props.onError).toHaveBeenCalledOnce();
    expect(props.onReady).not.toHaveBeenCalled();
});

it("shows a vector image of the document from a data URL without touching the document bytes", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>';
    vi.stubGlobal("fetch", vi.fn(async () => ({ blob: async () => new Blob([svg], { type: "image/svg+xml" }) }) as Response));
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const { container } = render(<DocxRenderer bytes={bytes} mode="edit" onReady={vi.fn()} onError={vi.fn()} onRefused={vi.fn()} />);
    const document = state.props.document as Uint8Array;
    const img = window.document.createElement("img");
    img.setAttribute("src", "blob:http://app.test/part");
    container.querySelector(".docx-paginated-surface")!.append(img);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(img.getAttribute("src")).toBe(`data:image/svg+xml;base64,${btoa(svg)}`);
    expect(Array.from(document)).toEqual([1, 2, 3]);
    vi.unstubAllGlobals();
});

it("turns off the packaged open-failure dialog and reports a refusal, whenever it comes", () => {
    state.failure = null;
    const onRefused = vi.fn();
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused };
    const { rerender } = render(<DocxRenderer {...props} />);
    expect(state.props.openFailure).toBe(false);
    expect(onRefused).not.toHaveBeenCalled();
    // A large file's refusal can follow onReady.
    state.failure = { reason: "too-large" };
    rerender(<DocxRenderer {...props} />);
    expect(onRefused).toHaveBeenCalledTimes(1);
    state.failure = null;
});

it("finds an added paragraph by the id of its mark alone: the editor lists the mark and its words as ONE change", () => {
    const onReady = vi.fn();
    render(<DocxRenderer bytes={new ArrayBuffer(1)} mode="edit" onReady={onReady} onError={vi.fn()} onRefused={vi.fn()} />);
    const paragraph = { kind: "revision", key: "paragraph", isActive: false, item: { revisionKind: "insert", addresses: [{ id: "1002" }, { id: "1001" }], ranges: [{ partName: "/word/document.xml", start: { paragraphId: "p" } }] } };
    const editor = {
        snapshot: () => ({ reviewPaneOpen: false }),
        on: vi.fn().mockReturnValue(vi.fn()),
        getReviewItems: () => [paragraph],
        setActiveReviewItem: vi.fn().mockReturnValue({ ok: true }),
        clearHighlights: vi.fn(),
        exec: vi.fn(),
        query: vi.fn(),
    };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const surface = onReady.mock.calls[0][0];
    // Only the mark's id, as a card that does not know the words' id has it (and the words' id alone, too).
    expect(surface.activateRevision({ ins: "1002" })).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith("paragraph", { reveal: "center" });
    expect(surface.activateRevision({ ins: "1001" })).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenLastCalledWith("paragraph", { reveal: "center" });
    // Or by every id the card carries.
    expect(surface.activateRevision({ all: ["1002", "1001"] })).toBe(true);
    expect(editor.setActiveReviewItem).toHaveBeenCalledTimes(3);
    // No text selection was made to stand in for the bubble.
    expect(editor.exec).not.toHaveBeenCalled();
});

it("lifts the read-only lock only for a person who may edit, and only while a decision runs", async () => {
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused: vi.fn() };
    const { rerender } = render(<DocxRenderer {...props} toolbarVisible={false} />);
    const editor = { snapshot: () => ({ reviewPaneOpen: false, editingMode: state.props.mode === "view" ? "viewing" : "editing" }), on: vi.fn().mockReturnValue(vi.fn()) };
    act(() => (state.props.onReady as (editor: unknown) => void)(editor));
    const unlock = state.panel.unlock as (<T>(action: () => T) => Promise<T | null>) | undefined;
    expect(unlock).toBeTypeOf("function");
    expect(state.props.mode).toBe("view");
    let seen: unknown = null;
    let result: unknown;
    let running: Promise<unknown> = Promise.resolve();
    act(() => { running = unlock!(() => { seen = state.props.mode; return "decided"; }); });
    await act(async () => { result = await running; });
    expect(result).toBe("decided");
    expect(seen).toBe("edit");
    expect(state.props.mode).toBe("view");
    // A person who may not edit gets no way to lift it: nothing new for them.
    rerender(<DocxRenderer {...props} toolbarVisible={false} readOnly />);
    expect(state.panel.unlock).toBeUndefined();
    // Nor does a viewer the caller opened as a plain reader.
    rerender(<DocxRenderer {...props} mode="view" toolbarVisible={false} />);
    expect(state.panel.unlock).toBeUndefined();
});


// ── M1: the editor speaks the app's language ─────────────────────────────────
it("hands the editor its full Spanish dictionary, and LiTT's own words over it, in es-MX", () => {
    render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <DocxRenderer bytes={new ArrayBuffer(1)} mode="edit" onReady={vi.fn()} onError={vi.fn()} onRefused={vi.fn()} />
        </IntlClientProvider>,
    );
    const strings = state.props.i18n as Record<string, Record<string, string>>;
    expect(strings.editingMode.editing).toBe("Edición");
    expect(strings.editor.documentContent).toBe("Contenido del documento");
    expect(strings.formattingBar.bold).toBe("Negrita");
    expect(strings.formattingBar.commentsAndChanges).toBe("Comentarios");
    expect(strings.contextMenu.copyFormattingShortcut).toBe("Ctrl+Alt+C");
    expect(strings.disabledReason.viewing).toBe("Este documento está abierto en modo de lectura");
});

// ── B4: no keyboard trap, and walking through the document never edits it ───
describe("keyboard in the document (WCAG 2.1.2)", () => {
    const props = { bytes: new ArrayBuffer(1), mode: "edit" as const, onReady: vi.fn(), onError: vi.fn(), onRefused: vi.fn() };
    const tab = (target: Element) => fireEvent.keyDown(target, { key: "Tab" });
    const withAfter = (element: React.ReactNode) => (<>{element}<button type="button">after</button></>);
    const host = () => document.querySelector<HTMLElement>("[data-docx-renderer]")!;
    const content = () => screen.getByTestId("docx-content");
    beforeEach(() => state.editorKeyDown.mockClear());

    it("never lets Tab reach the editor while the document is only being read", () => {
        render(<DocxRenderer {...props} toolbarVisible={false} />);
        content().focus();
        tab(content());
        expect(state.editorKeyDown).not.toHaveBeenCalled();
    });

    it("never lets Tab reach the editor when focus ARRIVED by keyboard: walking through is not typing", () => {
        render(<DocxRenderer {...props} toolbarVisible />);
        content().focus();
        tab(content());
        tab(content());
        expect(state.editorKeyDown).not.toHaveBeenCalled();
    });

    it("lets Tab indent, as in Word, once the person has typed in the document", () => {
        render(<DocxRenderer {...props} toolbarVisible />);
        content().focus();
        fireEvent.keyDown(content(), { key: "a" });
        state.editorKeyDown.mockClear();
        tab(content());
        expect(state.editorKeyDown).toHaveBeenCalledTimes(1);
    });

    it("lets Tab indent once the person has clicked into the text, and not after they came back by keyboard", async () => {
        const user = userEvent.setup();
        render(<DocxRenderer {...props} toolbarVisible />);
        await user.click(content());
        state.editorKeyDown.mockClear();
        tab(content());
        expect(state.editorKeyDown).toHaveBeenCalledTimes(1);
        // Out and back in by keyboard: engaged no more.
        (document.activeElement as HTMLElement).blur();
        content().focus();
        state.editorKeyDown.mockClear();
        tab(content());
        expect(state.editorKeyDown).not.toHaveBeenCalled();
    });

    it("returns focus to the viewer's container on Esc, and the next Tab leaves the document", async () => {
        const user = userEvent.setup();
        render(withAfter(<DocxRenderer {...props} toolbarVisible />));
        await user.click(content());
        state.editorKeyDown.mockClear();
        fireEvent.keyDown(content(), { key: "Escape" });
        expect(host()).toHaveFocus();
        await user.tab();
        expect(screen.getByRole("button", { name: "after" })).toHaveFocus();
        expect(state.editorKeyDown).not.toHaveBeenCalled();
    });

    it("closes an open editor popup with the first Esc and leaves the document with the next", async () => {
        render(withAfter(<DocxRenderer {...props} toolbarVisible />));
        content().focus();
        const popup = document.createElement("div");
        popup.className = "docx-hyperlink-popup";
        document.body.appendChild(popup);
        // The editor's popup is open: Esc is not the exit.
        fireEvent.keyDown(content(), { key: "Escape" });
        expect(host()).not.toHaveFocus();
        popup.remove();
        // Closed: the next Esc leaves, as before.
        fireEvent.keyDown(content(), { key: "Escape" });
        expect(host()).toHaveFocus();
    });

    it("lets Shift+Tab from the container go back out the other way", async () => {
        const user = userEvent.setup();
        render(<><button type="button">before</button><DocxRenderer {...props} toolbarVisible /></>);
        content().focus();
        fireEvent.keyDown(content(), { key: "Escape" });
        await user.tab({ shift: true });
        expect(screen.getByRole("button", { name: "before" })).toHaveFocus();
    });

    it("tells where Esc leads, in the content's description, only while it can be edited", () => {
        const { rerender } = render(<DocxRenderer {...props} toolbarVisible />);
        content().focus();
        const hint = document.getElementById(content().getAttribute("aria-describedby") ?? "none");
        expect(hint).toHaveTextContent("Press Esc to leave the document");
        content().blur();
        rerender(<DocxRenderer {...props} toolbarVisible={false} />);
        content().focus();
        expect(content()).not.toHaveAttribute("aria-describedby");
    });

    it("says it in Spanish in es-MX", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <DocxRenderer {...props} toolbarVisible />
            </IntlClientProvider>,
        );
        content().focus();
        expect(document.getElementById(content().getAttribute("aria-describedby")!)).toHaveTextContent(
            "Esc para salir del documento",
        );
    });

    it("keeps the container reachable for the keyboard only by script (tabIndex -1), with a visible ring", () => {
        render(<DocxRenderer {...props} toolbarVisible />);
        expect(host()).toHaveAttribute("tabindex", "-1");
        expect(host().className).toMatch(/focus-visible:outline/);
    });
});
