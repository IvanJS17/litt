"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

const EXPLORER = '[data-workspace-panel="explorer"]';
const EXPLORER_RAIL_BUTTON = '[data-workspace-panel="explorer-rail"] button';

/**
 * When the explorer folds by itself for lack of room while focus is inside
 * it, the panel is hidden under the focus and the browser drops it on
 * `body`: the person who was moving through the tree with the keyboard
 * starts over from the top of the page. Focus goes to the explorer's rail
 * button instead, the one thing that stands where the explorer was.
 *
 * Only when focus is lost (on `body` or on the hidden panel): if it already
 * moved somewhere real, it stays there.
 */
export function useRailFocusOnFold(
    workspaceRef: RefObject<HTMLElement | null>,
    folded: boolean,
): void {
    const focusInExplorer = useRef(false);

    useEffect(() => {
        const root = workspaceRef.current;
        if (!root) return;
        const within = (target: EventTarget | null) =>
            target instanceof Element && target.closest(EXPLORER) !== null;
        const onFocusIn = (event: FocusEvent) => {
            focusInExplorer.current = within(event.target);
        };
        // Focus that leaves for another real element is no longer in the
        // explorer; leaving for nothing (the element was hidden under it, or
        // a click on bare page) is settled by the pointer listener and by
        // the check against `body` below.
        const onFocusOut = (event: FocusEvent) => {
            if (event.relatedTarget) focusInExplorer.current = within(event.relatedTarget);
        };
        const onPointerDown = (event: PointerEvent) => {
            focusInExplorer.current = within(event.target);
        };
        root.addEventListener("focusin", onFocusIn);
        root.addEventListener("focusout", onFocusOut);
        root.addEventListener("pointerdown", onPointerDown, true);
        return () => {
            root.removeEventListener("focusin", onFocusIn);
            root.removeEventListener("focusout", onFocusOut);
            root.removeEventListener("pointerdown", onPointerDown, true);
        };
    }, [workspaceRef]);

    useLayoutEffect(() => {
        if (!folded || !focusInExplorer.current) return;
        // Focus is lost when it is on `body`, or still on an element of the
        // panel just hidden (the browser only drops it at its next frame).
        const active = document.activeElement;
        if (active && active !== document.body && !active.closest(EXPLORER)) return;
        focusInExplorer.current = false;
        workspaceRef.current?.querySelector<HTMLElement>(EXPLORER_RAIL_BUTTON)?.focus();
    }, [folded, workspaceRef]);
}
