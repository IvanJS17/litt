"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { mobileBackTarget, mobilePullToRefresh, pageMotionOverride } from "@/app/lib/mobileTabs";

const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
/** Where an edge swipe starts: the screen's first 20 px, as on iOS. */
const EDGE_PX = 20;
/** How far a list is pulled before letting go reloads it. */
const PULL_TRIGGER_PX = 64;
/** Where the page rests while it reloads, the spinner above it. */
const PULL_REST_PX = 52;
const PULL_MAX_PX = 120;

const isPhone = () => window.matchMedia("(max-width: 767px)").matches;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The app on an iPhone's home screen. Safari has its own swipe back and
 * Android its system one; only the installed iOS app has none, so only there
 * does the page offer it (two swipe backs on one edge would fight).
 */
function installedOnIos(): boolean {
    const nav = navigator as Navigator & { standalone?: boolean };
    const standalone = nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
    const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
    return standalone && ios;
}

/**
 * A dialog of any kind is up (a sheet, a confirmation, the phone menu): the
 * page under it takes no gesture, or a pull could reload it mid-decision.
 */
const dialogOpen = () =>
    document.querySelector('[role="dialog"]:not([aria-hidden="true"]), [role="alertdialog"]:not([aria-hidden="true"])') !== null;

/** Every scroll area between the touched element and the page is at its top. */
function atTop(target: EventTarget | null, main: HTMLElement): boolean {
    for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
        if (element instanceof HTMLElement && element.scrollTop > 0) return false;
        if (element === main) return true;
    }
    return true;
}

/** Velocity over the last moves, in px/ms. */
function velocity(samples: Array<{ v: number; t: number }>): number {
    const first = samples[0];
    const last = samples[samples.length - 1];
    return first && last && last.t > first.t ? (last.v - first.v) / (last.t - first.t) : 0;
}

/**
 * The phone page's two gestures, beside its buttons (each has one):
 *
 * - Swipe back from the left edge, in the app installed on an iPhone. The page
 *   follows the finger 1:1; past a third of the width or flicked (0.4 px/ms)
 *   it leaves to the right and the page it came from opens (the header's
 *   back button goes to the same place). Otherwise it springs back.
 * - Pull a list down from its top to reload it (tapping the open tab at the
 *   top of its first page does the same, MobileTabBar). The list follows the
 *   finger with growing resistance; let go past 64 px and it rests while the
 *   page's lists load again.
 *
 * Gestures write `transform` straight on the page: no React render per move.
 */
