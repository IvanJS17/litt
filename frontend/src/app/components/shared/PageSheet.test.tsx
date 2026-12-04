import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader } from "./PageHeader";
import { PageSheet, usePageSurface } from "./PageSheet";
import { TableScrollArea } from "./TablePrimitive";

function Surface() {
    return <p>{usePageSurface() ?? "none"}</p>;
}

describe("PageSheet", () => {
    it("is the hoja from md up: the flat material, inset 12px, rounded, the content under its border", () => {
        const { container } = render(
            <PageSheet>
                <p>inside</p>
            </PageSheet>,
        );
        const sheet = container.firstElementChild!;
        expect(sheet).toHaveAttribute("data-slot", "page-sheet");
        expect(sheet).toHaveClass(
            "liquid-glass-flat",
            "md:my-3",
            "md:mr-3",
            "md:rounded-2xl",
            "overflow-hidden",
        );
        expect(sheet).not.toHaveClass("liquid-glass-float");
        expect(screen.getByText("inside").parentElement).toHaveClass("-ml-px");
    });

    it("tells what is inside that it sits on a sheet, and nothing outside", () => {
        render(
            <>
                <Surface />
                <PageSheet>
                    <Surface />
                </PageSheet>
            </>,
        );
        expect(screen.getAllByText(/none|sheet/).map((node) => node.textContent)).toEqual([
            "none",
            "sheet",
        ]);
    });

    it("drops the pill of a header's buttons on the sheet, and keeps it elsewhere", () => {
        const actions = [{ icon: <span>i</span>, title: "Share", iconOnly: true }];
        const { container } = render(
            <>
                <PageHeader actions={actions}>
                    <h1>Open</h1>
                </PageHeader>
                <PageSheet>
                    <PageHeader actions={actions}>
                        <h1>Sheet</h1>
                    </PageHeader>
                </PageSheet>
            </>,
        );
        const groups = container.querySelectorAll("[data-surface]");
        expect(groups[0]).toHaveAttribute("data-surface", "pill");
        expect(groups[0]).toHaveClass("bg-surface-sheet", "shadow-elev-sheet");
        expect(groups[1]).toHaveAttribute("data-surface", "plain");
        expect(groups[1]).toHaveClass("bg-transparent", "shadow-none", "px-0");
    });

    it("runs a grid table to the sheet's edges, and lines it up with the header off the sheet", () => {
        const { container } = render(
            <>
                <TableScrollArea preserveGridBorder>
                    <div>off</div>
                </TableScrollArea>
                <PageSheet>
                    <TableScrollArea preserveGridBorder>
                        <div>on</div>
                    </TableScrollArea>
                </PageSheet>
            </>,
        );
        const [off, on] = Array.from(container.querySelectorAll(".tabular-review-table-surface")).map(
            (surface) => surface.parentElement!,
        );
        expect(off).toHaveClass("md:ml-6", "md:mr-5");
        expect(on).toHaveClass("md:mx-0", "md:rounded-none");
        expect(on).not.toHaveClass("md:ml-6");
    });
});
