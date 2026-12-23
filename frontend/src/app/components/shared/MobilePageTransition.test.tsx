import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/projects";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/app/hooks/useIsPhone", () => ({ useIsPhone: () => true }));

const seen: string[] = [];
vi.mock("react", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react")>();
    return {
        ...actual,
        ViewTransition: ({ update, children }: { update: string; children: React.ReactNode }) => {
            seen.push(update);
            return children;
        },
    };
});

import { MobilePageTransition } from "./MobilePageTransition";

describe("MobilePageTransition", () => {
    beforeEach(() => {
        seen.length = 0;
        pathname = "/projects";
    });

    it("carries the push into the commit that changes the page, then lets go", async () => {
        const { rerender } = render(<MobilePageTransition>page</MobilePageTransition>);
        expect(seen.at(-1)).toBe("none");

        pathname = "/projects/p1";
        rerender(<MobilePageTransition>page</MobilePageTransition>);
        expect(seen).toContain("nav-forward");

        // The next frame: a menu or a filter on this page does not slide it.
        await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
        expect(seen.at(-1)).toBe("none");
    });
});
