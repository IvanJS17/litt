import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
    HeaderButtonUI,
    HeaderButtonsUI,
} from "./HeaderButtonsUI";

describe("HeaderButtonsUI", () => {
    it("renders the shared action group and icon button styling", () => {
        render(
            <HeaderButtonsUI data-testid="actions">
                <HeaderButtonUI iconOnly aria-label="New chat">
                    +
                </HeaderButtonUI>
            </HeaderButtonsUI>,
        );

        expect(screen.getByTestId("actions")).toHaveClass(
            "rounded-full",
            "bg-surface-sheet",
            "shadow-elev-sheet",
        );
        expect(screen.getByRole("button", { name: "New chat" })).toHaveClass(
            "h-7",
            "w-7",
            "rounded-full",
            "liquid-glass-hover",
            "liquid-glass-pressed",
        );
    });

    it("drops its pill on request, for a header that already sits on a hoja", () => {
        render(<HeaderButtonsUI data-testid="actions" surface="plain" />);
        const group = screen.getByTestId("actions");
        expect(group).toHaveClass("bg-transparent", "shadow-none", "px-0");
        expect(group).not.toHaveClass("bg-surface-sheet", "shadow-elev-sheet");
    });
});
