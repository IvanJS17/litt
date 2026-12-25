"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, ZoomIn, ZoomOut } from "lucide-react";
import {
    useFetchSingleDoc,
    type DocResult,
} from "@/app/hooks/useFetchSingleDoc";
import type { CitationQuote } from "../types";
import {
    clearHighlights,
    getPdfJs,
    highlightQuote,
    PDF_VIEWER_ASSET_URLS,
} from "./highlightQuote";
import { createPdfQuoteMatcher, normalizePdfQuoteText } from "./pdfQuoteSearch";
import { useScanWords } from "@/app/hooks/useScanWords";
import { orderTextItemLines, type TextItemGeometry } from "./pdfTextOrder";
import { appendScanTextLayer, ensureEndOfContent, scanLineTexts } from "./scanTextLayer";
import {
    clearSearchHighlights,
    foldSearchQuery,
    highlightRanges,
    pageTextIndex,
    paintSearchHighlights,
    searchDocument,
} from "./pdfSearch";
import { PdfSearchBar } from "./PdfSearchBar";
import { LIQUID_GLASS_TRANSLUCENT_CLASS } from "@mike/ui";
import { viewRoundingClass, type ViewRounding } from "./viewRounding";
import { useTranslations } from "next-intl";

interface Props {
    doc: { document_id: string; version_id?: string | null } | null;
    displayUrl?: string | null;
    refetchKey?: number | string;
    /** Preferred: one or more (page, quote) pairs to highlight. */
    quotes?: CitationQuote[];
    /** Changes when the parent wants the current quote re-focused. */
    quoteFocusKey?: string | number;
    /** Back-compat single-quote API. Ignored if `quotes` is provided. */
    quote?: string;
    fallbackPage?: number;
    rounded?: ViewRounding;
}

type QuoteEntry = { page?: number; quote: string };

type SearchResult = { key: string; matches: { page: number; index: number }[]; current: number };

/** The viewer the person last used (or the newest mounted): the one Ctrl/Cmd+F opens a search in when focus is not inside any. */
let activePdfViewer: HTMLElement | null = null;

/**
 * Whether a viewer can be seen and used right now. Not `checkVisibility()` alone: Chromium's answer ignores
 * `visibility: hidden`, which is how inactive tabs stay mounted (`invisible`), so the style is read as well,
 * and `aria-hidden` / `inert` ancestors and `display: none` anywhere up the tree count as hidden.
 */
function isViewerUsable(root: HTMLElement): boolean {
    if (!root.isConnected || root.closest('[aria-hidden="true"], [inert]')) return false;
    if (getComputedStyle(root).visibility !== "visible") return false;
    for (let el: HTMLElement | null = root; el; el = el.parentElement) {
        if (getComputedStyle(el).display === "none") return false;
    }
    return typeof root.checkVisibility !== "function" || root.checkVisibility();
}

const isEditableTarget = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

const SIDE_PADDING = 20;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3.0;
const ZOOM_STEP = 0.25;

type RenderedPage = {
    page: import("pdfjs-dist").PDFPageProxy;
    viewport: import("pdfjs-dist").PageViewport;
    wrapper: HTMLDivElement;
    canvas: HTMLCanvasElement;
    textDivs: HTMLElement[];
    /** The page's text layer once it is drawn; the scan words are added to it when the page has no text of its own. */
    layer?: HTMLElement;
    ocrApplied?: boolean;
    /** Indices into `textDivs` in reading order; undefined falls back to drawing order. */
    readingOrder: number[] | undefined;
    ensureRendered: () => Promise<void>;
    searchText: () => Promise<string>;
};

type PdfTextStreamItem = {
    str?: string;
    hasEOL?: boolean;
    transform?: number[];
    width?: number;
    height?: number;
};

type CollectedTextItem = { str: string; geometry: TextItemGeometry; /** The item ends its line (pdf.js puts a `<br>` after it). */ eol?: boolean };

/**
 * ResizeObserver's content box shrinks when an overflow scrollbar appears.
 * The border box does not, so it is the stable measurement for deciding when
 * the viewer's containing panel has actually been resized.
 */
export function getObservedPanelWidth(entry: ResizeObserverEntry): number {
    const borderBoxSize = entry.borderBoxSize as
        | readonly ResizeObserverSize[]
        | ResizeObserverSize
        | undefined;
    const borderBox = Array.isArray(borderBoxSize)
        ? borderBoxSize[0]
        : borderBoxSize;
    return Math.round(borderBox?.inlineSize ?? entry.contentRect.width);
}

/**
 * PDF.js 6 exposes text geometry through CSS custom properties instead of
 * writing font size and transforms directly onto each text span. Keep our
 * custom text layer aligned with that contract without importing the full
 * stock PDF viewer stylesheet.
 *
 * `--scale-round-*` matter as much as the scale factors. Constructing a
 * `TextLayer` overwrites the container's width and height with
 * `round(down, var(--total-scale-factor) * <page>px, var(--scale-round-x))`,
 * and PDF.js 6 writes that `var()` with no fallback. Leaving the property
 * undefined makes the declaration invalid at computed-value time, so the
 * container falls back to `width: auto` and — since every text span is
 * absolutely positioned — collapses to 0x0. Text spans are placed with
 * percentage offsets, so they would all pile up at the origin and get clipped
 * by the layer's `overflow: hidden`, hiding every citation highlight. The
 * stock viewer stylesheet declares these on `.page`; we declare them here.
 */
export function configurePdfTextLayer(
    container: HTMLElement,
    scale: number,
    textDivs: HTMLElement[] = [],
) {
    container.style.setProperty("--scale-factor", String(scale));
    container.style.setProperty("--total-scale-factor", String(scale));
    container.style.setProperty("--scale-round-x", "1px");
    container.style.setProperty("--scale-round-y", "1px");
    for (const textDiv of textDivs) {
        textDiv.classList.add("pdf-text-item");
    }
}

