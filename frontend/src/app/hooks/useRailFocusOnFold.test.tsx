import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { useRailFocusOnFold } from "./useRailFocusOnFold";

function Workspace({ folded }: { folded: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    useRailFocusOnFold(ref, folded);
    return (
        <div ref={ref}>
            <div data-workspace-panel="explorer" hidden={folded}>
                <button type="button">Row</button>
            </div>
            {folded && (
                <div data-workspace-panel="explorer-rail">
                    <button type="button">Open explorer</button>
                </div>
            )}
            <button type="button">Chat</button>
        </div>
    );
}

describe("useRailFocusOnFold", () => {
    it("moves focus from the explorer to its rail button when the explorer folds by itself", async () => {
        const view = render(<Workspace folded={false} />);
        await userEvent.click(screen.getByRole("button", { name: "Row" }));
        expect(screen.getByRole("button", { name: "Row" })).toHaveFocus();

        view.rerender(<Workspace folded />);
        expect(screen.getByRole("button", { name: "Open explorer" })).toHaveFocus();
    });

    it("leaves focus alone when it was not in the explorer", async () => {
        const view = render(<Workspace folded={false} />);
        await userEvent.click(screen.getByRole("button", { name: "Chat" }));
        view.rerender(<Workspace folded />);
        expect(screen.getByRole("button", { name: "Chat" })).toHaveFocus();
    });

    it("does not take focus after the person moved on to bare page", async () => {
        const view = render(<Workspace folded={false} />);
        await userEvent.click(screen.getByRole("button", { name: "Row" }));
        // A click on the empty workspace: focus falls to body, not the explorer.
        await userEvent.pointer({ keys: "[MouseLeft]", target: view.container.firstElementChild! });
        (document.activeElement as HTMLElement | null)?.blur();
        view.rerender(<Workspace folded />);
        expect(document.body).toHaveFocus();
    });
});
