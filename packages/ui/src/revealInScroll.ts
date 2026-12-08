"use client";

import { useEffect, type RefObject } from "react";

/**
 * What appears in answer to a click inside a card that scrolls on its own (a
 * hint, a refusal, a «preparing…» line) must be in view when it appears. The
 * cards of training keep their actions in a footer that sticks to the bottom
 * of that scroll, so whatever lands above it needs room: this class on the
 * element clears the footer, `revealInScroll` / `useRevealInScroll` scroll to it.
 * One helper for every such case, so none is left under the footer.
 */
export const REVEAL_CLEARANCE_CLASS = "scroll-mb-24";

/** Scrolls the nearest scroll containers just enough to show `element` (nothing if it is already in view). */
export function revealInScroll(element: Element | null | undefined): void {
  element?.scrollIntoView?.({ block: "nearest" });
}

/** Reveals `ref` whenever `when` becomes truthy or changes; a falsy `when` is the thing not being there. */
export function useRevealInScroll(ref: RefObject<Element | null>, when: unknown): void {
  useEffect(() => {
    if (when) revealInScroll(ref.current);
    // `ref` is stable; only the trigger decides.
  }, [when]);
}