/**
 * Read a page's text-content stream for item geometry.
 *
 * `TextLayer` consumes the stream and exposes only DOM spans, which carry no
 * usable coordinates, so the caller tees the stream and passes the second
 * branch here. Reading the same stream guarantees the same item sequence,
 * which is what keeps the result index-aligned with `textLayer.textDivs`.
 *
 * The x/y/width/height derivation mirrors the extractor's in
 * `backend/src/lib/pdfText.ts`, so both sides cluster on identical numbers.
 * Width matters as much as the rest: column detection reads it to tell a
 * page gutter from the whitespace inside a table.
 */
async function collectTextItemGeometry(
    stream: ReadableStream<{ items: PdfTextStreamItem[] }>,
): Promise<CollectedTextItem[]> {
    const collected: CollectedTextItem[] = [];
    const reader = stream.getReader();
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const item of value?.items ?? []) {
                // TextLayer creates one span per item carrying a `str`, and
                // skips marked-content boundaries, which carry none.
                if (item.str === undefined) continue;
                const transform = Array.isArray(item.transform)
                    ? item.transform
                    : [];
                const scaleY =
                    typeof transform[3] === "number" ? transform[3] : 0;
                collected.push({
                    str: item.str,
                    eol: item.hasEOL === true,
                    geometry: {
                        x: typeof transform[4] === "number" ? transform[4] : 0,
                        y: typeof transform[5] === "number" ? transform[5] : 0,
                        w: typeof item.width === "number" ? item.width : 0,
                        h:
                            Math.abs(scaleY) ||
                            (typeof item.height === "number"
                                ? item.height
                                : 0) ||
                            10,
                    },
                });
            }
        }
    } catch (error) {
        // Zooming or navigating mid-render cancels the stream. Returning what
        // was collected lets computeReadingOrder see the length mismatch and
        // fall back to drawing order. Rejecting instead would surface as an
        // unhandled rejection, because a stale render returns before the
        // caller ever awaits this promise.
        console.warn("PDF text geometry read did not complete", error);
    } finally {
        reader.releaseLock();
    }
    return collected;
}

/**
 * Order `textDivs` the way the backend extractor orders the same items, so a
 * quote taken from the extracted text can be found in the rendered text layer.
 *
 * Returns undefined when the collected items are not index-aligned with
 * `textDivs`, which would make any ordering meaningless; callers then fall
 * back to drawing order, i.e. the behavior before reading order existed.
 */
export function computeReadingOrder(
    textDivs: HTMLElement[],
    collected: CollectedTextItem[],
): number[] | undefined {
    if (collected.length !== textDivs.length) {
        console.warn(
            `PDF text items (${collected.length}) are not aligned with text layer spans (${textDivs.length}); matching citations in drawing order.`,
        );
        return undefined;
    }

    // The extractor drops empty items before clustering, so they must not
    // influence line grouping here either. They hold no text to match anyway.
    const divIndices: number[] = [];
    const geometry: TextItemGeometry[] = [];
    for (let i = 0; i < collected.length; i++) {
        if (collected[i].str === "") continue;
        divIndices.push(i);
        geometry.push(collected[i].geometry);
    }

    return orderTextItemLines(geometry)
        .flat()
        .map((index) => divIndices[index]);
}

function normalizedPageText(items: CollectedTextItem[]) {
    const nonEmpty = items.filter(item => item.str !== "");
    return normalizePdfQuoteText(orderTextItemLines(nonEmpty.map(item => item.geometry))
        .flat().map(index => nonEmpty[index].str).join(""));
}

