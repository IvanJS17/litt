"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useTranslations } from "next-intl";
import {
    PptxEditor,
    useDocumentSearch,
    useEditorState,
    useOpenFailure,
    usePptxEditor,
} from "@pptx-editor.dev/react";
import "@pptx-editor.dev/core/styles/editor.css";
import { quoteSearchTexts } from "./pptxQuoteSearch";
import styles from "./EigenpalPptxRenderer.module.css";

// Adapted from open-legal-products/mike 44068a52c (AGPL-3.0): LiTT words for the
// editor, and no status or error text that is not in the catalog.

export interface PptxRendererProps {
    bytes: ArrayBuffer;
    /** Cited passages; the first one found is selected and its slide shown. */
    quotes?: readonly string[];
    /** A new value shows the cited passage again. */
    quoteFocusKey?: string | number;
    onReady: () => void;
    onRefused: () => void;
}

/** Whether the deck itself has loaded, not merely the editor around it. */
function useDeckLoaded(): boolean {
    return useEditorState((snapshot) => snapshot.status === "ready");
}

/**
 * Reports the deck once it has loaded, and a deck the editor refused to open
 * whenever it decides: the refusal of a large file can come after the deck
 * reported ready. `PptxEditor`'s own `onReady` fires when the editor instance
 * exists, before the file has opened.
 */
function DeckStatusReporter({ onReady, onRefused }: {
    onReady: () => void;
    onRefused: () => void;
}) {
    const loaded = useDeckLoaded();
    const failed = useEditorState((snapshot) => snapshot.status === "error");
    const { failure } = useOpenFailure();
    useEffect(() => { if (loaded) onReady(); }, [loaded, onReady]);
    useEffect(() => { if (failure || failed) onRefused(); }, [failure, failed, onRefused]);
    return null;
}

/**
 * Shows a cited passage with the editor's own find, once the deck has
 * loaded: the first match is selected and its slide shown. A quote the deck
 * does not hold (or no quote) leaves the reader on their slide with nothing
 * selected, so an earlier citation's passage does not stay marked.
 */
function QuoteFinder({ quotes, quoteFocusKey }: {
    quotes?: readonly string[];
    quoteFocusKey?: string | number;
}) {
    const loaded = useDeckLoaded();
    const editor = usePptxEditor();
    const { find, clear } = useDocumentSearch();
    const quoteKey = JSON.stringify(quotes ?? []);
    useEffect(() => {
        if (!loaded) return;
        const texts = quoteSearchTexts(JSON.parse(quoteKey) as string[]);
        for (const text of texts) {
            if (find(text, { selectFirst: true }).length) return;
        }
        // The search's clear() resets its query, not the editor's selection.
        clear();
        editor?.setSelection({ kind: "none" });
    }, [loaded, quoteKey, quoteFocusKey, find, clear, editor]);
    return null;
}

/**
 * Below this width the thumbnail rail starts folded to a strip, so a narrow
 * side panel keeps its width for the slide. The reader can still open it.
 */
const FOLD_RAIL_BELOW_PX = 640;

/**
 * The rail keeps only Hide and Show thumbnails: its add, layout, duplicate,
 * move and delete buttons edit the deck, which a viewer never does.
 */
const VIEW_RAIL_ACTIONS = (
    <>
        <PptxEditor.SlideRail.Collapse />
        <PptxEditor.SlideRail.Expand />
    </>
);

function useIsNarrow(ref: RefObject<HTMLElement | null>): boolean {
    const [narrow, setNarrow] = useState(false);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const measure = () => setNarrow(el.clientWidth > 0 && el.clientWidth < FOLD_RAIL_BELOW_PX);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref]);
    return narrow;
}

/**
 * EigenPal's PPTX editor in viewing mode, with no formatting toolbar, canvas
 * menu or slide actions. The slide rail and speaker notes stay: they are how
 * a reader moves through a deck and reads what the presenter would say, and
 * in viewing mode the notes cannot be typed into. Without host fonts the
 * editor uses the deck's embedded fonts and its packaged, metric-compatible
 * substitutes, and makes no network request.
 */
