import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TabPillButtonUI, TabPillSurfaceContext } from "./TabPillButtonUI";

describe("TabPillButtonUI", () => {
    it("defaults to type=button", () => {
        render(<TabPillButtonUI>All</TabPillButtonUI>);
        expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
            "type",
            "button",
        );
    });

    it("reports its selected state to assistive tech", () => {
        render(<TabPillButtonUI active>Mine</TabPillButtonUI>);
        const button = screen.getByRole("button", { name: "Mine" });
        expect(button).toHaveAttribute(
            "aria-pressed",
            "true",
        );
        // Active: a tinta tint with tinta text, no white fill.
        expect(button).toHaveClass("bg-interactive-soft-strong", "text-gray-900");
        expect(button).not.toHaveClass("bg-white", "border-white/80", "ring-1");
        expect(button).not.toHaveClass("liquid-glass-selected");
    });

    it("uses the flat material inside a flat panel, marking the active tab by its text", () => {
        render(
            <>
                <TabPillButtonUI surface="flat" active>
                    Overview
                </TabPillButtonUI>
                <TabPillButtonUI surface="flat" active={false}>
                    Positions
                </TabPillButtonUI>
            </>,
        );
        const active = screen.getByRole("button", { name: "Overview" });
        expect(active).toHaveClass("liquid-glass-flat", "text-gray-900");
        expect(active).not.toHaveClass(
            "ring-gray-900/15",
            "liquid-glass-selected",
            "bg-white",
        );
        expect(screen.getByRole("button", { name: "Positions" })).toHaveClass(
            "liquid-glass-flat",
            "liquid-glass-hover",
        );
    });

    it("omits aria-pressed when the button is not a toggle", () => {
        render(<TabPillButtonUI>Neutral</TabPillButtonUI>);
        const button = screen.getByRole("button", { name: "Neutral" });
        expect(button).not.toHaveAttribute("aria-pressed");
        expect(button).toHaveClass("liquid-glass-hover");
    });

    it("rests as an outline on the page: transparent, with a hairline ring", () => {
        render(<TabPillButtonUI>Filter</TabPillButtonUI>);
        const button = screen.getByRole("button", { name: "Filter" });
        expect(button).toHaveClass("bg-transparent", "ring-1", "ring-gray-900/15");
        expect(button).not.toHaveClass("liquid-glass-subtle", "bg-white");
    });

    it("has a visible keyboard focus ring", () => {
        render(<TabPillButtonUI active>Mine</TabPillButtonUI>);
        expect(screen.getByRole("button", { name: "Mine" })).toHaveClass(
            "bg-interactive-soft-strong",
            "focus-visible:ring-2",
        );
    });

    it("draws the plain surface as text: no outline, tinta on hover, stronger tinta when active", () => {
        render(
            <>
                <TabPillButtonUI surface="plain">Rest</TabPillButtonUI>
                <TabPillButtonUI surface="plain" active>
                    On
                </TabPillButtonUI>
            </>,
        );
        const rest = screen.getByRole("button", { name: "Rest" });
        expect(rest).toHaveClass(
            "bg-transparent",
            "text-gray-500",
            "hover:bg-interactive-soft",
            "hover:text-gray-900",
        );
        expect(rest).not.toHaveClass("ring-1", "liquid-glass-hover");
        const on = screen.getByRole("button", { name: "On" });
        expect(on).toHaveClass("bg-interactive-soft-strong", "text-gray-900");
        expect(on).toHaveAttribute("aria-pressed", "true");
        expect(on).toHaveClass("focus-visible:ring-2", "focus-visible:ring-focus");
    });

    it("takes its surface from the context unless it names its own", () => {
        render(
            <TabPillSurfaceContext.Provider value="plain">
                <TabPillButtonUI>Inherits</TabPillButtonUI>
                <TabPillButtonUI surface="subtle">Own</TabPillButtonUI>
            </TabPillSurfaceContext.Provider>,
        );
        expect(screen.getByRole("button", { name: "Inherits" })).toHaveAttribute(
            "data-surface",
            "plain",
        );
        expect(screen.getByRole("button", { name: "Own" })).toHaveClass("ring-1");
    });
});
