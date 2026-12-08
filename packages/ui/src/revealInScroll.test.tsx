import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { REVEAL_CLEARANCE_PX, revealInScroll, useRevealInScroll } from "./revealInScroll";

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function Probe({ when }: { when: unknown }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  useRevealInScroll(ref, when, footer);
  return (
    <>
      <p ref={ref}>nuevo</p>
      <div ref={footer}>pie</div>
    </>
  );
}

describe("revealInScroll", () => {
  it("brings an element into the nearest scroll, and tolerates none or a host without scrollIntoView", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    revealInScroll(document.createElement("div"));
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    expect(() => revealInScroll(null)).not.toThrow();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    expect(() => revealInScroll(document.createElement("div"))).not.toThrow();
  });

  it("keeps the element clear of a sticky footer, as tall as it is now (a footer that wraps is taller)", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const footer = document.createElement("div");
    const target = document.createElement("p");
    footer.getBoundingClientRect = () => ({ height: 125.4 }) as DOMRect;
    revealInScroll(target, footer);
    expect(target.style.scrollMarginBottom).toBe(`${126 + REVEAL_CLEARANCE_PX}px`);
    footer.getBoundingClientRect = () => ({ height: 72 }) as DOMRect;
    revealInScroll(target, footer);
    expect(target.style.scrollMarginBottom).toBe(`${72 + REVEAL_CLEARANCE_PX}px`);
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("reveals when its trigger turns on or changes, never for a falsy trigger", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<Probe when={0} />);
    expect(scroll).not.toHaveBeenCalled();
    rerender(<Probe when={1} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(screen.getByText("nuevo"));
    rerender(<Probe when={1} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender(<Probe when={2} />);
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(screen.getByText("nuevo").style.scrollMarginBottom).toBe(`${REVEAL_CLEARANCE_PX}px`);
    rerender(<Probe when={false} />);
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});
