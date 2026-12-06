import { render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { floatingHeaderInset, useFloatingHeaderInset } from "./useFloatingHeaderInset";

describe("floatingHeaderInset", () => {
    const base = 76;
    it("keeps the base while the header is one row (it ends above it)", () => {
        expect(floatingHeaderInset({ base, headerBottom: 56, width: 390, breakpoint: 768 })).toBe(base);
    });
    it("starts the thread below a header that wrapped to two rows, so no message sits under the chip", () => {
        // Two rows at 390 px: the second ends at 106 px.
        expect(floatingHeaderInset({ base, headerBottom: 106.4, width: 390, breakpoint: 768 })).toBe(119);
    });
    it("ignores the header on a wide window", () => {
        expect(floatingHeaderInset({ base, headerBottom: 300, width: 1366, breakpoint: 768 })).toBe(base);
    });
});

function Probe({ onInset }: { onInset: (inset: number) => void }) {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    onInset(useFloatingHeaderInset(anchor, 76, 768));
    return (
        <div data-slot="mobile-header">
            <div ref={setAnchor} />
        </div>
    );
}

describe("useFloatingHeaderInset", () => {
    afterEach(() => vi.restoreAllMocks());
    it("reads the real bottom of the header the actions sit in", () => {
        vi.stubGlobal("innerWidth", 390);
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
            const bottom = this.getAttribute("data-slot") === "mobile-header" ? 106 : 0;
            return { bottom, top: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
        });
        const seen: number[] = [];
        render(<Probe onInset={(inset) => seen.push(inset)} />);
        expect(seen.at(-1)).toBe(118);
    });
});
