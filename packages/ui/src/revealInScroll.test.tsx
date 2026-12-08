import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { REVEAL_CLEARANCE_CLASS, revealInScroll, useRevealInScroll } from "./revealInScroll";

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function Probe({ when }: { when: unknown }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useRevealInScroll(ref, when);
  return <p ref={ref}>nuevo</p>;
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

  it("clears the sticky footer of a card with the same margin the field uses", () => {
    expect(REVEAL_CLEARANCE_CLASS).toBe("scroll-mb-24");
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
    rerender(<Probe when={false} />);
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});
