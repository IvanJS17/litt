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

    it("shows only its icon below md when it has an icon and a label, keeping the label as its name", () => {
        render(
            <HeaderButtonUI>
                <svg aria-hidden="true" />
                Run
            </HeaderButtonUI>,
        );
        const button = screen.getByRole("button", { name: "Run" });
        expect(button).toHaveClass("w-7", "px-0", "md:w-auto", "md:px-3");
        expect(screen.getByText("Run")).toHaveClass("sr-only", "md:not-sr-only");
    });

    it("keeps a text-only button whole at every size", () => {
        render(<HeaderButtonUI>Cancel</HeaderButtonUI>);
        const button = screen.getByRole("button", { name: "Cancel" });
        expect(button).toHaveClass("px-3");
        expect(button).not.toHaveClass("w-7");
        expect(screen.getByText("Cancel")).toBe(button);
    });
});