export function MobilePageGestures({ onRefresh }: { onRefresh: () => void }) {
    const t = useTranslations();
    const pathname = usePathname();
    const router = useRouter();
    const spinnerRef = useRef<HTMLDivElement>(null);
    // The listeners are added once; they read the current page through this.
    const latest = useRef({ pathname, onRefresh, router });
    useLayoutEffect(() => {
        latest.current = { pathname, onRefresh, router };
    }, [pathname, onRefresh, router]);

    // A new page starts in place.
    useEffect(() => {
        const main = document.getElementById("main-content");
        const page = main?.parentElement;
        for (const element of [main, page]) {
            element?.style.removeProperty("transform");
            element?.style.removeProperty("transition");
        }
        page?.style.removeProperty("box-shadow");
    }, [pathname]);

    useEffect(() => {
        const main = document.getElementById("main-content");
        const page = main?.parentElement;
        const spinner = spinnerRef.current;
        if (!main || !page || !spinner) return;

        type Gesture =
            | { kind: "pending"; x: number; y: number; edge: boolean; pull: boolean }
            | { kind: "back"; x: number; dx: number; samples: Array<{ v: number; t: number }> }
            | { kind: "pull"; y: number; offset: number };
        let gesture: Gesture | null = null;
        let refreshing = false;
        let timer: number | undefined;

        const setPull = (offset: number, transition: string) => {
            spinner.style.top = `${main.offsetTop}px`;
            main.style.transition = transition;
            main.style.transform = offset ? `translateY(${offset}px)` : "";
            spinner.style.transition = transition;
            spinner.style.opacity = String(Math.min(1, offset / PULL_TRIGGER_PX));
            spinner.style.transform = `translateY(${offset / 2 - 14}px) rotate(${offset * 4}deg)`;
        };

        const setBack = (dx: number, transition: string) => {
            page.style.transition = transition;
            page.style.transform = dx ? `translateX(${dx}px)` : "";
            page.style.boxShadow = dx ? "-12px 0 24px rgb(21 26 38 / 12%)" : "";
        };

        const onStart = (event: TouchEvent) => {
            if (refreshing || event.touches.length !== 1 || !isPhone() || dialogOpen()) return;
            const touch = event.touches[0]!;
            const path = latest.current.pathname;
            const edge = touch.clientX <= EDGE_PX && mobileBackTarget(path) !== null && installedOnIos();
            const pull = mobilePullToRefresh(path) && atTop(event.target, main);
            gesture = edge || pull ? { kind: "pending", x: touch.clientX, y: touch.clientY, edge, pull } : null;
        };

        const onMove = (event: TouchEvent) => {
            if (!gesture) return;
            const touch = event.touches[0]!;
            if (gesture.kind === "pending") {
                const dx = touch.clientX - gesture.x;
                const dy = touch.clientY - gesture.y;
                if (Math.hypot(dx, dy) < 8) return;
                if (gesture.edge && Math.abs(dx) > Math.abs(dy) && dx > 0) {
                    gesture = { kind: "back", x: gesture.x, dx: 0, samples: [] };
                } else if (gesture.pull && dy > Math.abs(dx)) {
                    gesture = { kind: "pull", y: gesture.y, offset: 0 };
                } else {
                    gesture = null;
                    return;
                }
            }
            event.preventDefault();
            if (gesture.kind === "back") {
                gesture.dx = Math.max(0, touch.clientX - gesture.x);
                gesture.samples.push({ v: touch.clientX, t: event.timeStamp });
                if (gesture.samples.length > 6) gesture.samples.shift();
                setBack(gesture.dx, "none");
            } else {
                const dy = Math.max(0, touch.clientY - gesture.y);
                gesture.offset = PULL_MAX_PX * (1 - Math.exp(-dy / (PULL_MAX_PX * 2)));
                setPull(gesture.offset, "none");
            }
        };

        const onEnd = (event: TouchEvent) => {
            const done = gesture;
            gesture = null;
            if (!done || done.kind === "pending") return;
            const cancelled = event.type === "touchcancel";
            const ms = reducedMotion() ? 0 : 300;
            const transition = (property: string, duration = ms) =>
                duration ? `${property} ${duration}ms ${EASE}` : "none";

            if (done.kind === "back") {
                const width = page.offsetWidth;
                const leave = !cancelled && (done.dx > width / 3 || velocity(done.samples) > 0.4);
                if (!leave) {
                    setBack(0, transition("transform"));
                    return;
                }
                const target = mobileBackTarget(latest.current.pathname);
                setBack(width, transition("transform", reducedMotion() ? 0 : 220));
                window.clearTimeout(timer);
                timer = window.setTimeout(() => {
                    if (!target) return;
                    // The finger already slid the page out.
                    pageMotionOverride.next = "none";
                    latest.current.router.push(target);
                }, reducedMotion() ? 0 : 200);
                return;
            }

            if (cancelled || done.offset < PULL_TRIGGER_PX) {
                setPull(0, transition("transform"));
                spinner.style.opacity = "0";
                return;
            }
            refreshing = true;
            setPull(PULL_REST_PX, transition("transform"));
            spinner.setAttribute("data-refreshing", "");
            spinner.removeAttribute("aria-hidden");
            latest.current.onRefresh();
            window.clearTimeout(timer);
            // Long enough to be seen; the lists fetch again as they mount.
            timer = window.setTimeout(() => {
                refreshing = false;
                spinner.removeAttribute("data-refreshing");
                spinner.setAttribute("aria-hidden", "true");
                setPull(0, transition("transform"));
                spinner.style.opacity = "0";
            }, 700);
        };

        document.addEventListener("touchstart", onStart, { passive: true });
        document.addEventListener("touchmove", onMove, { passive: false });
        document.addEventListener("touchend", onEnd);
        document.addEventListener("touchcancel", onEnd);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener("touchstart", onStart);
            document.removeEventListener("touchmove", onMove);
            document.removeEventListener("touchend", onEnd);
            document.removeEventListener("touchcancel", onEnd);
        };
    }, []);

    return (
        <div
            ref={spinnerRef}
            data-slot="pull-to-refresh"
            role="status"
            aria-label={t("common.loading")}
            aria-hidden="true"
            className="pull-to-refresh pointer-events-none absolute left-1/2 z-20 -ml-3.5 size-7 rounded-full opacity-0 md:hidden"
        >
            <span aria-hidden="true" className="block size-full rounded-full border-2 border-gray-300 border-t-gray-700" />
        </div>
    );
}
