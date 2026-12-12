import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dropdown, DropdownContent, DropdownTrigger, ToastViewportUI, clearToasts } from "@mike/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RowActionMenuItems, RowActions } from "./RowActions";

describe("RowActions", () => {
    beforeEach(() => clearToasts());
    afterEach(() => clearToasts());

    it("still closes ordinary add actions without progress feedback", async () => {
        const user = userEvent.setup();
        const onAdd = vi.fn();
        render(<RowActions onAdd={onAdd} addLabel="Import" />);
        await user.click(screen.getByRole("button", { name: "Open row actions" }));
        await user.click(screen.getByRole("menuitem", { name: "Import" }));
        expect(onAdd).toHaveBeenCalledOnce();
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("offers «Allow for the client» or «Remove from the client» only when the row has the action", async () => {
        const user = userEvent.setup();
        const onClientLibrary = vi.fn();
        const { rerender } = render(<RowActions onClientLibrary={onClientLibrary} />);
        await user.click(screen.getByRole("button", { name: "Open row actions" }));
        await user.click(screen.getByRole("menuitem", { name: "Allow for the client" }));
        expect(onClientLibrary).toHaveBeenCalledOnce();

        rerender(<RowActions onClientLibrary={onClientLibrary} clientLibraryMarked />);
        await user.click(screen.getByRole("button", { name: "Open row actions" }));
        expect(screen.getByRole("menuitem", { name: "Remove from the client" })).toBeVisible();
        expect(screen.queryByRole("menuitem", { name: "Allow for the client" })).not.toBeInTheDocument();
        await user.keyboard("{Escape}");

        rerender(<RowActions onView={vi.fn()} />);
        await user.click(screen.getByRole("button", { name: "Open row actions" }));
        expect(screen.queryByRole("menuitem", { name: /the client/ })).not.toBeInTheDocument();
    });

    it("offers and runs the view action from the row button menu", async () => {
        const user = userEvent.setup();
        const onView = vi.fn();
        render(<RowActions onView={onView} onDelete={vi.fn()} />);

        await user.click(
            screen.getByRole("button", { name: "Open row actions" }),
        );
        await user.click(screen.getByRole("menuitem", { name: "View" }));

        expect(onView).toHaveBeenCalledOnce();
        expect(
            screen.queryByRole("menuitem", { name: "View" }),
        ).not.toBeInTheDocument();
    });

    it("supports a concise edit label", async () => {
        const user = userEvent.setup();
        render(<RowActions onEditDetails={vi.fn()} editDetailsLabel="Edit" />);

        await user.click(
            screen.getByRole("button", { name: "Open row actions" }),
        );

        expect(screen.getByRole("menuitem", { name: "Edit" })).toBeVisible();
        expect(
            screen.queryByRole("menuitem", { name: "Edit details" }),
        ).not.toBeInTheDocument();
    });

    it("shows a held draft's download, convert and compare disabled, with the reason", async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        render(<RowActions onView={onSelect} heldActions={{ convert: true, compare: true }} />);

        await user.click(screen.getByRole("button", { name: "Open row actions" }));

        for (const name of ["Download", "Convert…", "Compare with…"]) {
            const item = screen.getByRole("menuitem", { name });
            expect(item).toHaveAttribute("aria-disabled", "true");
            expect(item).toHaveAccessibleDescription("Needs your mentor's approval");
            expect(item).toHaveAttribute("title", "Needs your mentor's approval");
        }
        // The reason is on screen too, for touch, where a tooltip never shows.
        expect(screen.getAllByText("Needs your mentor's approval").some((node) => node.tagName === "P")).toBe(true);
        await user.click(screen.getByRole("menuitem", { name: "Download" }));
        expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("omits convert and compare for a held file that has none", async () => {
        const user = userEvent.setup();
        render(<RowActions heldActions={{ convert: false, compare: false }} />);
        await user.click(screen.getByRole("button", { name: "Open row actions" }));
        expect(screen.getByRole("menuitem", { name: "Download" })).toHaveAttribute("aria-disabled", "true");
        expect(screen.queryByRole("menuitem", { name: "Convert…" })).toBeNull();
        expect(screen.queryByRole("menuitem", { name: "Compare with…" })).toBeNull();
    });

    it("offers and runs a deselect-rows action", async () => {
        const user = userEvent.setup();
        const onDeselect = vi.fn();
        render(<RowActions onDeselect={onDeselect} />);

        await user.click(
            screen.getByRole("button", { name: "Open row actions" }),
        );
        await user.click(screen.getByRole("menuitem", { name: "Deselect rows" }));

        expect(onDeselect).toHaveBeenCalledOnce();
        expect(
            screen.queryByRole("menuitem", { name: "Deselect rows" }),
        ).not.toBeInTheDocument();
    });
});

// The folder context menu offered "New subfolder" to every reader, and the
// handler behind it opened the name field with no gate of its own — so a
// viewer typed a folder name before the server's refusal arrived. It is shown
// disabled instead, the way Delete already was.
describe("RowActionMenuItems New subfolder", () => {
    // The items are dropdown items, so they render inside an open menu.
    function renderItems(props: Parameters<typeof RowActionMenuItems>[0]) {
        render(
            <Dropdown open>
                <DropdownTrigger>Menu</DropdownTrigger>
                <DropdownContent>
                    <RowActionMenuItems {...props} />
                </DropdownContent>
            </Dropdown>,
        );
    }

    it("is disabled and inert when the caller cannot organize folders", () => {
        const onNewSubfolder = vi.fn();
        renderItems({
            onClose: vi.fn(),
            onNewSubfolder,
            newSubfolderDisabled: true,
        });

        const item = screen.getByRole("menuitem", { name: "New subfolder" });
        expect(item).toHaveAttribute("aria-disabled", "true");

        fireEvent.click(item);
        expect(onNewSubfolder).not.toHaveBeenCalled();
    });

    it("stays live for an editor", () => {
        const onNewSubfolder = vi.fn();
        const onClose = vi.fn();
        renderItems({ onClose, onNewSubfolder });

        const item = screen.getByRole("menuitem", { name: "New subfolder" });
        expect(item).not.toHaveAttribute("aria-disabled");

        fireEvent.click(item);
        expect(onNewSubfolder).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

// A disabled action that does not say why looks like a bug: the click does
// nothing (audit F4, «Mover a la papelera» on a colleague's document). The reason is
// the item's title, its accessible description and a visible line.
describe("RowActionMenuItems disabled actions say why", () => {
    function renderItems(props: Parameters<typeof RowActionMenuItems>[0]) {
        render(
            <Dropdown open>
                <DropdownTrigger>Menu</DropdownTrigger>
                <DropdownContent>
                    <RowActionMenuItems {...props} />
                </DropdownContent>
            </Dropdown>,
        );
    }
    const REASON = "Only the person who uploaded this document can move it to the trash.";

    it("gives a disabled delete its reason as title, description and visible line", () => {
        renderItems({ onClose: vi.fn(), onDelete: vi.fn(), deleteLabel: "Move to the trash", deleteDisabled: true, deleteDisabledReason: REASON });
        const item = screen.getByRole("menuitem", { name: "Move to the trash" });
        expect(item).toHaveAttribute("aria-disabled", "true");
        expect(item).toHaveAttribute("title", REASON);
        expect(item).toHaveAccessibleDescription(REASON);
        expect(screen.getByText(REASON)).toBeVisible();
    });

    it("says nothing when the action is enabled, even if a reason is passed", () => {
        renderItems({ onClose: vi.fn(), onDelete: vi.fn(), deleteLabel: "Move to the trash", deleteDisabledReason: REASON });
        const item = screen.getByRole("menuitem", { name: "Move to the trash" });
        expect(item).not.toHaveAttribute("title");
        expect(screen.queryByText(REASON)).toBeNull();
    });

    it("does the same for a disabled new subfolder (one rule for the class)", () => {
        renderItems({ onClose: vi.fn(), onNewSubfolder: vi.fn(), newSubfolderDisabled: true, newSubfolderDisabledReason: "Your role cannot organize folders." });
        const item = screen.getByRole("menuitem", { name: "New subfolder" });
        expect(item).toHaveAccessibleDescription("Your role cannot organize folders.");
    });
});

describe("RowActions delete failures", () => {
    beforeEach(() => clearToasts());
    afterEach(() => clearToasts());

    it("reports a rejected delete even though the menu has closed", async () => {
        const user = userEvent.setup();
        const onDelete = vi.fn().mockRejectedValue(new Error("boom"));
        render(
            <>
                <RowActions onDelete={onDelete} />
                <ToastViewportUI />
            </>,
        );

        await user.click(
            screen.getByRole("button", { name: "Open row actions" }),
        );
        await user.click(screen.getByRole("menuitem", { name: /^Delete/ }));

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Couldn't delete this item");
        expect(alert).not.toHaveTextContent("boom");
    });

    it("retries only the delete that failed", async () => {
        const user = userEvent.setup();
        const onDelete = vi
            .fn()
            .mockRejectedValueOnce(new Error("boom"))
            .mockResolvedValueOnce(undefined);
        render(
            <>
                <RowActions onDelete={onDelete} />
                <ToastViewportUI />
            </>,
        );

        await user.click(
            screen.getByRole("button", { name: "Open row actions" }),
        );
        await user.click(screen.getByRole("menuitem", { name: /^Delete/ }));
        await user.click(await screen.findByRole("button", { name: "Retry" }));

        expect(onDelete).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("names the row action when the caller renamed the delete label", async () => {
        const user = userEvent.setup();
        render(
            <>
                <RowActions
                    onDelete={vi.fn().mockRejectedValue(new Error("boom"))}
                    deleteLabel="Delete review"
                />
                <ToastViewportUI />
            </>,
        );

        await user.click(
            screen.getByRole("button", { name: "Open row actions" }),
        );
        await user.click(screen.getByRole("menuitem", { name: "Delete review" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Couldn't delete review",
        );
    });
});
