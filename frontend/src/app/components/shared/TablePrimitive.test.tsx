import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
    SkeletonCheckbox,
    TableFilters,
    TableHeaderRow,
    TableStickyCell,
    TableScrollArea,
    TablePrimaryCell,
    TableRow,
    markJoinedSelectedRows,
    rowActionSelectionIds,
    selectionAnchorAfterRowSelection,
    selectionRangeIds,
    selectedIdsAfterRangeClick,
    selectedIdsAfterShiftClick,
    tableTreeCellStyle,
} from "./TablePrimitive";

describe("table row actions", () => {
    it("targets the full selection when the context row is selected", () => {
        expect(rowActionSelectionIds("row-2", ["row-1", "row-2"])).toEqual([
            "row-1",
            "row-2",
        ]);
    });
    it("targets only an unselected context row", () => {
        expect(rowActionSelectionIds("row-3", ["row-1", "row-2"])).toEqual([
            "row-3",
        ]);
    });

    it("adds a shift-clicked row without clearing the selection", () => {
        expect(
            selectedIdsAfterShiftClick("row-3", ["row-1", "row-2"]),
        ).toEqual(["row-1", "row-2", "row-3"]);
        expect(
            selectedIdsAfterShiftClick("row-2", ["row-1", "row-2"]),
        ).toEqual(["row-1", "row-2"]);
    });

    it("adds the inclusive range between shift-clicked rows", () => {
        expect(
            selectedIdsAfterRangeClick(
                "row-4",
                ["row-1", "row-2", "row-3", "row-4"],
                ["row-1"],
                "row-2",
            ),
        ).toEqual(["row-1", "row-2", "row-3", "row-4"]);
        expect(
            selectedIdsAfterRangeClick(
                "row-2",
                ["row-1", "row-2"],
                [],
                null,
            ),
        ).toEqual(["row-2"]);
    });

    it("ranges across interleaved file and folder row keys", () => {
        expect(
            selectionRangeIds(
                [
                    "document:file-1",
                    "folder:folder-1",
                    "document:file-2",
                    "folder:folder-2",
                ],
                "folder:folder-1",
                "folder:folder-2",
            ),
        ).toEqual([
            "folder:folder-1",
            "document:file-2",
            "folder:folder-2",
        ]);
    });

    it("does not reuse a row as the shift anchor after it is deselected", () => {
        const rowKeys = [
            "document:row-1",
            "document:row-2",
            "document:row-3",
            "document:row-4",
            "document:row-5",
        ];
        let anchor = selectionAnchorAfterRowSelection(
            null,
            "document:row-1",
            ["document:row-1"],
            true,
        );

        anchor = selectionAnchorAfterRowSelection(
            anchor,
            "document:row-1",
            ["document:row-1"],
            false,
        );

        expect(anchor).toBeNull();
        expect(
            selectionRangeIds(rowKeys, anchor, "document:row-5"),
        ).toEqual(["document:row-5"]);
    });
});

describe("table filters", () => {
    it("marks the current option with the shared dropdown selected state", async () => {
        const user = userEvent.setup();
        render(
            <TableFilters
                label="Filter by file type"
                value="pdf"
                allLabel="All file types"
                options={[
                    { value: "pdf", label: "PDF" },
                    { value: "docx", label: "Word" },
                ]}
                onChange={vi.fn()}
            />,
        );

        await user.click(
            screen.getByRole("button", { name: "Filter by file type" }),
        );

        expect(screen.getByRole("menuitem", { name: "PDF" })).toHaveAttribute(
            "data-selected",
            "true",
        );
        expect(
            screen.getByRole("menuitem", { name: "All file types" }),
        ).not.toHaveAttribute("data-selected");
    });
});

describe("table skeletons", () => {
    it("uses the same geometry as a table checkbox", () => {
        const { container } = render(<SkeletonCheckbox />);

        expect(container.firstChild).toHaveClass(
            "mr-3",
            "h-2.5",
            "w-2.5",
            "shrink-0",
        );
    });
});

