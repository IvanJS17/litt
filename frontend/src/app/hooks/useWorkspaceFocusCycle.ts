"use client";

import { type RefObject, useEffect, useRef } from "react";
import {
    focusStopOf,
    focusTargetOf,
    nextFocusStop,
    workspaceFocusStops,
    type WorkspaceFocusLayout,
} from "@/app/lib/workspaceFocusOrder";

/**
 * F6 / Shift+F6 move the keyboard between the workspace's panels in the order
 * they are drawn (`workspaceFocusStops`), so the way out of a panel that holds
 * the focus (the document editor) is always one key away.
 */
export function useWorkspaceFocusCycle(
    root: RefObject<HTMLElement | null>,
    layout: WorkspaceFocusLayout,
) {
    const latest = useRef(layout);
    useEffect(() => { latest.current = layout; });
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "F6" || event.altKey || event.ctrlKey || event.metaKey) return;
            const stops = workspaceFocusStops(latest.current);
            const current = focusStopOf(document.activeElement, root.current);
            const next = nextFocusStop(stops, current, event.shiftKey);
            const target = next && focusTargetOf(root.current, next);
            if (!target) return;
            event.preventDefault();
            target.focus();
        };
        // Capture: a panel's own key handling (the editor) must not be able to hold F6.
        document.addEventListener("keydown", onKeyDown, true);
        return () => document.removeEventListener("keydown", onKeyDown, true);
    }, [root]);
}
