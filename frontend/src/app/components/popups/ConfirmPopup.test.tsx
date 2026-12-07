import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmPopup } from "./ConfirmPopup";
import { ModalUI } from "@mike/ui";

describe("ConfirmPopup", () => {
  it.each(["Delete for good", "Eliminar definitivamente", "Remove", "Continue", "Save"])(
    "keeps the label «%s» while loading, with the spinner, and when complete: no appended ending",
    (label) => {
      const { rerender } = render(
        <ConfirmPopup open title="?" confirmLabel={label} confirmStatus="loading" onConfirm={vi.fn()} onCancel={vi.fn()} />,
      );
      const button = screen.getByRole("button", { name: label });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("data-loading", "true");
      expect(button.textContent).not.toMatch(/ing\.\.\.|ing…|ed$/);
      rerender(
        <ConfirmPopup open title="?" confirmLabel={label} confirmStatus="complete" onConfirm={vi.fn()} onCancel={vi.fn()} />,
      );
      expect(screen.getByRole("button", { name: label })).toBeDisabled();
    },
  );

  it("centres on the page beside the sidebar, not the window", () => {
    render(
      <ConfirmPopup open title="Delete?" onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    const layer = screen.getByRole("dialog", { name: "Delete?" }).parentElement;
    expect(layer).toHaveClass("content-area-inset-x", "justify-center");
    expect(layer).not.toHaveClass("inset-x-0");
  });

  it("uses the configured danger variant for non-Delete labels", () => {
    render(
      <ConfirmPopup
        open
        title="Remove members?"
        confirmLabel="Remove"
        confirmVariant="danger"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Remove" })).toHaveClass(
      "bg-red-600/90",
    );
  });

  it("does not infer the button variant from its label", () => {
    render(
      <ConfirmPopup
        open
        title="Continue?"
        confirmLabel="Delete"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Delete" })).toHaveClass(
      "bg-gray-950/88",
    );
  });

  it("announces itself as a dialog named by its title", () => {
    render(
      <ConfirmPopup
        open
        title="Remove members?"
        message="They lose access."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Remove members?" }),
    ).toBeInTheDocument();
  });

  it("still has a name when it asks without a title", () => {
    render(<ConfirmPopup open message="Sure?" onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(
      screen.getByRole("dialog", { name: "Confirm action" }),
    ).toBeInTheDocument();
  });

  it("cancels on Escape", () => {
    // It took the keyboard's attention and answered only to the mouse.
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmPopup
        open
        title="Remove members?"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not answer Escape once closed", () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <ConfirmPopup open title="Remove?" onConfirm={vi.fn()} onCancel={onCancel} />,
    );
    rerender(
      <ConfirmPopup
        open={false}
        title="Remove?"
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onCancel).not.toHaveBeenCalled();
  });

  it("takes Escape from the modal it is asking over", () => {
    // Both layers listened for Escape, so one press cancelled the
    // confirmation and closed the modal behind it, discarding whatever was
    // unsaved there. The topmost layer answers; the modal waits its turn.
    const onCancel = vi.fn();
    const onClose = vi.fn();
    const scene = (popupOpen: boolean) => (
      <ModalUI open onClose={onClose} ariaLabel="Organization">
        <p>Settings</p>
        <ConfirmPopup
          open={popupOpen}
          title="Delete Elite Law LLP?"
          confirmLabel="Delete"
          confirmVariant="danger"
          onConfirm={vi.fn()}
          onCancel={onCancel}
        />
      </ModalUI>
    );
    const { rerender } = render(scene(true));

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Second press, with the confirmation gone, belongs to the modal.
    rerender(scene(false));
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("moves focus to Cancel, keeps Tab inside, and returns focus on close", async () => {
    // Focus stayed on the trigger behind the popup and Tab walked the page.
    const user = userEvent.setup();
    const scene = (popupOpen: boolean) => (
      <>
        <button type="button">Delete project</button>
        <button type="button">Elsewhere</button>
        <ConfirmPopup
          open={popupOpen}
          title="Delete project?"
          confirmLabel="Delete"
          confirmVariant="danger"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
      </>
    );
    const { rerender } = render(scene(false));
    const trigger = screen.getByRole("button", { name: "Delete project" });
    trigger.focus();

    rerender(scene(true));
    const dialog = screen.getByRole("dialog", { name: "Delete project?" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const confirm = within(dialog).getByRole("button", { name: "Delete" });
    const close = within(dialog).getByRole("button", {
      name: "Close confirmation",
    });
    expect(cancel).toHaveFocus();

    await user.tab();
    expect(confirm).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();

    rerender(scene(false));
    expect(trigger).toHaveFocus();
  });
});