describe("table surface", () => {
    it("uses high-contrast text for header labels", () => {
        render(<TableHeaderRow>Header</TableHeaderRow>);

        expect(screen.getByText("Header")).toHaveClass("text-gray-700");
        expect(screen.getByText("Header")).not.toHaveClass(
            "backdrop-blur-xl",
        );
    });

    it("uses the table surface without a persistent liquid-glass class", () => {
        const { container } = render(
            <TableScrollArea>
                <div>Rows</div>
            </TableScrollArea>,
        );

        const surface = container.querySelector(".table-surface");
        expect(surface).not.toBeNull();
        expect(surface).not.toHaveClass("liquid-glass-subtle");
        expect(surface).not.toHaveClass("liquid-glass-flat");
        expect(surface).not.toHaveClass("tabular-review-table-surface");
    });

    it("marks tabular review surfaces so their grid border is preserved", () => {
        const { container } = render(
            <TableScrollArea preserveGridBorder>
                <div>Rows</div>
            </TableScrollArea>,
        );

        expect(container.querySelector(".table-surface")).toHaveClass(
            "tabular-review-table-surface",
        );
    });

    it("renders viewport overlays outside the scrolling content", () => {
        render(
            <TableScrollArea
                viewportOverlay={<div data-testid="viewport-overlay" />}
            >
                <div>Rows</div>
            </TableScrollArea>,
        );

        const rows = screen.getByText("Rows");
        const scrollViewport = rows.parentElement;
        const overlay = screen.getByTestId("viewport-overlay");

        expect(scrollViewport).toHaveClass("overflow-auto");
        expect(scrollViewport).not.toContainElement(overlay);
        expect(overlay.parentElement).toBe(scrollViewport?.parentElement);
        expect(overlay.parentElement).toHaveClass("relative");
    });

    it("keeps the sticky header and rows in the same scroll viewport", () => {
        render(
            <TableScrollArea header={<div>Header</div>}>
                <div>Rows</div>
            </TableScrollArea>,
        );

        const rows = screen.getByText("Rows");
        const header = screen.getByText("Header");
        const scrollViewport = rows.parentElement;

        expect(scrollViewport).toHaveClass("overflow-auto");
        expect(scrollViewport).toContainElement(header);
        expect(header.parentElement).toHaveClass(
            "table-sticky-header",
            "sticky",
            "top-0",
            "w-max",
            "min-w-full",
        );
    });

    it("marks sticky columns for an opaque app-background fallback", () => {
        render(<TableStickyCell>Sticky</TableStickyCell>);

        expect(screen.getByText("Sticky")).toHaveClass("table-sticky-cell");
    });

    it("marks sticky header cells with the first-column surface", () => {
        render(<TableStickyCell header>Header</TableStickyCell>);

        expect(screen.getByText("Header")).toHaveClass("table-sticky-cell");
    });
});

describe("table horizontal overflow hint", () => {
    // jsdom has no layout: give the viewport the sizes a browser would.
    function sizeViewport(
        viewport: HTMLElement,
        { scrollWidth, clientWidth }: { scrollWidth: number; clientWidth: number },
    ) {
        Object.defineProperty(viewport, "scrollWidth", { configurable: true, value: scrollWidth });
        Object.defineProperty(viewport, "clientWidth", { configurable: true, value: clientWidth });
    }

    function renderTable() {
        const onScroll = vi.fn();
        const scrollRef = { current: null as HTMLDivElement | null };
        render(
            <TableScrollArea scrollRef={scrollRef} onScroll={onScroll}>
                <div>Rows</div>
            </TableScrollArea>,
        );
        const viewport = screen.getByText("Rows").parentElement as HTMLElement;
        const hint = viewport.parentElement?.querySelector(
            '[data-scroll-hint="end"]',
        ) as HTMLElement;
        return { viewport, hint, onScroll, scrollRef };
    }

    it("is a size container, so columns can size from the table's width", () => {
        const { viewport } = renderTable();
        expect(viewport).toHaveClass("@container");
    });

    it("fades the right edge while columns are hidden past it", () => {
        const { viewport, hint, onScroll, scrollRef } = renderTable();
        expect(scrollRef.current).toBe(viewport);
        expect(hint).toHaveAttribute("aria-hidden", "true");
        expect(hint).toHaveClass("pointer-events-none", "opacity-0");

        sizeViewport(viewport, { scrollWidth: 1200, clientWidth: 800 });
        fireEvent.scroll(viewport);
        expect(hint).toHaveClass("opacity-100");
        expect(onScroll).toHaveBeenCalledTimes(1);
        expect(viewport).not.toHaveAttribute("data-scrolled-x");

        // Scrolled to the far right: nothing left to hint at, and the
        // pinned column is marked so it can cast its edge.
        viewport.scrollLeft = 400;
        fireEvent.scroll(viewport);
        expect(hint).toHaveClass("opacity-0");
        expect(viewport).toHaveAttribute("data-scrolled-x", "true");
    });

    it("stops short of the vertical scrollbar instead of tinting it", () => {
        const { viewport, hint } = renderTable();
        expect(hint.style.right).toBe("0px");

        Object.defineProperty(viewport, "offsetWidth", { configurable: true, value: 815 });
        sizeViewport(viewport, { scrollWidth: 1200, clientWidth: 800 });
        fireEvent.scroll(viewport);
        expect(hint.style.right).toBe("15px");
    });

    it("shows no hint when every column fits", () => {
        const { viewport, hint } = renderTable();
        sizeViewport(viewport, { scrollWidth: 800, clientWidth: 800 });
        fireEvent.scroll(viewport);
        expect(hint).toHaveClass("opacity-0");
    });
});

