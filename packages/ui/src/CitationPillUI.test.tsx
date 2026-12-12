import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CitationPillUI } from "./CitationPillUI";

describe("CitationPillUI", () => {
    it("uses the neutral citation style and defaults to a non-submit button", () => {
        render(<CitationPillUI aria-label="Citation 3">3</CitationPillUI>);

        expect(screen.getByRole("button", { name: "Citation 3" })).toHaveClass(
            "bg-gray-200/80",
            "text-gray-800",
        );
        expect(screen.getByRole("button", { name: "Citation 3" })).not.toHaveClass(
            "liquid-glass-flat",
        );
        expect(screen.getByRole("button", { name: "Citation 3" })).toHaveAttribute(
            "type",
            "button",
        );
    });

    it("exposes its active state for styling and accessibility", () => {
        const { rerender } = render(
            <CitationPillUI active aria-label="Citation 4">
                4
            </CitationPillUI>,
        );

        const pill = screen.getByRole("button", { name: "Citation 4" });
        expect(pill).toHaveAttribute("aria-pressed", "true");
        expect(pill).toHaveAttribute("aria-current", "true");
        expect(pill).toHaveAttribute("data-active", "true");
        expect(pill).toHaveClass(
            "!bg-interactive-soft-strong",
            "!text-interactive",
            "dark:!bg-interactive-soft-strong",
            "dark:!text-white",
        );
        rerender(<CitationPillUI aria-label="Citation 4">4</CitationPillUI>);
        expect(pill).toHaveAttribute("aria-pressed", "false");
        expect(pill).not.toHaveAttribute("aria-current");
        expect(pill).not.toHaveClass("!bg-interactive-soft-strong");
    });

    it("is 16 px inline and at least 24 x 24 when it stands alone", () => {
        render(
            <>
                <CitationPillUI aria-label="Inline">1</CitationPillUI>
                <CitationPillUI size="target" aria-label="Target">2</CitationPillUI>
            </>,
        );
        expect(screen.getByRole("button", { name: "Inline" })).toHaveClass("h-4", "w-4");
        const target = screen.getByRole("button", { name: "Target" });
        expect(target).toHaveClass("h-6", "w-6");
        expect(target).not.toHaveClass("h-4");
    });
});
