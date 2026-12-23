"use client";

import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type PointerEvent as ReactPointerEvent,
    type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { LIQUID_GLASS_MODAL_CLASS } from "./LiquidGlassUI";
import { CloseButton } from "./CloseButton";

export type ModalUISize = "sm" | "md" | "lg" | "xl";

export interface ModalUIProps {
    open: boolean;
    onClose: () => void;
    children: ReactNode;
    breadcrumbs?: ReactNode[];
    headerAction?: ReactNode;
    size?: ModalUISize;
    className?: string;
    ariaLabel?: string;
    footerStatus?: ReactNode;
    primaryAction?: ReactNode;
    secondaryAction?: ReactNode;
    cancelAction?: ReactNode;
    keepMounted?: boolean;
    /**
     * On a phone (under 768 px) the dialog is a sheet that rises from the
     * bottom edge: grabber, rounded top corners, `dvh` height cap and the
     * home-indicator inset below the footer. Off by default so the Word
     * task pane, which shares this component, does not change; the web
     * adapter turns it on. From 768 px up it is the centred dialog.
     */
    sheet?: boolean;
}

const sizeClassName: Record<ModalUISize, string> = {
    sm: "max-w-md",
    md: "max-w-xl",
    lg: "max-w-2xl",
    xl: "max-w-4xl",
};

/** A finger is the primary pointer: no hover, and a focused text field opens
 * the on-screen keyboard. */
const prefersTouch = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: coarse)").matches === true;

/** How long the sheet's exit animation runs (see LiquidGlassUI.css). */
const SHEET_EXIT_MS = 180;

/** A phone with motion allowed: the sheet slides, so it must stay mounted
 * while it leaves. With "Reduce motion" it just appears and disappears. */
const sheetAnimates = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(max-width: 767px)").matches === true &&
    window.matchMedia("(prefers-reduced-motion: no-preference)").matches === true;

/** Never made inert: not page content (scripts, styles) or a live region that must keep announcing. */
const INERT_EXEMPT = "script, style, link, template, noscript, [aria-live], [role='status'], [role='alert']";

/** Marks a notice stack (the toast viewport, a fallback warning popup) that must stay usable over a modal. */
const INERT_EXEMPT_MARK = "[data-inert-exempt]";

/**
 * While a modal is open, everything else on the page is made `inert` (not
 * focusable, clickable or readable), the same way the phone menu does it.
 *
 * Branches that hold the modal or an exempt notice stack (`data-inert-exempt`)
 * stay live: a branch that holds a notice stack is entered and only its
 * siblings that hold neither are made inert (so the Word add-in's `#root`,
 * which contains the toast viewport, is not inert as a whole). Only elements
 * that were not already inert are touched, so closing a modal restores
 * exactly what it changed, and a modal opened over another leaves the first
 * one as it found it.
 */
function inertPageBehind(dialog: HTMLElement): () => void {
    const changed: HTMLElement[] = [];
    const visit = (parent: Element) => {
        for (const element of Array.from(parent.children)) {
            if (!(element instanceof HTMLElement) || element.hasAttribute("inert")) continue;
            if (element === dialog || element.matches(INERT_EXEMPT) || element.matches(INERT_EXEMPT_MARK)) continue;
            const holdsExempt = element.querySelector(INERT_EXEMPT_MARK) !== null;
            const holdsDialog = element.contains(dialog);
            if (holdsExempt) {
                // An exempt stack inside: keep this branch live, inert what is around it.
                visit(element);
            } else if (!holdsDialog) {
                element.setAttribute("inert", "");
                changed.push(element);
            }
        }
    };
    visit(document.body);
    return () => changed.forEach((element) => element.removeAttribute("inert"));
}

/** A control inside a drag handle that takes the press itself. */
const HANDLE_IGNORE = "button, a, input, textarea, select, [role='button'], [contenteditable='true']";

/** The iOS sheet curve; a release dismisses in 220 ms, a snap-back in 300 ms. */
const SHEET_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const SHEET_DISMISS_MS = 220;
const SHEET_SNAP_MS = 300;
/** How long after asking to close a sheet is taken as kept open. */
const SHEET_VETO_CHECK_MS = 120;
const reduced = () =>
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/**
 * A sheet follows the finger down from its grabber or header, and closes
 * when it is pulled a quarter of its height or flicked (0.4 px/ms at
 * release); otherwise it springs back. Upward it barely gives, so it is felt
 * as the top. The backdrop fades with the distance, from one value. Writes
 * go straight to `style`: no React render per move.
 */