describe("table tree indentation", () => {
    it("centers each child checkbox beneath its parent chevron", () => {
        expect(tableTreeCellStyle(1)).toEqual({ paddingLeft: 37 });
        expect(tableTreeCellStyle(2)).toEqual({ paddingLeft: 62 });
    });

    it("applies tree indentation to primary cells", () => {
        render(
            <TablePrimaryCell
                label="Nested workflow"
                selected={false}
                onSelectionChange={vi.fn()}
                style={tableTreeCellStyle(1)}
            />,
        );

        expect(
            screen.getByRole("checkbox", {
                name: "Select Nested workflow",
            }).parentElement?.parentElement,
        ).toHaveStyle({ paddingLeft: "37px" });
    });
});

describe("clickable table rows", () => {
    // A row is a click shortcut for opening its item, not a control of its
    // own: it already contains a real checkbox and a real row-actions button.
    // Giving the row role="button" + tabIndex would add a third tab stop per
    // row (90 on a 30-row page), announce the whole row as one unnamed button
    // nesting those two controls, and make Space open the row instead of
    // paging the list. Live A/B: .claude/pr295-evidence/fr-02-row-tabstops-pr.log.
    it("leaves a clickable row out of the tab order and the a11y tree", async () => {
        const onClick = vi.fn();
        render(
            <TableRow onClick={onClick} data-testid="row">
                <TablePrimaryCell
                    label="Lease agreement"
                    selected={false}
                    onSelectionChange={vi.fn()}
                />
            </TableRow>,
        );

        const row = screen.getByTestId("row");
        expect(row).not.toHaveAttribute("role");
        expect(row).not.toHaveAttribute("tabindex");
        expect(screen.queryByRole("button")).not.toBeInTheDocument();

        // The click target itself is untouched.
        await userEvent.click(row);
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});

describe("joined selected rows", () => {
    function row(top: number, selected: boolean, height = 40) {
        const element = document.createElement("div");
        element.dataset.slot = "table-row";
        if (selected) element.dataset.selected = "true";
        element.getBoundingClientRect = () =>
            ({ top, bottom: top + height, height }) as DOMRect;
        return element;
    }

    it("joins selected rows that touch, and leaves the outer corners alone", () => {
        const root = document.createElement("div");
        const [a, b, c, d] = [row(0, true), row(40, true), row(80, true), row(120, false)];
        root.append(a, b, c, d);
        markJoinedSelectedRows(root);
        expect(a).not.toHaveAttribute("data-joined-above");
        expect(a).toHaveAttribute("data-joined-below");
        expect(b).toHaveAttribute("data-joined-above");
        expect(b).toHaveAttribute("data-joined-below");
        expect(c).toHaveAttribute("data-joined-above");
        expect(c).not.toHaveAttribute("data-joined-below");
        expect(d).not.toHaveAttribute("data-joined-above");
    });

    it("keeps the corners of selected rows with something between them", () => {
        const root = document.createElement("div");
        const [a, b] = [row(0, true), row(100, true)];
        root.append(a, b);
        markJoinedSelectedRows(root);
        expect(a).not.toHaveAttribute("data-joined-below");
        expect(b).not.toHaveAttribute("data-joined-above");
    });

    it("joins rows in the order they are shown, not the document's", () => {
        const root = document.createElement("div");
        // Document order A, Z, M; drawn A (0), M (40), Z (80).
        const [a, z, m] = [row(0, true), row(80, true), row(40, true)];
        root.append(a, z, m);
        markJoinedSelectedRows(root);
        expect(m).toHaveAttribute("data-joined-above");
        expect(m).toHaveAttribute("data-joined-below");
        expect(z).toHaveAttribute("data-joined-above");
        expect(a).toHaveAttribute("data-joined-below");
    });

    it("clears a join when the selection changes, and marks the rows of a table", () => {
        const root = document.createElement("div");
        const [a, b] = [row(0, true), row(40, true)];
        root.append(a, b);
        markJoinedSelectedRows(root);
        b.removeAttribute("data-selected");
        markJoinedSelectedRows(root);
        expect(a).not.toHaveAttribute("data-joined-below");
        expect(b).not.toHaveAttribute("data-joined-above");
    });

    it("gives a TableRow its slot and selected state, and a table the one 24px alignment", () => {
        const { container } = render(
            <TableScrollArea>
                <TableRow selected>cells</TableRow>
            </TableScrollArea>,
        );
        const tableRow = container.querySelector('[data-slot="table-row"]')!;
        expect(tableRow).toHaveAttribute("data-selected", "true");
        expect(tableRow).toHaveClass("h-10");
        expect(container.firstElementChild).toHaveClass("mx-[3px]", "md:mx-[11px]");
    });

    it("aligns a table with drawn grid lines with the header", () => {
        const { container } = render(
            <TableScrollArea preserveGridBorder>
                <div>Rows</div>
            </TableScrollArea>,
        );
        expect(container.firstElementChild).toHaveClass(
            "mx-4",
            "rounded-2xl",
            "md:ml-6",
            "md:mr-5",
        );
    });
});
