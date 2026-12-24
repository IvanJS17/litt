"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { TextButtonUI } from "@mike/ui";
import { DocxEditor, useOpenFailure } from "@docx-editor.dev/react";
import type { Editor, ReviewPosition, ReviewRevisionPlacement } from "@docx-editor.dev/core/contracts/editor";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { useOptionalAuth } from "@/app/contexts/AuthContext";
import { useOptionalUserProfile } from "@/app/contexts/UserProfileContext";
import { docxModules } from "@/app/lib/docxReviewModule";
import { DocxReviewPanel } from "./DocxReviewPanel";
import { DocxNavigationMenu } from "./DocxNavigationMenu";
import { findDocxQuote, findDocxQuoteComment, isDocxCommentQuote } from "./docxQuoteSelection";
import { expandRevisionIds } from "./docxRevisionIds";
import { openReviewPane } from "./docxReviewPane";
import { useInertVectorImages } from "./useInertVectorImages";
import "@docx-editor.dev/core/styles/editor.css";
import styles from "./EigenpalDocxRenderer.module.css";
import type { DocxRendererProps } from "./DocxRenderer.types";
import { useLocale, useTranslations } from "next-intl";
import { docxEditorStrings } from "@/app/lib/docxEditorLocale";

// Use packaged, metric-compatible fonts; document text never goes to a conversion service.
const fonts = packagedFonts();
const BODY_PART = "/word/document.xml";
const CITATION_HIGHLIGHT = "citation";
// The PDF viewer's citation fill, so a quote looks the same in either format.
const CITATION_HIGHLIGHT_COLOR = "var(--pdf-highlight-background)";

/**
 * The ranges of a native review item that belong to one Mike edit. A native
 * replacement can pair this edit with a neighbouring revision; its leading
 * `replacedRangeCount` ranges are the deletion and the rest the insertion.
 */
function editRanges(revision: ReviewRevisionPlacement, ins?: string | null, del?: string | null) {
    const { item } = revision;
    const split = item.replacedRangeCount;
    const owns = (id?: string | null) => id != null && item.addresses.some((address) => address.id === id);
    if (item.revisionKind !== "replace" || split == null || (owns(ins) && owns(del))) return item.ranges;
    return owns(del) ? item.ranges.slice(0, split) : item.ranges.slice(split);
}

/**
 * Reports a file the editor refused to open, whenever it decides: the refusal
 * of a large file can come after `onReady`.
 */
/**
 * Whether the editor has a menu or popup open. They are the editor's own
 * (classes `docx-*`, drawn in a portal outside the host), and each one closes
 * itself on Esc; the exit from the document must not take that Esc.
 */
const EDITOR_POPUP =
    '.docx-contextmenu, .docx-hyperlink-popup, .docx-equation-popup, .docx-color-picker-dropdown, .docx-content-control-menu-list, .docx-menubar__trigger[aria-expanded="true"], [class*="docx-"][role="menu"], [class*="docx-"][role="listbox"], [class*="docx-"][role="dialog"]';
const editorPopupOpen = () => document.querySelector(EDITOR_POPUP) !== null;

function OpenFailureReporter({ onRefused }: { onRefused: () => void }) {
    const { failure } = useOpenFailure();
    useEffect(() => { if (failure) onRefused(); }, [failure, onRefused]);
    return null;
}