function useSheetDrag(
    enabled: boolean,
    dialogRef: { current: HTMLElement | null },
    backdropRef: { current: HTMLDivElement | null },
    onClose: () => void,
) {
    const drag = useRef<{
        id: number;
        startY: number;
        offset: number;
        samples: Array<{ y: number; t: number }>;
    } | null>(null);
    const timer = useRef<number | undefined>(undefined);
    // Whether the sheet is still open, read after asking it to close.
    const enabledRef = useRef(enabled);
    useEffect(() => {
        enabledRef.current = enabled;
    }, [enabled]);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    // A sheet opened again starts where it belongs. One that a finger has
    // touched no longer has its keyframes (they would replay the rise), so
    // when it is closed from a button it leaves by a transition instead.
    useEffect(() => {
        const dialog = dialogRef.current;
        const backdrop = backdropRef.current;
        if (!dialog || !backdrop) return;
        if (enabled) {
            window.clearTimeout(timer.current);
            dialog.style.removeProperty("transform");
            dialog.style.removeProperty("transition");
            backdrop.style.removeProperty("opacity");
            backdrop.style.removeProperty("transition");
            backdrop.removeAttribute("data-gesture");
            return;
        }
        if (!backdrop.hasAttribute("data-gesture") || dialog.style.transform === "translateY(100%)") return;
        const ms = reduced() ? 0 : SHEET_EXIT_MS;
        dialog.style.transition = ms ? `transform ${ms}ms ${SHEET_EASE}` : "none";
        backdrop.style.transition = ms ? `opacity ${ms}ms ${SHEET_EASE}` : "none";
        dialog.style.transform = "translateY(100%)";
        backdrop.style.opacity = "0";
    }, [enabled, dialogRef, backdropRef]);

    const phoneSheet = () =>
        enabled && typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches === true;

    const place = (offset: number, height: number) => {
        const dialog = dialogRef.current;
        const backdrop = backdropRef.current;
        if (!dialog || !backdrop) return;
        dialog.style.transform = `translateY(${offset}px)`;
        backdrop.style.opacity = String(1 - Math.min(1, Math.max(0, offset) / height) * 0.9);
    };

    const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
        if (!phoneSheet() || event.button !== 0 || drag.current) return;
        const target = event.target as Element;
        if (!target.closest("[data-sheet-handle]") || target.closest(HANDLE_IGNORE)) return;
        const dialog = dialogRef.current;
        const backdrop = backdropRef.current;
        if (!dialog || !backdrop) return;
        window.clearTimeout(timer.current);
        drag.current = {
            id: event.pointerId,
            startY: event.clientY,
            offset: 0,
            samples: [{ y: event.clientY, t: event.timeStamp }],
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
        // Caught mid-flight: carry on from where the sheet is.
        const current =
            typeof DOMMatrixReadOnly === "function"
                ? new DOMMatrixReadOnly(getComputedStyle(dialog).transform).m42
                : 0;
        drag.current.startY -= current;
        backdrop.setAttribute("data-gesture", "");
        dialog.style.transition = "none";
        backdrop.style.transition = "none";
    };

    const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
        const state = drag.current;
        const dialog = dialogRef.current;
        if (!state || state.id !== event.pointerId || !dialog) return;
        const delta = event.clientY - state.startY;
        // Up past the top: resistance that grows, never a wall.
        state.offset = delta >= 0 ? delta : -12 * (1 - Math.exp(delta / 48));
        state.samples.push({ y: event.clientY, t: event.timeStamp });
        if (state.samples.length > 6) state.samples.shift();
        place(state.offset, dialog.offsetHeight);
    };

    const onPointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
        const state = drag.current;
        const dialog = dialogRef.current;
        const backdrop = backdropRef.current;
        if (!state || state.id !== event.pointerId || !dialog || !backdrop) return;
        drag.current = null;
        const first = state.samples[0]!;
        const last = state.samples[state.samples.length - 1]!;
        const velocity = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
        const height = dialog.offsetHeight;
        const dismiss = event.type === "pointerup" && (state.offset > height * 0.25 || velocity > 0.4);
        const ms = reduced() ? 0 : dismiss ? SHEET_DISMISS_MS : SHEET_SNAP_MS;
        dialog.style.transition = ms ? `transform ${ms}ms ${SHEET_EASE}` : "none";
        backdrop.style.transition = ms ? `opacity ${ms}ms ${SHEET_EASE}` : "none";
        if (dismiss) {
            dialog.style.transform = "translateY(100%)";
            backdrop.style.opacity = "0";
            timer.current = window.setTimeout(() => {
                onClose();
                // The owner may keep it open (unsaved changes, a request
                // under way, a confirmation first): then it comes back up
                // rather than staying off screen over an inert page.
                timer.current = window.setTimeout(() => {
                    if (!enabledRef.current) return;
                    const back = reduced() ? 0 : SHEET_SNAP_MS;
                    dialog.style.transition = back ? `transform ${back}ms ${SHEET_EASE}` : "none";
                    backdrop.style.transition = back ? `opacity ${back}ms ${SHEET_EASE}` : "none";
                    dialog.style.transform = "translateY(0px)";
                    backdrop.style.opacity = "1";
                }, SHEET_VETO_CHECK_MS);
            }, ms);
            return;
        }
        // Back in place. `data-gesture` stays until the sheet closes: taking
        // it off would hand the sheet back to its keyframes, which replay.
        dialog.style.transform = "translateY(0px)";
        backdrop.style.opacity = "1";
    };

    return enabled
        ? { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd }
        : {};
}

