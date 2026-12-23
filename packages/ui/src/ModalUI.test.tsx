import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPortal } from "react-dom";
import { ModalUI } from "./ModalUI";
import { ToastViewportUI, clearToasts, showToast, useNoticeStackSlot } from "./ToastUI";

/** What the web `WarningPopup` does: portals its card into the viewport's stack slot. */
function SlotPopup() {
    const slot = useNoticeStackSlot();
    return slot ? createPortal(<button type="button">Popup action</button>, slot) : null;
}

describe("ModalUI", () => {
    it("renders shared modal chrome, content, and action slots", async () => {
        const onClose = vi.fn();
        const user = userEvent.setup();

        render(
            <ModalUI
                open
                onClose={onClose}
                breadcrumbs={["Documents", "Add documents"]}
                ariaLabel="Add documents"
                primaryAction={<button type="button">Confirm</button>}
            >
                <p>Select documents</p>
            </ModalUI>,
        );

        expect(
            screen.getByRole("dialog", { name: "Add documents" }),
        ).toHaveClass("liquid-glass-modal");
        expect(screen.getByText("Select documents")).toBeVisible();
        expect(screen.getByRole("button", { name: "Confirm" })).toBeVisible();

        await user.click(screen.getByRole("button", { name: "Close" }));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it("closes on Escape", () => {
        const onClose = vi.fn();

        render(
            <ModalUI open onClose={onClose} ariaLabel="Example">
                Content
            </ModalUI>,
        );

        fireEvent.keyDown(window, { key: "Escape" });
        expect(onClose).toHaveBeenCalledOnce();
    });

    it("leaves Escape to a control inside the dialog that handled it", () => {
        const onClose = vi.fn();

        render(
            <ModalUI open onClose={onClose} ariaLabel="Example">
                <input
                    aria-label="Search"
                    onKeyDown={(event) => {
                        if (event.key === "Escape") event.preventDefault();
                    }}
                />
            </ModalUI>,
        );

        fireEvent.keyDown(screen.getByRole("textbox", { name: "Search" }), {
            key: "Escape",
        });
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe("ModalUI focus on a touch screen", () => {
    const stubPointer = (coarse: boolean) =>
        vi.stubGlobal("matchMedia", (query: string) => ({
            matches: coarse && query === "(pointer: coarse)",
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            onchange: null,
            dispatchEvent: () => false,
        }));
    afterEach(() => vi.unstubAllGlobals());

    const renderRename = () =>
        render(
            <ModalUI open onClose={() => {}} ariaLabel="Rename">
                {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
                <input aria-label="Title" autoFocus />
            </ModalUI>,
        );

    it("does not leave a text field focused (the keyboard would open) with a finger", async () => {
        stubPointer(true);
        renderRename();
        await new Promise((resolve) => requestAnimationFrame(resolve));

        expect(screen.getByLabelText("Title")).not.toHaveFocus();
        expect(screen.getByRole("dialog")).toHaveFocus();
    });

    it("still focuses the field with a mouse", async () => {
        stubPointer(false);
        renderRename();
        await new Promise((resolve) => requestAnimationFrame(resolve));

        expect(screen.getByLabelText("Title")).toHaveFocus();
    });
});

describe("ModalUI makes the page behind inert", () => {
    it("sets inert on the other body children while open and restores them on close", () => {
        const page = document.createElement("div");
        const alreadyInert = document.createElement("div");
        alreadyInert.setAttribute("inert", "");
        const toasts = document.createElement("div");
        toasts.setAttribute("aria-live", "polite");
        document.body.append(page, alreadyInert, toasts);
        try {
            const { rerender } = render(
                <ModalUI open onClose={vi.fn()} ariaLabel="Example">
                    <button type="button">Inside</button>
                </ModalUI>,
            );
            const dialog = screen.getByRole("dialog", { name: "Example" });
            expect(page).toHaveAttribute("inert");
            expect(toasts).not.toHaveAttribute("inert");
            expect(dialog.closest("[inert]")).toBeNull();

            rerender(
                <ModalUI open={false} onClose={vi.fn()} ariaLabel="Example">
                    <button type="button">Inside</button>
                </ModalUI>,
            );
            expect(page).not.toHaveAttribute("inert");
            // What was inert before the modal stays inert.
            expect(alreadyInert).toHaveAttribute("inert");
        } finally {
            page.remove();
            alreadyInert.remove();
            toasts.remove();
        }
    });

    it("restores the page when the modal unmounts, and leaves a modal under another as it found it", () => {
        const page = document.createElement("div");
        document.body.append(page);
        try {
            const first = render(
                <ModalUI open onClose={vi.fn()} ariaLabel="First">
                    one
                </ModalUI>,
            );
            const second = render(
                <ModalUI open onClose={vi.fn()} ariaLabel="Second">
                    two
                </ModalUI>,
            );
            expect(page).toHaveAttribute("inert");
            expect(screen.getByRole("dialog", { name: "Second" }).closest("[inert]")).toBeNull();
            second.unmount();
            expect(page).toHaveAttribute("inert");
            expect(screen.getByRole("dialog", { name: "First" }).closest("[inert]")).toBeNull();
            first.unmount();
            expect(page).not.toHaveAttribute("inert");
        } finally {
            page.remove();
        }
    });
});

describe("ModalUI keeps the notification region usable", () => {
    afterEach(() => clearToasts());

    const open = () =>
        render(
            <ModalUI open onClose={vi.fn()} ariaLabel="Example">
                <button type="button">Inside</button>
            </ModalUI>,
        );

    const showError = () =>
        act(() => {
            showToast({
                tone: "error",
                title: "Couldn't save",
                message: "Try again.",
                actions: [{ label: "Retry", onClick: () => {} }],
            });
        });

    it("web shape: viewport and popup as body children stay live, the page is inert", () => {
        const page = document.createElement("div");
        document.body.append(page);
        try {
            render(
                <>
                    <ToastViewportUI />
                    <SlotPopup />
                </>,
            );
            showError();
            const modal = render(
                <ModalUI open onClose={vi.fn()} ariaLabel="Example">
                    <button type="button">Inside</button>
                </ModalUI>,
            );
            expect(page).toHaveAttribute("inert");
            const region = screen.getByRole("region");
            expect(region.closest("[inert]")).toBeNull();
            expect(screen.getByRole("button", { name: "Retry" }).closest("[inert]")).toBeNull();
            expect(screen.getByRole("button", { name: "Popup action" }).closest("[inert]")).toBeNull();
            expect(screen.getByRole("dialog").closest("[inert]")).toBeNull();
            modal.unmount();
            expect(page).not.toHaveAttribute("inert");
        } finally {
            page.remove();
        }
    });

    it("add-in shape: viewport inside #root next to app content; only the app content is inert", () => {
        const root = document.createElement("div");
        root.id = "root";
        const app = document.createElement("main");
        const appButton = document.createElement("button");
        app.append(appButton);
        const host = document.createElement("div");
        root.append(app, host);
        document.body.append(root);
        try {
            const { unmount: unmountToasts } = render(
                <>
                    <ToastViewportUI />
                    <SlotPopup />
                </>,
                { container: host },
            );
            showError();
            const modal = open();
            expect(root).not.toHaveAttribute("inert");
            expect(app).toHaveAttribute("inert");
            expect(screen.getByRole("region").closest("[inert]")).toBeNull();
            expect(screen.getByRole("button", { name: "Retry" }).closest("[inert]")).toBeNull();
            expect(screen.getByRole("button", { name: "Popup action" }).closest("[inert]")).toBeNull();
            expect(screen.getByRole("dialog").closest("[inert]")).toBeNull();
            modal.unmount();
            expect(app).not.toHaveAttribute("inert");
            expect(root.querySelectorAll("[inert]")).toHaveLength(0);
            unmountToasts();
        } finally {
            root.remove();
        }
    });
});

describe("ModalUI as a bottom sheet", () => {
    // A sheet follows the finger down from its grabber and closes when pulled
    // far enough; a short pull springs back.
    describe("pulled down by its grabber", () => {
        const phone = (query: string) => ({
            matches: query === "(max-width: 767px)",
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
        });

        function renderSheet(onClose = vi.fn()) {
            vi.stubGlobal("matchMedia", phone);
            render(
                <ModalUI open sheet onClose={onClose} ariaLabel="Sheet" breadcrumbs={["Sheet"]}>
                    <p>Body</p>
                </ModalUI>,
            );
            const dialog = screen.getByRole("dialog");
            Object.defineProperty(dialog, "offsetHeight", { configurable: true, value: 400 });
            const handle = dialog.querySelector("[data-sheet-handle]")!;
            return { dialog, handle, onClose };
        }

        afterEach(() => {
            vi.useRealTimers();
            vi.unstubAllGlobals();
        });

        it("tracks the finger and closes past a quarter of its height", () => {
            vi.useFakeTimers();
            const { dialog, handle, onClose } = renderSheet();
            fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 100, timeStamp: 0 });
            fireEvent.pointerMove(handle, { pointerId: 1, clientY: 160, timeStamp: 400 });
            expect(dialog.style.transform).toBe("translateY(60px)");
            fireEvent.pointerMove(handle, { pointerId: 1, clientY: 230, timeStamp: 800 });
            fireEvent.pointerUp(handle, { pointerId: 1, clientY: 230, timeStamp: 800 });
            expect(dialog.style.transform).toBe("translateY(100%)");
            act(() => vi.runAllTimers());
            expect(onClose).toHaveBeenCalledOnce();
        });

        it("comes back up when its owner keeps it open", () => {
            vi.useFakeTimers();
            // The owner refuses (unsaved changes): `open` stays true.
            const { dialog, handle, onClose } = renderSheet();
            fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 100, timeStamp: 0 });
            fireEvent.pointerMove(handle, { pointerId: 1, clientY: 300, timeStamp: 800 });
            fireEvent.pointerUp(handle, { pointerId: 1, clientY: 300, timeStamp: 800 });
            expect(dialog.style.transform).toBe("translateY(100%)");
            act(() => vi.runAllTimers());
            expect(onClose).toHaveBeenCalledOnce();
            expect(dialog).toBeInTheDocument();
            expect(dialog.style.transform).toBe("translateY(0px)");
            expect(dialog.parentElement!.style.opacity).toBe("1");
        });

        it("springs back from a short, slow pull", () => {
            vi.useFakeTimers();
            const { dialog, handle, onClose } = renderSheet();
            fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 100, timeStamp: 0 });
            fireEvent.pointerMove(handle, { pointerId: 1, clientY: 140, timeStamp: 600 });
            fireEvent.pointerUp(handle, { pointerId: 1, clientY: 140, timeStamp: 600 });
            expect(dialog.style.transform).toBe("translateY(0px)");
            act(() => vi.runAllTimers());
            expect(onClose).not.toHaveBeenCalled();
            // It stays in place; its keyframes stay off so the rise does not replay.
            expect(dialog.style.transform).toBe("translateY(0px)");
            expect(dialog.parentElement).toHaveAttribute("data-gesture");
        });

        it("leaves the header's buttons to their own press", () => {
            const { dialog, onClose } = renderSheet();
            const close = screen.getByRole("button", { name: "Close" });
            fireEvent.pointerDown(close, { pointerId: 1, button: 0, clientY: 100 });
            fireEvent.pointerMove(close, { pointerId: 1, clientY: 300 });
            expect(dialog.style.transform).toBe("");
            expect(onClose).not.toHaveBeenCalled();
        });
    });

    // iOS covers the page with the keyboard instead of resizing it: the sheet
    // is lifted by what the keyboard covers, so its actions stay in view.
    it("lifts the sheet by the height the on-screen keyboard covers", () => {
        const listeners: Record<string, () => void> = {};
        const viewport = {
            height: 844,
            offsetTop: 0,
            scale: 1,
            addEventListener: (type: string, listener: () => void) => {
                listeners[type] = listener;
            },
            removeEventListener: () => {},
        };
        vi.stubGlobal("visualViewport", viewport);
        Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
        render(
            <ModalUI open sheet onClose={() => {}} ariaLabel="Sheet">
                <input aria-label="Name" />
            </ModalUI>,
        );
        const backdrop = screen.getByRole("dialog").parentElement!;
        expect(backdrop.style.getPropertyValue("--sheet-keyboard")).toBe("0px");

        viewport.height = 508;
        act(() => listeners.resize?.());
        expect(backdrop.style.getPropertyValue("--sheet-keyboard")).toBe("336px");

        // A pinch-zoom shrinks the visual viewport too; it is not a keyboard.
        viewport.scale = 2;
        act(() => listeners.resize?.());
        expect(backdrop.style.getPropertyValue("--sheet-keyboard")).toBe("0px");
        vi.unstubAllGlobals();
    });

    const stubPhone = (reduceMotion = false) =>
        vi.stubGlobal("matchMedia", (query: string) => ({
            matches:
                query === "(max-width: 767px)" ||
                (query === "(prefers-reduced-motion: no-preference)" && !reduceMotion),
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            onchange: null,
            dispatchEvent: () => false,
        }));
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it("is a plain dialog unless asked (the Word task pane)", () => {
        render(
            <ModalUI open onClose={() => {}} ariaLabel="Plain">
                Content
            </ModalUI>,
        );
        expect(screen.getByRole("dialog")).not.toHaveClass("modal-sheet");
        expect(document.querySelector('[data-slot="modal-grabber"]')).toBeNull();
    });

    it("adds the grabber, the dvh cap and the safe-area inset", () => {
        render(
            <ModalUI open sheet onClose={() => {}} ariaLabel="Sheet">
                Content
            </ModalUI>,
        );
        const dialog = screen.getByRole("dialog");
        expect(dialog).toHaveClass("modal-sheet", "max-md:rounded-b-none");
        expect(dialog.className).toContain("100dvh");
        expect(dialog.className).toContain("safe-area-inset-bottom");
        expect(document.querySelector('[data-slot="modal-grabber"]')).not.toBeNull();
    });

    it("stays mounted for the 180 ms exit on a phone, then unmounts", () => {
        vi.useFakeTimers();
        stubPhone();
        const { rerender } = render(
            <ModalUI open sheet onClose={() => {}} ariaLabel="Sheet">
                Content
            </ModalUI>,
        );
        rerender(
            <ModalUI open={false} sheet onClose={() => {}} ariaLabel="Sheet">
                Content
            </ModalUI>,
        );
        expect(document.querySelector('[data-state="closed"]')).not.toBeNull();
        act(() => {
            vi.advanceTimersByTime(180);
        });
        expect(document.querySelector('[data-state="closed"]')).toBeNull();
    });

    it("unmounts at once with Reduce motion", () => {
        stubPhone(true);
        const { rerender } = render(
            <ModalUI open sheet onClose={() => {}} ariaLabel="Sheet">
                Content
            </ModalUI>,
        );
        rerender(
            <ModalUI open={false} sheet onClose={() => {}} ariaLabel="Sheet">
                Content
            </ModalUI>,
        );
        expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    });
});