export default function PptxRenderer({ bytes, quotes, quoteFocusKey, onReady, onRefused }: PptxRendererProps) {
    const t = useTranslations();
    const document = useMemo(() => new Uint8Array(bytes), [bytes]);
    const containerRef = useRef<HTMLDivElement>(null);
    const narrow = useIsNarrow(containerRef);
    // Until the reader opens or folds the rail, the panel's width decides.
    const [railChoice, setRailChoice] = useState<boolean | null>(null);
    // The editor fills `{index}`-style holes itself: the words reach it with the holes intact.
    const locale = useMemo<ComponentProps<typeof PptxEditor>["locale"]>(() => ({
        app: {
            loading: t("documents.viewers.pptx.loading"),
            slidesToggle: t("documents.viewers.pptx.toggleThumbnails"),
        },
        rail: {
            ariaLabel: t("documents.viewers.pptx.slides"),
            slideLabel: t("documents.viewers.pptx.slideN", { index: "{index}" }),
            hiddenSlide: t("documents.viewers.pptx.slideHidden"),
            hiddenSlideLabel: t("documents.viewers.pptx.slideNHidden", { index: "{index}" }),
            collapse: t("documents.viewers.pptx.hideThumbnails"),
            expand: t("documents.viewers.pptx.showThumbnails"),
        },
        notes: {
            title: t("documents.viewers.pptx.notesTitle"),
            placeholder: t("documents.viewers.pptx.noNotes"),
            collapse: t("documents.viewers.pptx.hideNotes"),
            expand: t("documents.viewers.pptx.showNotes"),
        },
        viewport: { ariaLabel: t("documents.viewers.pptx.viewer") },
        canvas: {
            ariaLabel: t("documents.viewers.pptx.canvasLabel", { index: "{index}", total: "{total}" }),
            inputAriaLabel: t("documents.viewers.pptx.canvasInput"),
            shapeSelected: t("documents.viewers.pptx.shapeSelected", { kind: "{kind}", name: "{name}" }),
            shapeSelectedWithAltText: t("documents.viewers.pptx.shapeSelectedWithAltText", { kind: "{kind}", name: "{name}", description: "{description}" }),
            tableCell: t("documents.viewers.pptx.tableCell", { row: "{row}", column: "{column}" }),
            placeholderObject: t("documents.viewers.pptx.placeholderObject", { kind: "{kind}" }),
            kinds: {
                chart: t("documents.viewers.pptx.kindChart"),
                diagram: t("documents.viewers.pptx.kindDiagram"),
                table: t("documents.viewers.pptx.kindTable"),
                media: t("documents.viewers.pptx.kindMedia"),
                ole: t("documents.viewers.pptx.kindOle"),
                unknown: t("documents.viewers.pptx.kindUnknown"),
            },
        },
        find: { label: t("documents.viewers.pptx.find") },
        toolbar: {
            presentationView: t("documents.viewers.pptx.viewLabel"),
            views: {
                normal: t("documents.viewers.pptx.viewNormal"),
                slideSorter: t("documents.viewers.pptx.viewSorter"),
            },
        },
        sorter: { ariaLabel: t("documents.viewers.pptx.viewSorter") },
        zoom: {
            ariaLabel: t("documents.viewers.pptx.zoom"),
            zoomIn: t("documents.viewers.pptx.zoomIn"),
            zoomOut: t("documents.viewers.pptx.zoomOut"),
            levelAriaLabel: t("documents.viewers.pptx.zoomLevel", { percent: "{percent}" }),
            fit: t("documents.viewers.pptx.zoomFit"),
        },
        // Words of the read-only link panel, and of the notice a key press in viewing mode shows.
        link: {
            label: t("documents.viewers.pptx.linkLabel"),
            open: t("documents.viewers.pptx.linkOpen"),
            copy: t("documents.viewers.pptx.linkCopy"),
            copied: t("documents.viewers.pptx.linkCopied"),
            unsafe: t("documents.viewers.pptx.linkUnsafe"),
            announce: t("documents.viewers.pptx.linkAnnounce", { url: "{url}" }),
            goToTarget: t("documents.viewers.pptx.linkGoToTarget", { target: "{target}" }),
        },
        disabled: {
            viewing: t("documents.viewers.pptx.viewing"),
            zoomMin: t("documents.viewers.pptx.zoomMin"),
            zoomMax: t("documents.viewers.pptx.zoomMax"),
            sorterZoom: t("documents.viewers.pptx.sorterZoom"),
        },
        statusBar: {
            slide: t("documents.viewers.pptx.slideOf", { current: "{current}", total: "{total}" }),
            notes: t("documents.viewers.pptx.notesTitle"),
        },
    }), [t]);
    return (
        <div ref={containerRef} className={`${styles.host} flex h-full min-h-0 flex-col`} data-pptx-renderer="eigenpal">
            <PptxEditor
                document={document}
                mode="view"
                locale={locale}
                toolbar={false}
                contextMenu={false}
                openFailure={false}
                slideRail={{
                    open: railChoice ?? !narrow,
                    onOpenChange: setRailChoice,
                    preset: false,
                    children: VIEW_RAIL_ACTIONS,
                }}
                className="h-full min-h-0"
            >
                <DeckStatusReporter onReady={onReady} onRefused={onRefused} />
                <QuoteFinder quotes={quotes} quoteFocusKey={quoteFocusKey} />
            </PptxEditor>
        </div>
    );
}