/** An element that opens the on-screen keyboard when it takes focus. */
function isTextEntry(element: Element | null): boolean {
    if (element instanceof HTMLTextAreaElement) return true;
    if (element instanceof HTMLInputElement) {
        return !["checkbox", "radio", "range", "button", "submit", "reset", "file", "image", "color"].includes(
            element.type,
        );
    }
    return element instanceof HTMLElement && element.isContentEditable;
}

export function ModalUI({
    open,
    onClose,
    children,
    breadcrumbs,
    headerAction,
    size = "lg",
    className = "",
    ariaLabel,
    footerStatus,
    primaryAction,
    secondaryAction,
    cancelAction,
    keepMounted = false,
    sheet = false,
}: ModalUIProps) {
    const [hasMounted, setHasMounted] = useState(false);
    // Held true for the length of the sheet's exit animation after `open`
    // turns false (adjusted while rendering, so the sheet never unmounts
    // for a frame first).
    const [closing, setClosing] = useState(false);
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        setClosing(!open && sheet && sheetAnimates());
    }
    useEffect(() => {
        if (!closing) return;
        const timer = window.setTimeout(() => setClosing(false), SHEET_EXIT_MS);
        return () => window.clearTimeout(timer);
    }, [closing]);
    const dialogRef = useRef<HTMLElement>(null);
    const onCloseRef = useRef(onClose);

    // eslint-disable-next-line react-hooks/set-state-in-effect -- portals cannot render during SSR
    useEffect(() => setHasMounted(true), []);

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    // On a phone, a field focused as the dialog opens (`autoFocus`) raises
    // the keyboard over the dialog before it has been read. Hand focus to the
    // dialog itself; the field takes it when it is tapped. Layout effect, so
    // it runs in the commit that mounted the field, before the keyboard shows.
    useLayoutEffect(() => {
        if (!open || !hasMounted || !prefersTouch()) return;
        const dialog = dialogRef.current;
        const active = document.activeElement;
        if (dialog && active && dialog.contains(active) && isTextEntry(active)) {
            dialog.focus({ preventScroll: true });
        }
    }, [open, hasMounted]);

    // iOS lays the on-screen keyboard over the page without resizing it, so a
    // sheet's bottom (its Next or Create) sat behind the keys. Measure how
    // much of the layout the keyboard covers and lift the sheet by it.
    // Android resizes the page instead (interactive-widget), which leaves
    // nothing covered; a pinch-zoom shrinks the visual viewport too, and is
    // not a keyboard.
    const backdropRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
        const backdrop = backdropRef.current;
        if (!open || !sheet || !hasMounted || !viewport || !backdrop) return;
        const sync = () => {
            const covered =
                viewport.scale > 1.01
                    ? 0
                    : Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
            backdrop.style.setProperty("--sheet-keyboard", `${Math.round(covered)}px`);
        };
        sync();
        viewport.addEventListener("resize", sync);
        viewport.addEventListener("scroll", sync);
        return () => {
            viewport.removeEventListener("resize", sync);
            viewport.removeEventListener("scroll", sync);
            backdrop.style.removeProperty("--sheet-keyboard");
        };
    }, [open, sheet, hasMounted]);

    // aria-modal alone is advisory: make the page behind really unreachable.
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!open || !dialog) return;
        return inertPageBehind(dialog);
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const touch = prefersTouch();
        const previouslyFocused = document.activeElement as HTMLElement | null;
        const dialog = dialogRef.current;
        const focusable = (): HTMLElement[] =>
            dialog
                ? Array.from(
                      dialog.querySelectorAll<HTMLElement>(
                          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
                      ),
                  ).filter((element) => !element.hasAttribute("hidden"))
                : [];

        window.requestAnimationFrame(() => {
            // React's `autoFocus` prop focuses the element on mount but never
            // writes an `autofocus` attribute, so the attribute probe below
            // never matched and this frame stole focus from the intended
            // field to the first focusable (the Close button). If something
            // inside the dialog already holds focus, leave it there.
            const active = document.activeElement as HTMLElement | null;
            if (dialog && active && active !== dialog && dialog.contains(active)) {
                return;
            }
            // The layout effect above already parked focus on the dialog for
            // a finger; leave it there.
            if (touch && active === dialog) return;
            // With a finger, never pick a text field: that opens the keyboard.
            const candidates = touch
                ? focusable().filter((element) => !isTextEntry(element))
                : focusable();
            const target =
                candidates.find((element) =>
                    element.hasAttribute("autofocus"),
                ) ??
                candidates[0] ??
                dialog;
            target?.focus();
        });

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                // A control inside the dialog (an open listbox or menu) that
                // handled Escape itself marks it handled; only close for an
                // Escape nothing else claimed.
                if (!event.defaultPrevented) onCloseRef.current();
                return;
            }
            if (event.key !== "Tab") return;

            const items = focusable();
            if (items.length === 0) {
                event.preventDefault();
                dialog?.focus();
                return;
            }

            const first = items[0]!;
            const last = items[items.length - 1]!;
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };

        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            previouslyFocused?.focus();
        };
    }, [open]);

    const sheetDrag = useSheetDrag(sheet && open, dialogRef, backdropRef, () => onCloseRef.current());

    const visible = open || closing;
    if (!visible && (!keepMounted || !hasMounted)) return null;

    const hasHeader = Boolean(breadcrumbs?.length);
    const hasFooter = Boolean(
        footerStatus || primaryAction || secondaryAction || cancelAction,
    );

    return createPortal(
        <div
            ref={backdropRef}
            data-state={open ? "open" : "closed"}
            className={`fixed inset-0 z-[200] flex items-center justify-center bg-surface-desk/10 px-4 py-4 backdrop-blur-[2px] ${sheet ? "modal-sheet-backdrop max-md:items-end max-md:p-0 max-md:pb-[var(--sheet-keyboard,0px)]" : ""} ${visible ? "" : "hidden"} ${closing ? "pointer-events-none" : ""}`}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <section
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={ariaLabel}
                aria-hidden={open ? undefined : true}
                tabIndex={-1}
                {...sheetDrag}
                className={`flex w-full flex-col rounded-3xl ${LIQUID_GLASS_MODAL_CLASS} backdrop-blur-3xl ${sizeClassName[size]} ${sheet ? "modal-sheet max-md:max-h-[calc(100dvh-max(0.5rem,env(safe-area-inset-top))-var(--sheet-keyboard,0px))] max-md:max-w-none max-md:rounded-b-none max-md:pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--sheet-keyboard,0px)))]" : ""} ${className}`}
            >
                {sheet && (
                    // The grabber's strip and the header are where a finger
                    // pulls the sheet down (useSheetDrag).
                    <div
                        aria-hidden="true"
                        data-sheet-handle
                        className="flex h-5 shrink-0 cursor-grab touch-none items-start justify-center pt-2 md:hidden"
                    >
                        <span data-slot="modal-grabber" className="h-1 w-9 rounded-full bg-gray-300" />
                    </div>
                )}
                {hasHeader && (
                    <header
                        data-sheet-handle={sheet ? "" : undefined}
                        className={`flex items-center justify-between gap-3 p-4 pl-5 ${sheet ? "max-md:touch-none" : ""}`}
                    >
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs leading-none text-gray-400">
                                {breadcrumbs?.map((segment, index) => (
                                    <span
                                        key={index}
                                        className="flex items-center gap-1.5"
                                    >
                                        {index > 0 && <span>›</span>}
                                        <span
                                            className={`truncate ${index === breadcrumbs.length - 1 ? "text-gray-700" : ""}`}
                                        >
                                            {segment}
                                        </span>
                                    </span>
                                ))}
                            </div>
                            {headerAction}
                        </div>
                        <CloseButton onClick={onClose} size="md" />
                    </header>
                )}

                {/* Scroll gutters protect shadows and focus rings without moving
                    content. Mark body scrollers explicitly so nested menus and
                    inset panels keep their own spacing. */}
                <div className="flex min-h-0 flex-1 flex-col px-5 [&_[data-modal-scroll]]:-mx-2 [&_[data-modal-scroll]]:px-2 [&_[data-modal-scroll=horizontal]]:-my-2 [&_[data-modal-scroll=horizontal]]:py-2">
                    {children}
                </div>

                {hasFooter && (
                    <footer
                        className={`flex items-center gap-3 border-t border-gray-100 p-3 ${secondaryAction ? "justify-between" : "justify-end"}`}
                    >
                        {secondaryAction && (
                            <div className="flex min-w-0 items-center gap-2">
                                {secondaryAction}
                            </div>
                        )}
                        <div className="flex items-center gap-2">
                            {footerStatus}
                            {cancelAction}
                            {primaryAction}
                        </div>
                    </footer>
                )}
            </section>
        </div>,
        document.body,
    );
}
