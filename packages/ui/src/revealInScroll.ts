"use client";

import { useEffect, type RefObject } from "react";

/**
 * What appears in answer to a click inside a card that scrolls on its own (a
 * hint, a refusal, a «preparing…» line) must be in view when it appears. The
 * cards of training keep their actions in a footer that sticks to the bottom
 * of that scroll, and that footer is as tall as its buttons wrap (two rows on a
 * phone): `revealInScroll` / `useRevealInScroll` scroll to the element and keep
 * it above that footer, whatever its height. One helper for every such case, so
 * none is left under the footer.
 */
export const REVEAL_CLEARANCE_PX = 8;

/**
 * Scrolls the nearest scroll containers just enough to show `element` (nothing
 * if it is already in view). With `above`, the element is also kept clear of
 * that sticky footer: the margin is the footer's own height at this moment.
 */
export function revealInScroll(
  element: HTMLElement | null | undefined,
  above?: Element | null,
  options?: { keepStart?: boolean },
): void {
  if (!element) return;
  let footer = 0;
  if (above) {
    footer = Math.ceil(above.getBoundingClientRect().height);
    element.style.scrollMarginBottom = `${footer + REVEAL_CLEARANCE_PX}px`;
  }
  // An element taller than the room above the footer (a long hint) is read
  // from its first line: `nearest` would align its END and cut the start off.
  if (options?.keepStart && element.getBoundingClientRect().height > roomOf(element) - footer - REVEAL_CLEARANCE_PX) {
    element.style.scrollMarginTop = "0px";
    element.scrollIntoView?.({ block: "start" });
    return;
  }
  element.scrollIntoView?.({ block: "nearest" });
}

/** The height of the nearest ancestor that scrolls by itself (the window when none does). */
function roomOf(element: HTMLElement): number {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node.clientHeight;
  }
  return typeof window === "undefined" ? Number.POSITIVE_INFINITY : window.innerHeight;
}

/** Reveals `ref` (above `aboveRef`, a sticky footer) whenever `when` becomes truthy or changes; a falsy `when` is the thing not being there. */
export function useRevealInScroll(
  ref: RefObject<HTMLElement | null>,
  when: unknown,
  aboveRef?: RefObject<Element | null>,
  options?: { keepStart?: boolean },
): void {
  useEffect(() => {
    if (when) revealInScroll(ref.current, aboveRef?.current, options);
    // The refs are stable; only the trigger decides.
  }, [when]);
}
