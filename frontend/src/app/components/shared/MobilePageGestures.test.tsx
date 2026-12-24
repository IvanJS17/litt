import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";

let pathname = "/projects";
const push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push }) }));

import { MobilePageGestures } from "./MobilePageGestures";

/** A phone with "Reduce motion" on, so releases settle at once. */
function stubPhone() {
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(max-width: 767px)" || query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    }));
}

function installedOnIphone(installed: boolean) {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        installed ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" : "Mozilla/5.0 (Linux; Android 15)",
    );
    Object.defineProperty(navigator, "standalone", { configurable: true, value: installed });
}

let clock = 0;
function touch(target: Element, type: string, point?: { x: number; y: number }) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", { value: point ? [{ clientX: point.x, clientY: point.y }] : [] });
    Object.defineProperty(event, "timeStamp", { value: clock });
    act(() => {
        target.dispatchEvent(event);
    });
    return event;
}

/** A finger from one point to another in a few moves, then lifted. */
function drag(
    target: Element,
    from: { x: number; y: number },
    to: { x: number; y: number },
    /** Time between moves: 16 ms is a flick, 120 ms a slow, deliberate drag. */
    stepMs = 16,
) {
    touch(target, "touchstart", from);
    const moves = [];
    for (let step = 1; step <= 6; step++) {
        clock += stepMs;
        moves.push(
            touch(target, "touchmove", {
                x: from.x + ((to.x - from.x) * step) / 6,
                y: from.y + ((to.y - from.y) * step) / 6,
            }),
        );
    }
    touch(target, "touchend");
    return moves;
}

function renderPage(onRefresh = vi.fn()) {
    const view = render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <div data-testid="page">
                <main id="main-content">
                    <p data-testid="row">Fila</p>
                </main>
                <MobilePageGestures onRefresh={onRefresh} />
            </div>
        </IntlClientProvider>,
    );
    // jsdom lays nothing out: the page is an iPhone's 390 px wide.
    Object.defineProperty(view.getByTestId("page"), "offsetWidth", { configurable: true, value: 390 });
    return { ...view, onRefresh, row: view.getByTestId("row") };
}

describe("MobilePageGestures", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        push.mockClear();
        pathname = "/projects";
        stubPhone();
        installedOnIphone(false);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("reloads a list pulled down from its top", () => {
        const { row, onRefresh } = renderPage();
        const moves = drag(row, { x: 195, y: 100 }, { x: 195, y: 400 });
        // Once the pull is decided, the page stops scrolling with it.
        expect(moves.at(-1)!.defaultPrevented).toBe(true);
        expect(onRefresh).toHaveBeenCalledOnce();
        act(() => vi.runAllTimers());
        expect(document.getElementById("main-content")!.style.transform).toBe("");
    });

    it("lets a short pull go without reloading", () => {
        const { row, onRefresh } = renderPage();
        drag(row, { x: 195, y: 100 }, { x: 195, y: 140 });
        expect(onRefresh).not.toHaveBeenCalled();
    });

    it("leaves the page alone while a dialog is up", () => {
        const { row, onRefresh } = renderPage();
        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        document.body.append(dialog);
        drag(row, { x: 195, y: 100 }, { x: 195, y: 400 });
        expect(onRefresh).not.toHaveBeenCalled();
        dialog.remove();
    });

    it("leaves the page alone while a confirmation asks for an answer", () => {
        const { row, onRefresh } = renderPage();
        const question = document.createElement("div");
        question.setAttribute("role", "alertdialog");
        document.body.append(question);
        drag(row, { x: 195, y: 100 }, { x: 195, y: 400 });
        expect(onRefresh).not.toHaveBeenCalled();
        question.remove();
    });

    it("does not pull pages that are not lists", () => {
        pathname = "/settings/appearance";
        const { row, onRefresh } = renderPage();
        drag(row, { x: 195, y: 100 }, { x: 195, y: 400 });
        expect(onRefresh).not.toHaveBeenCalled();
    });

    it("goes back with a swipe from the left edge in the app installed on an iPhone", () => {
        installedOnIphone(true);
        pathname = "/projects/p1";
        const { row } = renderPage();
        drag(row, { x: 4, y: 400 }, { x: 300, y: 404 });
        act(() => vi.runAllTimers());
        expect(push).toHaveBeenCalledWith("/projects");
    });

    it("leaves the edge to the browser elsewhere (Safari, Android)", () => {
        pathname = "/projects/p1";
        const { row } = renderPage();
        drag(row, { x: 4, y: 400 }, { x: 300, y: 404 });
        act(() => vi.runAllTimers());
        expect(push).not.toHaveBeenCalled();
    });

    it("stays on the page when the swipe is let go early", () => {
        installedOnIphone(true);
        pathname = "/projects/p1";
        const { row, getByTestId } = renderPage();
        drag(row, { x: 4, y: 400 }, { x: 60, y: 402 }, 120);
        act(() => vi.runAllTimers());
        expect(push).not.toHaveBeenCalled();
        expect(getByTestId("page").style.transform).toBe("");
    });
});
