import { render, screen } from "@testing-library/react";
import { Plus } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TabPillButtonUI } from "@mike/ui";
import { TableToolbar } from "./TableToolbar";

describe("TableToolbar", () => {
    beforeEach(() => {
        vi.stubGlobal(
            "matchMedia",
            vi.fn().mockReturnValue({
                matches: true,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }),
        );
    });

    it("reduces left padding for icon actions on the right", () => {
        render(
            <TableToolbar
                items={[{ id: "all", label: "All" }]}
                active="all"
                actions={
                    <TabPillButtonUI>
                        <Plus aria-hidden="true" />
                        Folder
                    </TabPillButtonUI>
                }
            />,
        );

        const action = screen.getByRole("button", { name: "Folder" });
        expect(action).toHaveAttribute("data-slot", "tab-pill-button");
        expect(action.parentElement).toHaveClass(
            "[&_[data-slot=tab-pill-button]:not([data-icon-position=right]):has(svg)]:pl-2",
        );
    });

    it("does not horizontally clip the tab area", () => {
        render(
            <TableToolbar items={[{ id: "all", label: "All" }]} active="all" />,
        );

        expect(
            screen.getByRole("button", { name: "All" }).parentElement,
        ).not.toHaveClass("overflow-x-auto");
    });

    it("draws its pills, and those its actions render, plain", () => {
        render(
            <TableToolbar
                items={[{ id: "all", label: "All" }]}
                active="all"
                actions={<TabPillButtonUI>Filter</TabPillButtonUI>}
            />,
        );
        expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
            "data-surface",
            "plain",
        );
        expect(screen.getByRole("button", { name: "Filter" })).toHaveAttribute(
            "data-surface",
            "plain",
        );
    });

    it("lines its first pill up with the page title: 16px in, 24px from md up", () => {
        const { container } = render(
            <TableToolbar items={[{ id: "all", label: "All" }]} active="all" />,
        );
        expect(container.firstElementChild).toHaveClass("mx-4", "md:ml-6", "md:mr-5");
    });

    it("gives the phone's actions button no glass surface", () => {
        vi.stubGlobal(
            "matchMedia",
            vi.fn().mockReturnValue({
                matches: false,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }),
        );
        render(<TableToolbar actions={<button type="button">Add</button>} />);
        const button = screen.getByRole("button", { name: /actions/i });
        expect(button).not.toHaveClass("liquid-glass-subtle");
        expect(button).toHaveClass("liquid-glass-hover");
    });
});