export default function DocxRenderer({ bytes, mode, toolbarVisible = true, readOnly = false, filename, author, onChange, onRevisionsResolved, onSave, onReady, onError, onRefused }: DocxRendererProps) {
    const t = useTranslations();
    const locale = useLocale();
    const auth = useOptionalAuth();
    const profile = useOptionalUserProfile();
    const reviewAuthor = author?.trim() || profile?.profile?.displayName?.trim()
        || auth?.user?.email || auth?.user?.id;
    const host = useRef<HTMLDivElement>(null);
    useInertVectorImages(host);
    const [reviewEditor, setReviewEditor] = useState<Editor | null>(null);
    const [reviewSurface, setReviewSurface] = useState<HTMLElement | null>(null);
    const [reviewRail, setReviewRail] = useState<HTMLElement | null>(null);
    const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
    const [navigationOpen, setNavigationOpen] = useState(false);
    const [fontWarning, setFontWarning] = useState(false);
    const activeRevision = useRef<string | null>(null);
    const revisionSelection = useRef<{ anchor: ReviewPosition; text: string } | null>(null);
    const unsubscribe = useRef<(() => void) | undefined>(undefined);
    const document = useMemo(() => new Uint8Array(bytes), [bytes]);
    useEffect(() => () => unsubscribe.current?.(), []);
    // A viewer with its toolbar hidden is locked against the reader typing by
    // accident. It still takes what they do on purpose (deciding a tracked
    // change from the right-click menu): the lock is lifted for that long only.
    // Someone who may not edit at all, or a viewer opened as a plain reader,
    // has no way to lift it.
    const liftable = !readOnly && mode !== "view";
    const [lifts, setLifts] = useState(0);
    // What the editor is actually doing: editable only when the person asked
    // for it («Editar») or while a decision lifts the lock.
    const effectiveMode = toolbarVisible ? mode : lifts > 0 && liftable ? mode : "view";
    // The keyboard (B4). Walking through the document by keyboard must never
    // edit it: a Tab that arrives in the text is navigation, so it moves on.
    // Tab only indents, as in Word, after the person has deliberately worked
    // in the text (clicked into it, or typed) and until they leave it. Esc is
    // the way out of an editor (WCAG 2.1.2): focus goes to the viewer's own
    // container and the next Tab leaves the document.
    const hintId = useId();
    const exitStop = useRef<HTMLSpanElement>(null);
    const engaged = useRef(false);
    const pointerFocus = useRef(false);
    const textOf = (target: EventTarget | null) =>
        target instanceof HTMLElement ? target.closest<HTMLElement>("[contenteditable]") : null;
    const lock = useRef({ locked: false, liftable });
    useEffect(() => { lock.current = { locked: !toolbarVisible || mode === "view", liftable }; });
    /** Runs `action` with the document editable. Null, and nothing run, when it may not be changed. */
    const unlock = useCallback(async <T,>(action: () => T): Promise<T | null> => {
        const editor = reviewEditor;
        const { locked, liftable: allowed } = lock.current;
        if (!editor || !allowed) return null;
        if (locked) {
            setLifts((count) => count + 1);
            // The mode prop reaches the editor on the next commit.
            for (let frame = 0; frame < 30 && editor.snapshot().editingMode === "viewing"; frame++) {
                await new Promise((resolve) => setTimeout(resolve, 16));
            }
        }
        try {
            if (editor.snapshot().editingMode === "viewing") return null;
            return action();
        } finally {
            if (locked) setLifts((count) => count - 1);
        }
    }, [reviewEditor]);
    return (
        <div ref={host} className={`${styles.host} relative flex h-full min-h-0 flex-col outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus`} data-docx-renderer="eigenpal"
            data-toolbar-visible={toolbarVisible}
            tabIndex={-1}
            onPointerDownCapture={(event) => {
                if (!textOf(event.target)) return;
                engaged.current = true;
                pointerFocus.current = true;
            }}
            onFocusCapture={(event) => {
                const text = textOf(event.target);
                if (!text) return;
                // Focus that came with a click keeps what the click said.
                if (!pointerFocus.current) engaged.current = false;
                pointerFocus.current = false;
                if (effectiveMode === "view") text.removeAttribute("aria-describedby");
                else text.setAttribute("aria-describedby", hintId);
            }}
            onKeyDownCapture={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                    event.preventDefault();
                    event.stopPropagation();
                    void onSave?.();
                    return;
                }
                const inText = !!textOf(event.target);
                // An open menu or popup of the editor (context menu, link or
                // equation popup, a picker) closes with the first Esc, which
                // the editor handles; only the next one leaves the document.
                if (event.key === "Escape" && inText && effectiveMode !== "view" && !editorPopupOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    engaged.current = false;
                    host.current?.focus();
                    return;
                }
                if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
                    // From the container (after Esc) the next Tab leaves: focus
                    // goes to the stop at the end of this viewer, so the browser's
                    // own move lands past the document and not back inside it.
                    if (event.target === host.current && !event.shiftKey) exitStop.current?.focus();
                    // Navigation, not typing: the editor never sees this Tab.
                    else if (inText && (effectiveMode === "view" || !engaged.current)) event.stopPropagation();
                    return;
                }
                const typing = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
                if (inText && effectiveMode !== "view" && (typing || ["Enter", "Backspace", "Delete"].includes(event.key))) engaged.current = true;
            }}>
            {fontWarning && (
                <div role="status" className="flex shrink-0 items-start gap-2 px-3 py-2 text-xs text-muted-foreground">
                    <span className="min-w-0 flex-1">{t("shared.eigenpalDocxRenderer.someDocumentFontsCouldNotBe")}</span>
                    <TextButtonUI onClick={() => setFontWarning(false)}>{t("shared.eigenpalDocxRenderer.dismiss")}</TextButtonUI>
                </div>
            )}
            <DocxEditor
                document={document}
                i18n={docxEditorStrings(locale, {
                    comments: t("shared.eigenpalDocxRenderer.comments"),
                    copyFormattingShortcut: t("shared.eigenpalDocxRenderer.copyFormattingShortcut"),
                })}
                fonts={fonts}
                mode={effectiveMode}
                modules={docxModules}
                author={reviewAuthor}
                chrome
                title={filename}
                onChange={onChange}
                onSave={onSave}
                menu={false}
                navigation={{ toggle: false, open: navigationOpen, onOpenChange: setNavigationOpen }}
                rulers={false}
                // LiTT shows its own warning (see DocxView), not the packaged dialog.
                openFailure={false}
                contextMenu
                className="min-h-0 flex-1 overflow-auto"
                zoomMode={{ type: "fit", fit: "pageWidth", minZoom: 0.1, maxZoom: 1 }}
                onFontError={() => setFontWarning(true)}
                onReady={(editor) => {
                    // Preserve the unobstructed document view on open; the native
                    // Comments button controls Mike's comment panel.
                    if (editor.snapshot().reviewPaneOpen) editor.exec({ type: "toggleReviewPane" });
                    setReviewEditor(editor);
                    setToolbar(host.current?.querySelector<HTMLElement>(".docx-toolbar") ?? null);
                    unsubscribe.current?.();
                    unsubscribe.current = editor.on("error", onError);
                    if (editor.snapshot().parseError) {
                        onError();
                        return;
                    }
                    const content = host.current?.querySelector<HTMLElement>(".docx-paginated-surface");
                    setReviewSurface(content ?? null);
                    // The navigation pane and viewport share this flex row; the
                    // comment column docks at its end, mirroring the pane.
                    setReviewRail(host.current?.querySelector<HTMLElement>(".docx-nav")?.parentElement ?? null);
                    const scroll = host.current?.querySelector<HTMLElement>(".docx-editor__scroll-container");
                    if (content && scroll) onReady({
                        content, scroll, exportDocx: () => editor.save(),
                        activateRevision: ({ ins, del, all }) => {
                            // Every id the change carries: the editor lists an added
                            // paragraph's mark and its words as ONE change, and a card
                            // may know only one of them.
                            const given = [...new Set([ins, del, ...(all ?? [])])].filter((id): id is string => id != null);
                            const ids = expandRevisionIds(editor.getReviewItems({ placement: false }), given);
                            // The review model includes unpainted pages. Text search
                            // can land on identical wording earlier in the document.
                            const revisions = editor.getReviewItems({ placement: false }).filter((item): item is ReviewRevisionPlacement =>
                                item.kind === "revision"
                                && item.item.ranges.some((range) => range.partName === BODY_PART)
                                && item.item.addresses.some((address) => ids.includes(address.id)),
                            );
                            if (!revisions.length) return false;
                            const owned = (revision: ReviewRevisionPlacement) =>
                                revision.item.addresses.every((address) => ids.includes(address.id));
                            if (revisions.length === 1 && owned(revisions[0])) {
                                const revision = revisions[0];
                                const result = editor.setActiveReviewItem(revision.key, { reveal: "center" });
                                if (!result.ok) return false;
                                activeRevision.current = revision.key;
                                revisionSelection.current = null;
                                editor.clearHighlights(CITATION_HIGHLIGHT);
                                return true;
                            }
                            // Only one review item can be active. A gap can split the edit
                            // into separate native items, and EigenPal pairs a deletion
                            // with an adjacent insertion even when they are different
                            // edits, so select just this edit's ranges in document order.
                            const ranges = revisions.flatMap((revision) => editRanges(revision, ins, del))
                                .filter((range) => range.partName === BODY_PART);
                            if (!ranges.length) return false;
                            const first = ranges[0].start;
                            const last = ranges[ranges.length - 1].end;
                            const anchor = { ...first, offset: Math.min(...ranges
                                .filter((range) => range.start.paragraphId === first.paragraphId)
                                .map((range) => range.start.offset)) };
                            const head = { ...last, offset: Math.max(...ranges
                                .filter((range) => range.end.paragraphId === last.paragraphId)
                                .map((range) => range.end.offset)) };
                            // Enter the body story and reveal the edit before selecting.
                            if (!editor.setActiveReviewItem(revisions[0].key, { reveal: "center" }).ok) return false;
                            editor.setActiveReviewItem(null);
                            activeRevision.current = null;
                            if (!editor.exec({ type: "setSelection", range: { anchor, head } }).ok) return false;
                            revisionSelection.current = { anchor, text: editor.query({ type: "selectedText" }) };
                            editor.clearHighlights(CITATION_HIGHLIGHT);
                            return true;
                        },
                        clearRevisionHighlight: () => {
                            const selection = revisionSelection.current;
                            revisionSelection.current = null;
                            if (selection && editor.query({ type: "selectedText" }) === selection.text) {
                                editor.exec({ type: "setSelection", range: { anchor: selection.anchor, head: selection.anchor } });
                            }
                            const key = activeRevision.current;
                            activeRevision.current = null;
                            // Do not dismiss a different review item the user opened.
                            if (key && editor.getReviewItems().some((item) => item.key === key && item.isActive)) {
                                editor.setActiveReviewItem(null);
                            }
                        },
                        // Citations are painted, not selected. A native selection only
                        // shows while the browser paints it for the focused element, so
                        // a citation opened from the chat could arrive selected but
                        // invisible, and selecting it also moved the reader's caret.
                        selectText: (text) => {
                            const quoted = isDocxCommentQuote(text) ? findDocxQuoteComment(editor, text) : null;
                            const ranges = quoted ? null : findDocxQuote(editor, text);
                            if (ranges && editor.setHighlights(CITATION_HIGHLIGHT, ranges, { color: CITATION_HIGHLIGHT_COLOR }).applied > 0) {
                                editor.scrollToBlock(ranges[0].blockId, { block: "center" });
                                return true;
                            }
                            editor.clearHighlights(CITATION_HIGHLIGHT);
                            // The assistant also reads the margin comments: a quote of one opens its thread.
                            const comment = quoted ?? findDocxQuoteComment(editor, text);
                            if (!comment) return false;
                            // First the column, which narrows the page: the passage is centred on what is left.
                            openReviewPane(editor);
                            if (!editor.setActiveReviewItem(comment, { reveal: "center" }).ok) return false;
                            activeRevision.current = comment;
                            return true;
                        },
                        clearTextSelection: () => editor.clearHighlights(CITATION_HIGHLIGHT),
                    });
                    else onError();
                }}
            >
                <OpenFailureReporter onRefused={onRefused} />
                <DocxReviewPanel editor={reviewEditor} author={reviewAuthor} toolbar={toolbar} surface={reviewSurface} rail={reviewRail}
                    unlock={liftable ? unlock : undefined} onRevisionsResolved={onRevisionsResolved} />
            </DocxEditor>
            {toolbar && <DocxNavigationMenu toolbar={toolbar} open={navigationOpen}
                onToggle={() => setNavigationOpen((open) => !open)} />}
            {effectiveMode !== "view" && <span id={hintId} className="sr-only">{t("shared.eigenpalDocxRenderer.escToLeave")}</span>}
            <span ref={exitStop} tabIndex={-1} data-docx-exit-stop />
        </div>
    );
}