export function PdfView({
    doc,
    displayUrl,
    refetchKey,
    quotes,
    quoteFocusKey,
    quote,
    fallbackPage,
    rounded = true,
}: Props) {
    const t = useTranslations();
    const containerRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const pdfDocRef = useRef<import("pdfjs-dist").PDFDocumentProxy | null>(
        null,
    );
    const rootRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const renderedPagesRef = useRef<RenderedPage[]>([]);
    const pageItemsRef = useRef(new Map<number, Promise<CollectedTextItem[]>>());
    const pageObserverRef = useRef<IntersectionObserver | null>(null);
    const sourceTextRef = useRef(new Map<number, Promise<string>>());
    const { words: scanWords, reading: scanReading } = useScanWords(doc?.document_id ?? null, doc?.version_id ?? null);
    const scanWordsRef = useRef(scanWords);
    const renderGenerationRef = useRef(0);
    // Highlight requests are lazy (a cited page may first have to render), so
    // an older selection's request can finish after a newer one. Each request
    // takes a number; a request that is no longer the latest stops touching
    // highlights and scroll. Bumped by every selection change (including a
    // clear), every re-render (zoom, resize) and every document change.
    const highlightRequestRef = useRef(0);
    const quoteListRef = useRef<QuoteEntry[]>([]);
    /** Whether the last search for the citation found it. */
    const quoteMarkedRef = useRef(false);
    const zoomRef = useRef(1.0);
    const currentPageRef = useRef(1);
    // renderPDF wipes the container and rebuilds renderedPagesRef across many
    // awaits, and several call sites can fire it again mid-flight (rapid zoom
    // is the easy repro). Every run takes a generation number and bails at each
    // await once a newer run has started, so two passes can't interleave their
    // appends into the same container/ref.
    const renderTaskRef = useRef<import("pdfjs-dist").RenderTask | null>(null);

    const quoteList: QuoteEntry[] = useMemo(() => {
        if (quotes?.length)
            return quotes.map((q) => ({ page: q.page, quote: q.quote }));
        if (quote) return [{ page: fallbackPage, quote }];
        return [];
    }, [quotes, quote, fallbackPage]);

    // Stable string key so effects can depend on quote-list identity
    const quoteKey = quoteList
        .map((q) => `${q.page ?? ""}:${q.quote}`)
        .join("|");

    const [containerWidth, setContainerWidth] = useState(0);
    const [zoom, setZoom] = useState(1.0);
    const [currentPage, setCurrentPage] = useState(1);
    const [numPages, setNumPages] = useState(0);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchFocusTick, setSearchFocusTick] = useState(0);
    // The pages exist (true) or are being replaced (false: load, zoom, resize, another document), and how many times
    // they have been built: the search reads their text, so it waits for them and runs again when they change.
    const [pagesReady, setPagesReady] = useState(false);
    const [pagesEpoch, setPagesEpoch] = useState(0);
    // A match picked while the pages were being replaced (first draw, zoom, resize) is revealed when they are built.
    const searchRevealPendingRef = useRef(false);
    const revealSearchRef = useRef<() => void>(() => {});
    const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
    // What the painting reads: the query, the matches and which is current (null = no search is showing).
    const searchViewRef = useRef<{ query: string; result: SearchResult } | null>(null);
    const [pdfLoadError, setPdfLoadError] = useState<{
        result: DocResult;
        message: string;
    } | null>(null);

    const { result, loading, error } = useFetchSingleDoc(
        doc?.document_id ?? null,
        doc?.version_id ?? null,
        displayUrl,
        refetchKey,
    );
    const documentError =
        error ?? (pdfLoadError?.result === result ? pdfLoadError?.message : null);

    // Track container width via ResizeObserver so re-renders fire on resize
    useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        const ro = new ResizeObserver((entries) => {
            const entry = entries[0];
            const nextWidth = entry ? getObservedPanelWidth(entry) : 0;
            setContainerWidth((currentWidth) =>
                currentWidth === nextWidth ? currentWidth : nextWidth,
            );
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Track current page via scroll position
    useEffect(() => {
        const scrollEl = scrollContainerRef.current;
        if (!scrollEl) return;

        const handleScroll = () => {
            const pages = renderedPagesRef.current;
            if (!pages.length) return;
            const scrollCenter = scrollEl.scrollTop + scrollEl.clientHeight / 2;
            let closest = 0;
            let closestDist = Infinity;
            pages.forEach((p, i) => {
                const pageCenter =
                    p.wrapper.offsetTop + p.wrapper.clientHeight / 2;
                const dist = Math.abs(pageCenter - scrollCenter);
                if (dist < closestDist) {
                    closestDist = dist;
                    closest = i;
                }
            });
            for (const page of pages.slice(Math.max(0, closest - 1), closest + 2)) {
                void page.ensureRendered().catch(error => console.warn("PDF page render failed", error));
            }
            currentPageRef.current = closest + 1;
            setCurrentPage(closest + 1);
        };

        scrollEl.addEventListener("scroll", handleScroll, { passive: true });
        return () => scrollEl.removeEventListener("scroll", handleScroll);
    }, []);

    // Highlights all entries in `list` across the already-rendered pages.
    // Returns the 1-based page number of the first successfully highlighted
    // entry, or null. Stops (returning null) as soon as `isCurrent` turns
    // false, so the caller must check it again before acting on the result.
    const applyHighlights = useCallback(
        async (list: QuoteEntry[], isCurrent: () => boolean): Promise<number | null> => {
            // Clear any prior highlights across all pages
            for (const p of renderedPagesRef.current)
                clearHighlights(p.textDivs);

            const pages = renderedPagesRef.current;
            const hits = new Map<number, number>();
            const missing: {entry: QuoteEntry; index: number}[] = [];
            for (const [index, entry] of list.entries()) {
                const target = entry.page ? pages[entry.page - 1] : undefined;
                if (target) {
                    await target.ensureRendered();
                    if (pages !== renderedPagesRef.current || !isCurrent()) return null;
                    if (await highlightQuote(target.textDivs, entry.quote, target.readingOrder, { whole: true })) {
                        hits.set(index, entry.page!);
                        continue;
                    }
                }
                missing.push({entry, index});
            }
            if (missing.length) {
                const matcher = createPdfQuoteMatcher(missing.map(({entry}) => entry.quote));
                for (const [index, page] of pages.entries()) {
                    matcher.scan(await page.searchText(), index + 1);
                    if (pages !== renderedPagesRef.current || !isCurrent()) return null;
                    if (matcher.whole.size === missing.length) break;
                }
                for (const [position, { entry, index }] of missing.entries()) {
                    // The page that has it whole; else the cited page, then the first one with its start.
                    for (const pageNumber of new Set([matcher.whole.get(position), entry.page, matcher.partial.get(position)])) {
                        const page = pageNumber ? pages[pageNumber - 1] : undefined;
                        if (!page) continue;
                        await page.ensureRendered();
                        if (pages !== renderedPagesRef.current || !isCurrent()) return null;
                        // A quote cut by the end of a page is marked only when the next page goes on with it.
                        const next = (await pages[pageNumber!]?.searchText()) ?? "";
                        if (pages !== renderedPagesRef.current || !isCurrent()) return null;
                        if (!(await highlightQuote(page.textDivs, entry.quote, page.readingOrder, { next }))) continue;
                        hits.set(index, pageNumber!);
                        break;
                    }
                }
            }
            const firstHitPage = [...hits].sort(([a], [b]) => a - b)[0]?.[1] ?? null;
            quoteMarkedRef.current = firstHitPage !== null;
            return firstHitPage;
        },
        [],
    );

    // Scroll so the first highlight on `pageNum` lands at the vertical center
    // of the viewer. We compute the scroll position explicitly on the scroll
    // container — calling `scrollIntoView` on a child of the absolutely-
    // positioned text layer can scroll just the overlay while leaving the
    // canvas untouched, which is why we don't use it here.
    const scrollToHighlightOnPage = useCallback((pageNum: number) => {
        const pageEntry = renderedPagesRef.current[pageNum - 1];
        const scrollEl = scrollContainerRef.current;
        if (!pageEntry || !scrollEl) return;

        const highlightEl = pageEntry.wrapper.querySelector<HTMLElement>(
            ".pdf-text-highlight",
        );
        if (highlightEl) {
            const containerRect = scrollEl.getBoundingClientRect();
            const highlightRect = highlightEl.getBoundingClientRect();
            const offsetWithinContainer = highlightRect.top - containerRect.top;
            const targetTop =
                scrollEl.scrollTop +
                offsetWithinContainer -
                scrollEl.clientHeight / 2 +
                highlightRect.height / 2;
            scrollEl.scrollTo({
                top: Math.max(0, targetTop),
                behavior: "instant" as ScrollBehavior,
            });
        } else {
            const wrapperRect = pageEntry.wrapper.getBoundingClientRect();
            const containerRect = scrollEl.getBoundingClientRect();
            const targetTop =
                scrollEl.scrollTop + (wrapperRect.top - containerRect.top);
            scrollEl.scrollTo({
                top: Math.max(0, targetTop),
                behavior: "instant" as ScrollBehavior,
            });
        }
    }, []);

    // A page with no text of its own (a scan) gets the words of its reading as an invisible text layer.
    const applyScanWords = useCallback((entry: RenderedPage, pageNumber: number) => {
        const words = scanWordsRef.current?.get(pageNumber);
        if (!entry.layer || entry.ocrApplied || !words?.length || entry.textDivs.length > 0) return;
        entry.ocrApplied = true;
        const spans = appendScanTextLayer(entry.layer, words, entry.viewport);
        for (const span of spans) entry.textDivs.push(span);
        entry.readingOrder = undefined;
    }, []);

    // Paint the search matches on every drawn page and return the range of the current one. The ranges are
    // computed from the page's text layer each time, so a redraw (zoom) or a citation highlight cannot leave them stale.
    const paintSearch = useCallback((): Range | null => {
        const view = searchViewRef.current;
        if (!view || !view.result.matches.length) {
            clearSearchHighlights();
            return null;
        }
        const current = view.result.matches[view.result.current];
        const pagesWithMatches = new Set(view.result.matches.map((match) => match.page));
        const all: Range[] = [];
        let currentRange: Range | null = null;
        renderedPagesRef.current.forEach((entry, position) => {
            const page = position + 1;
            if (!entry.layer || !entry.textDivs.length || !pagesWithMatches.has(page)) return;
            highlightRanges(pageTextIndex(entry.textDivs, entry.readingOrder), view.query).forEach((range, index) => {
                if (!range) return;
                all.push(range);
                if (current && current.page === page && current.index === index) currentRange = range;
            });
        });
        paintSearchHighlights(all, currentRange);
        return currentRange;
    }, []);

    // The text of a page for the search, whether or not the page is drawn: its own text in reading order, or the words of its scan reading.
    const getSearchPageText = useCallback(async (pageNumber: number): Promise<string> => {
        const entry = renderedPagesRef.current[pageNumber - 1];
        if (!entry) return "";
        let items = pageItemsRef.current.get(pageNumber);
        if (!items) {
            items = collectTextItemGeometry(entry.page.streamTextContent());
            pageItemsRef.current.set(pageNumber, items);
        }
        const collected = (await items).filter((item) => item.str !== "");
        if (collected.some((item) => item.str.trim() !== "")) {
            return orderTextItemLines(collected.map((item) => item.geometry))
                .flat()
                .map((index) => collected[index].str + (collected[index].eol ? " " : ""))
                .join("");
        }
        const words = scanWordsRef.current?.get(pageNumber);
        return words ? scanLineTexts(words, entry.viewport).join(" ") : "";
    }, []);

    const renderPDF = useCallback(
        async (
            doc: import("pdfjs-dist").PDFDocumentProxy,
            list: QuoteEntry[],
            scrollToPage?: number,
        ) => {
            const container = containerRef.current;
            if (!container) return;
            const renderGeneration = ++renderGenerationRef.current;
            // The pages are about to be replaced: no older highlight request
            // may land on them.
            highlightRequestRef.current += 1;
            const isStale = () =>
                renderGenerationRef.current !== renderGeneration ||
                containerRef.current !== container;

            // Stop the in-flight page of any older run so it rejects with
            // RenderingCancelledException instead of racing us to the canvas.
            // The generation stamp alone only stops the loop between awaits;
            // a page already inside page.render() keeps painting.
            renderTaskRef.current?.cancel();
            renderTaskRef.current = null;
            pageObserverRef.current?.disconnect();
            container.innerHTML = "";
            renderedPagesRef.current = [];
            setPagesReady(false);
            const lib = await getPdfJs();
            if (isStale()) return;
            lib.TextLayer.cleanup();

            setNumPages(doc.numPages);
            setCurrentPage(1);
            currentPageRef.current = 1;

            const hasCitation = list.length > 0;
            if (hasCitation && scrollContainerRef.current) {
                scrollContainerRef.current.style.opacity = "0";
            }

            const reveal = () => {
                if (scrollContainerRef.current)
                    scrollContainerRef.current.style.opacity = "1";
                if (searchRevealPendingRef.current) revealSearchRef.current();
            };

            const panelW = container.clientWidth;
            const firstPage = await doc.getPage(1);
            if (isStale()) return;
            const naturalWidth = firstPage.getViewport({ scale: 1 }).width;
            const baseScale = Math.max(
                0.5,
                (panelW - SIDE_PADDING) / naturalWidth,
            );
            const scale = baseScale * zoomRef.current;

            let renderQueue = Promise.resolve();
            if (typeof IntersectionObserver !== "undefined") {
                pageObserverRef.current = new IntersectionObserver(entries => {
                    for (const observed of entries) if (observed.isIntersecting) {
                        const page = renderedPagesRef.current[Number((observed.target as HTMLElement).dataset.page) - 1];
                        if (page) void page.ensureRendered().catch(error => console.warn("PDF page render failed", error));
                    }
                }, {root: scrollContainerRef.current, rootMargin: "600px 0px"});
            }
            for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
                const page = pageNum === 1 ? firstPage : await doc.getPage(pageNum);
                if (isStale()) return;
                const viewport = page.getViewport({ scale });
                const wrapper = document.createElement("div");
                wrapper.style.position = "relative";
                wrapper.style.margin = "0 auto 8px";
                wrapper.style.width = `${viewport.width}px`;
                wrapper.style.height = `${viewport.height}px`;
                wrapper.dataset.page = String(pageNum);
                // A page of the user's document: the one place the pure white is used.
                wrapper.className = "pdf-page-wrapper bg-surface-document shadow-elev-document";
                const canvas = document.createElement("canvas");
                canvas.width = 0;
                canvas.height = 0;
                canvas.style.display = "block";
                wrapper.appendChild(canvas);
                container.appendChild(wrapper);
                let pending: Promise<void> | undefined;
                const entry: RenderedPage = {
                    page, viewport, wrapper, canvas, textDivs: [], readingOrder: undefined,
                    searchText: async () => {
                        let cached = sourceTextRef.current.get(pageNum);
                        if (!cached) {
                            cached = collectTextItemGeometry(page.streamTextContent()).then(normalizedPageText);
                            sourceTextRef.current.set(pageNum, cached);
                        }
                        // A scanned page has the words of its reading, drawn or not.
                        return (await cached) || normalizePdfQuoteText((scanWordsRef.current?.get(pageNum) ?? []).map((word) => word[4]).join(" "));
                    },
                    ensureRendered: () => {
                        if (!pending) {
                            pending = renderQueue.then(async () => {
                                if (isStale()) return;
                                canvas.width = viewport.width;
                                canvas.height = viewport.height;
                                const ctx = canvas.getContext("2d");
                                if (!ctx) return;

                                const task = page.render({
                                    canvas,
                                    canvasContext: ctx,
                                    viewport,
                                });
                                renderTaskRef.current = task;
                                try {
                                    await task.promise;
                                    if (isStale()) return;
                                } catch (e: unknown) {
                                    if (isStale()) return;
                                    if (
                                        (e as { name?: string })?.name !==
                                        "RenderingCancelledException"
                                    ) {
                                        console.error("PDF render error", e);
                                    }
                                    return;
                                } finally {
                                    if (renderTaskRef.current === task)
                                        renderTaskRef.current = null;
                                }
                                if (isStale()) return;

                                const textLayerDiv = document.createElement("div");
                                textLayerDiv.className = "pdf-text-layer";
                                textLayerDiv.style.position = "absolute";
                                textLayerDiv.style.left = "0";
                                textLayerDiv.style.top = "0";
                                textLayerDiv.style.width = `${viewport.width}px`;
                                textLayerDiv.style.height = `${viewport.height}px`;
                                configurePdfTextLayer(textLayerDiv, scale);
                                wrapper.appendChild(textLayerDiv);

                                // One branch renders the layer, the other yields the item
                                // geometry the layer discards. Both must be consumed or the
                                // tee stalls on backpressure.
                                const [layerStream, geometryStream] = (
                                    page.streamTextContent() as ReadableStream<{
                                        items: PdfTextStreamItem[];
                                    }>
                                ).tee();
                                const geometry = collectTextItemGeometry(geometryStream);

                                const textLayer = new lib.TextLayer({
                                    textContentSource: layerStream,
                                    container: textLayerDiv,
                                    viewport,
                                });
                                await textLayer.render();
                                if (isStale()) return;
                                const textDivs = textLayer.textDivs;
                                configurePdfTextLayer(textLayerDiv, scale, textDivs);
                                const collected = await geometry;
                                if (isStale()) return;
                                const readingOrder = computeReadingOrder(textDivs, collected);
                                if (!sourceTextRef.current.has(pageNum)) sourceTextRef.current.set(pageNum, Promise.resolve(normalizedPageText(collected)));
                                if (isStale()) return;

                                entry.textDivs = textDivs;
                                entry.readingOrder = readingOrder;
                                entry.layer = textLayerDiv;
                                ensureEndOfContent(textLayerDiv);
                                applyScanWords(entry, pageNum);
                                paintSearch();
                            });
                            renderQueue = pending.catch(() => {});
                        }
                        return pending;
                    },
                };
                renderedPagesRef.current.push(entry);
                pageObserverRef.current?.observe(wrapper);
            }
            if (!isStale()) {
                setPagesEpoch((epoch) => epoch + 1);
                setPagesReady(true);
            }
            // Initial paint is bounded; the observer/scroll handler paints nearby pages.
            if (!list.length) await renderedPagesRef.current[(scrollToPage ?? 1) - 1]?.ensureRendered();

            if (isStale()) return;

            // Apply highlights across all entries, then scroll to the first
            // hit. The selection may have changed while the pages were built:
            // highlight the latest one, never the snapshot this run began with.
            // A selection change from here on owns highlight and scroll, and
            // this run only reveals the viewer.
            const quotesNow = quoteListRef.current;
            const request = ++highlightRequestRef.current;
            const superseded = () => highlightRequestRef.current !== request;
            let targetPage: number | null = null;
            if (quotesNow.length) {
                targetPage = await applyHighlights(quotesNow, () => !superseded());
                if (isStale()) return;
                if (targetPage === null) {
                    // Fallback: scroll to the first entry's page hint, even without a highlight
                    const hint = quotesNow.find((e) => e.page)?.page ?? null;
                    targetPage = hint;
                }
            }
            if (!targetPage && hasCitation) await renderedPagesRef.current[0]?.ensureRendered();
            if (isStale()) return;
            if (superseded()) {
                reveal();
                return;
            }
            if (targetPage && targetPage >= 1) {
                await renderedPagesRef.current[targetPage - 1]?.ensureRendered();
                if (isStale()) return;
                if (!superseded()) scrollToHighlightOnPage(targetPage);
            } else if (!hasCitation && scrollToPage && scrollToPage > 1) {
                // Restore scroll position after zoom re-render
                const pageEntry = renderedPagesRef.current[scrollToPage - 1];
                if (pageEntry)
                    pageEntry.wrapper.scrollIntoView({
                        behavior: "instant" as ScrollBehavior,
                        block: "start",
                    });
            }

            reveal();
        },
        [applyHighlights, applyScanWords, paintSearch, scrollToHighlightOnPage],
    );

    const rehighlightQuotes = useCallback(
        async (list: QuoteEntry[]) => {
            const request = ++highlightRequestRef.current;
            const isCurrent = () => highlightRequestRef.current === request;
            const targetPage = await applyHighlights(list, isCurrent);
            paintSearch();
            if (!isCurrent()) return;
            const scrollPage =
                targetPage ?? list.find((e) => e.page)?.page ?? null;
            if (scrollPage && scrollPage >= 1) {
                scrollToHighlightOnPage(scrollPage);
            }
        },
        [applyHighlights, paintSearch, scrollToHighlightOnPage],
    );

    // The words may arrive after the pages are drawn: add them to the pages that already are, and look again
    // for a citation that had nothing to be found in.
    useEffect(() => {
        scanWordsRef.current = scanWords;
        renderedPagesRef.current.forEach((entry, index) => applyScanWords(entry, index + 1));
        paintSearch();
        if (scanWords && renderedPagesRef.current.length && quoteListRef.current.length && !quoteMarkedRef.current)
            void rehighlightQuotes(quoteListRef.current);
    }, [scanWords, applyScanWords, paintSearch, rehighlightQuotes]);

    // Trackpad pinch-to-zoom (wheel + ctrlKey)
    useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        const handleWheel = (e: WheelEvent) => {
            if (!e.ctrlKey) return;
            e.preventDefault();
            const delta = e.deltaMode === 0 ? e.deltaY / 300 : e.deltaY * 0.1;
            const next = Math.min(
                ZOOM_MAX,
                Math.max(
                    ZOOM_MIN,
                    Math.round(zoomRef.current * Math.exp(-delta) * 100) / 100,
                ),
            );
            if (next === zoomRef.current) return;
            zoomRef.current = next;
            setZoom(next);
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                if (pdfDocRef.current) {
                    renderPDF(
                        pdfDocRef.current,
                        quoteListRef.current,
                        currentPageRef.current,
                    );
                }
            }, 150);
        };

        el.addEventListener("wheel", handleWheel, { passive: false });
        return () => {
            el.removeEventListener("wheel", handleWheel);
            if (debounceTimer) clearTimeout(debounceTimer);
        };
    }, [renderPDF]);

    // Touch pinch-to-zoom
    useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        let initialDist = 0;
        let initialZoom = 1.0;

        function getTouchDist(touches: TouchList) {
            const dx = touches[0].clientX - touches[1].clientX;
            const dy = touches[0].clientY - touches[1].clientY;
            return Math.hypot(dx, dy);
        }

        const handleTouchStart = (e: TouchEvent) => {
            if (e.touches.length === 2) {
                initialDist = getTouchDist(e.touches);
                initialZoom = zoomRef.current;
            }
        };

        const handleTouchMove = (e: TouchEvent) => {
            if (e.touches.length !== 2 || initialDist === 0) return;
            e.preventDefault();
            const next = Math.min(
                ZOOM_MAX,
                Math.max(
                    ZOOM_MIN,
                    Math.round(
                        initialZoom *
                            (getTouchDist(e.touches) / initialDist) *
                            100,
                    ) / 100,
                ),
            );
            zoomRef.current = next;
            setZoom(next);
        };

        const handleTouchEnd = (e: TouchEvent) => {
            if (e.touches.length < 2 && initialDist > 0) {
                initialDist = 0;
                if (pdfDocRef.current) {
                    renderPDF(
                        pdfDocRef.current,
                        quoteListRef.current,
                        currentPageRef.current,
                    );
                }
            }
        };

        el.addEventListener("touchstart", handleTouchStart, { passive: true });
        el.addEventListener("touchmove", handleTouchMove, { passive: false });
        el.addEventListener("touchend", handleTouchEnd, { passive: true });
        return () => {
            el.removeEventListener("touchstart", handleTouchStart);
            el.removeEventListener("touchmove", handleTouchMove);
            el.removeEventListener("touchend", handleTouchEnd);
        };
    }, [renderPDF]);

    // Clean up PDF.js static font-measurement canvases on unmount
    useEffect(() => {
        return () => {
            renderGenerationRef.current += 1;
            highlightRequestRef.current += 1;
            pageObserverRef.current?.disconnect();
            getPdfJs().then((lib) => lib.TextLayer.cleanup());
        };
    }, []);

    // Render PDF when fetch result arrives
    useEffect(() => {
        if (!result || result.type !== "pdf") return;
        pdfDocRef.current = null;
        renderedPagesRef.current = [];
        sourceTextRef.current = new Map();
        pageItemsRef.current = new Map();
        quoteListRef.current = quoteList;
        zoomRef.current = 1.0;
        const list = quoteList;

        let cancelled = false;
        let loadingTask: import("pdfjs-dist").PDFDocumentLoadingTask | null =
            null;
        queueMicrotask(() => {
            if (cancelled) return;
            setZoom(1.0);
            setNumPages(0);
            setPagesReady(false);
            setPdfLoadError(null);
        });

        (async () => {
            const lib = await getPdfJs();
            if (cancelled) return;
            loadingTask = lib.getDocument({
                // PDF.js transfers this buffer to its worker. Keep the fetched
                // bytes attached so another render can load the same result.
                data: new Uint8Array(result.buffer.slice(0)),
                ...PDF_VIEWER_ASSET_URLS,
            });
            const pdfDoc = await loadingTask.promise;
            if (cancelled) return;
            pdfDocRef.current = pdfDoc;
            await renderPDF(pdfDoc, list);
        })().catch(() => {
            if (!cancelled)
                setPdfLoadError({ result, message: t("shared.pdfView.failedToLoadDocument") });
        });
        return () => {
            cancelled = true;
            pageObserverRef.current?.disconnect();
            renderGenerationRef.current += 1;
            highlightRequestRef.current += 1;
            pdfDocRef.current = null;
            renderedPagesRef.current = [];
            void loadingTask?.destroy().catch(() => {});
        };
    }, [result, renderPDF]); // eslint-disable-line react-hooks/exhaustive-deps

    // Re-render at new scale when container is resized (debounced 150ms)
    useEffect(() => {
        if (!pdfDocRef.current) return;
        const timer = setTimeout(() => {
            if (pdfDocRef.current) {
                renderPDF(pdfDocRef.current, quoteListRef.current);
            }
        }, 150);
        return () => clearTimeout(timer);
    }, [containerWidth, renderPDF]);

    // Re-highlight when quotes change without full re-render
    useEffect(() => {
        // Recorded even while the document is still loading: the render that
        // follows highlights whatever this ref holds when it gets there.
        quoteListRef.current = quoteList;
        if (!pdfDocRef.current) return;
        rehighlightQuotes(quoteList);
    }, [quoteKey, quoteFocusKey, rehighlightQuotes]); // eslint-disable-line react-hooks/exhaustive-deps

    // ---- Search in the document (Ctrl/Cmd+F) ----
    const searchKey = `${searchQuery}|${numPages}|${pagesEpoch}|${scanWords ? scanWords.size : 0}`;
    const readyResult = pagesReady && searchResult?.key === searchKey ? searchResult : null;
    const searching = searchOpen && foldSearchQuery(searchQuery) !== "" && (!pagesReady || !readyResult);

    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        // The viewer the person last used. A hidden one (an inactive tab that stays mounted) never takes it.
        const markActive = () => {
            if (isViewerUsable(root)) activePdfViewer = root;
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
            if (!root.contains(event.target as Node | null)) {
                // Focus is elsewhere: the viewer takes the shortcut only when it can be seen and it is the one in use
                // (or none is in use and it is the first one that can be seen), and never from a field the person is typing in.
                if (isEditableTarget(event.target) || !isViewerUsable(root)) return;
                if (!activePdfViewer || !isViewerUsable(activePdfViewer)) activePdfViewer = root;
                if (activePdfViewer !== root) return;
            }
            // The browser's own find would search the whole app and only the pages already drawn.
            event.preventDefault();
            setSearchOpen(true);
            setSearchFocusTick((tick) => tick + 1);
        };
        root.addEventListener("pointerdown", markActive, true);
        root.addEventListener("focusin", markActive);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            root.removeEventListener("pointerdown", markActive, true);
            root.removeEventListener("focusin", markActive);
            document.removeEventListener("keydown", handleKeyDown);
            if (activePdfViewer === root) activePdfViewer = null;
            clearSearchHighlights();
        };
    }, []);

    useEffect(() => {
        if (!searchFocusTick) return;
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
    }, [searchFocusTick]);

    // Find the matches on every page, drawn or not, whenever the query (or the words of a scan) change.
    useEffect(() => {
        if (!searchOpen || !numPages || !pagesReady || !foldSearchQuery(searchQuery)) return;
        let live = true;
        const timer = setTimeout(async () => {
            const found = await searchDocument(numPages, getSearchPageText, searchQuery, () => live);
            if (!live || !found) return;
            // Start at the first match from the page in view on.
            const from = Math.max(0, found.findIndex((match) => match.page >= currentPageRef.current));
            setSearchResult({ key: searchKey, matches: found, current: from });
        }, 120);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [searchOpen, searchQuery, searchKey, numPages, pagesReady, getSearchPageText]);

    // Show the current match: draw its page if it is lazy, paint the matches, and scroll to it. A redraw of the pages
    // (zoom) does not move the scroll again once the match was shown.
    const revealSearchMatch = useCallback(async () => {
        const view = searchViewRef.current;
        const match = view?.result.matches[view.result.current];
        if (!view || !match) {
            paintSearch();
            return;
        }
        const entry = renderedPagesRef.current[match.page - 1];
        const scrollEl = scrollContainerRef.current;
        if (!entry || !scrollEl) return;
        await entry.ensureRendered().catch(() => undefined);
        if (searchViewRef.current !== view) return;
        const range = paintSearch();
        // The pages were replaced while this one was drawn: the redraw reveals the match when it is done.
        if (renderedPagesRef.current[match.page - 1] !== entry) return;
        searchRevealPendingRef.current = false;
        const container = scrollEl.getBoundingClientRect();
        const target = (range ?? entry.wrapper).getBoundingClientRect();
        // Centre the match when it is out of view (or under the bar that floats over the top of the page), across as
        // well as down: a zoomed page is wider than the viewer.
        const hiddenVertically = !range || target.top < container.top + 64 || target.bottom > container.bottom - 24;
        const hiddenHorizontally = !!range && (target.left < container.left + 16 || target.right > container.right - 16);
        if (hiddenVertically || hiddenHorizontally) {
            const top = scrollEl.scrollTop + target.top - container.top - (range ? scrollEl.clientHeight / 2 - target.height / 2 : 8);
            const left = scrollEl.scrollLeft + target.left - container.left - (scrollEl.clientWidth / 2 - target.width / 2);
            scrollEl.scrollTo({
                top: hiddenVertically ? Math.max(0, top) : scrollEl.scrollTop,
                left: hiddenHorizontally ? Math.max(0, left) : scrollEl.scrollLeft,
                behavior: "instant" as ScrollBehavior,
            });
        }
    }, [paintSearch]);

    useEffect(() => {
        revealSearchRef.current = () => void revealSearchMatch();
    }, [revealSearchMatch]);

    // A new current match (a new query, next, previous) is shown.
    useEffect(() => {
        searchViewRef.current = searchOpen && readyResult ? { query: searchQuery, result: readyResult } : null;
        searchRevealPendingRef.current = searchViewRef.current !== null;
        void revealSearchMatch();
    }, [searchOpen, readyResult, searchQuery, revealSearchMatch]);

    function moveSearch(step: 1 | -1) {
        setSearchResult((result) => {
            if (!result || !result.matches.length) return result;
            const count = result.matches.length;
            return { ...result, current: (result.current + step + count) % count };
        });
    }

    function closeSearch() {
        setSearchOpen(false);
        clearSearchHighlights();
        scrollContainerRef.current?.focus({ preventScroll: true });
    }

    function handleZoomIn() {
        const next = Math.min(
            ZOOM_MAX,
            Math.round((zoomRef.current + ZOOM_STEP) * 100) / 100,
        );
        zoomRef.current = next;
        setZoom(next);
        if (pdfDocRef.current) {
            renderPDF(
                pdfDocRef.current,
                quoteListRef.current,
                currentPageRef.current,
            );
        }
    }

    function handleZoomOut() {
        const next = Math.max(
            ZOOM_MIN,
            Math.round((zoomRef.current - ZOOM_STEP) * 100) / 100,
        );
        zoomRef.current = next;
        setZoom(next);
        if (pdfDocRef.current) {
            renderPDF(
                pdfDocRef.current,
                quoteListRef.current,
                currentPageRef.current,
            );
        }
    }

    return (
        <div
            ref={rootRef}
            onKeyDown={(event) => {
                if (event.key === "Escape" && searchOpen) closeSearch();
            }}
            className={`document-canvas relative flex flex-col flex-1 overflow-hidden ${viewRoundingClass(rounded)}`}
        >
            <div
                ref={scrollContainerRef}
                data-document-scroll-viewport
                tabIndex={-1}
                className="flex-1 overflow-auto px-3 pt-5 pb-3 outline-none [scrollbar-gutter:stable]"
            >
                {loading && (
                    <div className="flex h-full items-center justify-center">
                        <Loader2 className="h-7 w-7 animate-spin text-gray-400" />
                    </div>
                )}
                {documentError && (
                    <div className="flex h-full items-center justify-center">
                        <p className="text-sm text-red-500">{documentError}</p>
                    </div>
                )}
                <div ref={containerRef} />
            </div>
            {searchOpen && (
                <PdfSearchBar
                    inputRef={searchInputRef}
                    query={searchQuery}
                    onQueryChange={setSearchQuery}
                    current={readyResult && readyResult.matches.length ? readyResult.current + 1 : 0}
                    total={readyResult?.matches.length ?? 0}
                    searching={searching}
                    onNext={() => moveSearch(1)}
                    onPrevious={() => moveSearch(-1)}
                    onClose={closeSearch}
                    className="max-sm:static max-sm:order-first max-sm:mx-3 max-sm:mt-3 left-3 right-3 top-3 sm:left-auto sm:w-[26rem]"
                />
            )}
            {scanReading && (
                <div className={`absolute left-1/2 -translate-x-1/2 ${searchOpen ? "top-[7.5rem] sm:top-16" : "top-3"}`}>
                    <p
                        role="status"
                        className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs text-gray-700 ${LIQUID_GLASS_TRANSLUCENT_CLASS}`}
                    >
                        <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
                        {scanReading.progress
                            ? t("shared.scanReading.readingProgress", { percent: scanReading.progress })
                            : t("shared.scanReading.reading")}
                    </p>
                </div>
            )}
            {numPages > 0 && (
                <>
                    {/* Page counter — bottom left */}
                    <div className="absolute bottom-4 left-4 pointer-events-none">
                        <span
                            className={`flex items-center rounded-full px-3 py-1.5 text-xs font-medium tabular-nums text-gray-700 ${LIQUID_GLASS_TRANSLUCENT_CLASS}`}
                        >
                            {currentPage}/{numPages}
                        </span>
                    </div>

                    {/* Zoom controls — bottom right */}
                    <div
                        className={`absolute bottom-4 right-4 flex items-center gap-px rounded-full px-1 py-1 ${LIQUID_GLASS_TRANSLUCENT_CLASS}`}
                    >
                        <button
                            onClick={handleZoomOut}
                            disabled={zoom <= ZOOM_MIN}
                            className="flex items-center justify-center w-7 h-7 rounded-full text-gray-600 hover:bg-interactive-soft disabled:opacity-30 transition-colors"
                        >
                            <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <span className="text-xs font-medium text-gray-600 tabular-nums w-9 text-center select-none">
                            {Math.round(zoom * 100)}%
                        </span>
                        <button
                            onClick={handleZoomIn}
                            disabled={zoom >= ZOOM_MAX}
                            className="flex items-center justify-center w-7 h-7 rounded-full text-gray-600 hover:bg-interactive-soft disabled:opacity-30 transition-colors"
                        >
                            <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
