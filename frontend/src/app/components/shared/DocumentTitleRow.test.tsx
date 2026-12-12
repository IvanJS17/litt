import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./ReviewFoundationsButton", () => ({
    ReviewFoundationsButton: ({ documentId, compact }: { documentId: string; compact: boolean }) => (
        <span data-testid="review-foundations">{`${documentId}:${compact}`}</span>
    ),
}));
import { DocumentTitleRow } from "./DocumentTitleRow";
import type { PanelDocument } from "./types";
import type { DocxSaveState } from "./views/DocxRenderer.types";

const document = {
    document_id: "doc-1",
    title: "Agreement.docx",
    type: "docx",
    metadata: [],
    quotes: [],
} as unknown as PanelDocument;

function state(overrides: Partial<DocxSaveState>): DocxSaveState {
    return { ready: true, dirty: false, status: "idle", error: null, ...overrides };
}

function view(saveState: DocxSaveState) {
    return (
        <DocumentTitleRow
            document={document}
            isReloading={false}
            compactActions
            saveState={saveState}
        />
    );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("shows Unsaved changes, Saving… while uploading, Saved for one second, then nothing", () => {
    const { rerender } = render(view(state({})));
    const status = screen.getByRole("status");
    // Nothing to report before the first edit.
    expect(status).toBeEmptyDOMElement();

    rerender(view(state({ dirty: true, status: "idle" })));
    expect(status).toHaveTextContent("Unsaved changes");
    rerender(view(state({ dirty: true, status: "saving" })));
    expect(status).toHaveTextContent("Saving…");
    rerender(view(state({ dirty: false, status: "saving" })));
    expect(status).toHaveTextContent("Saving…");

    rerender(view(state({ status: "saved" })));
    expect(status).toHaveTextContent("Saved");
    act(() => vi.advanceTimersByTime(999));
    expect(status).toHaveTextContent("Saved");
    act(() => vi.advanceTimersByTime(1));
    // The live region stays mounted so the next change is announced.
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toBeEmptyDOMElement();

    // A later save confirms again.
    rerender(view(state({ dirty: true, status: "idle" })));
    rerender(view(state({ status: "saved" })));
    expect(status).toHaveTextContent("Saved");
});

it("reports a save failure in a warning popup that returns if a retry fails again", () => {
    const failed = state({ status: "error", error: "Your changes could not be saved." });
    const { rerender } = render(view(failed));
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole("status")).toHaveTextContent("Not saved");
    const popup = screen.getByRole("alert");
    expect(popup).toHaveTextContent("Changes not saved");
    expect(popup).toHaveTextContent("Your changes could not be saved.");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss warning" }));
    expect(screen.queryByRole("alert")).toBeNull();
    // The failure is still reported beside the title.
    expect(screen.getByRole("status")).toHaveTextContent("Not saved");

    // Cmd/Ctrl+S retries: the error clears while saving, then fails again.
    rerender(view(state({ status: "saving" })));
    rerender(view(failed));
    expect(screen.getByRole("alert")).toHaveTextContent(
        "Your changes could not be saved.",
    );
});

it("offers Save only to an editor: disabled until there are changes, one click saves", () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(view(state({ editable: true, save })));
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeDisabled();

    rerender(view(state({ editable: true, save, dirty: true })));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledOnce();

    rerender(view(state({ editable: true, save, dirty: true, status: "saving" })));
    expect(screen.getByRole("button", { name: /Saving…/ })).toBeDisabled();

    rerender(view(state({ editable: false, save, dirty: true })));
    expect(screen.queryByRole("button", { name: /Sav/ })).toBeNull();
    rerender(view(state({ save, dirty: true })));
    expect(screen.queryByRole("button", { name: /Sav/ })).toBeNull();
});

it("offers «Revisar fundamentos» on a document of the person's own, not on a legal source", () => {
    const { rerender } = render(view(state({})));
    expect(screen.getByTestId("review-foundations")).toHaveTextContent("doc-1:true");
    rerender(
        <DocumentTitleRow
            document={{ ...document, type: "legislation" } as unknown as PanelDocument}
            isReloading={false}
            compactActions
        />,
    );
    expect(screen.queryByTestId("review-foundations")).toBeNull();
});

// M6: at 900px in layout B the header was ~330px and the name went one letter
// per line. The name shortens (with its full text on hover); under ~420px the
// status text becomes a dot that still says the same thing to a screen reader.
it("shortens a long file name instead of wrapping it letter by letter", () => {
    render(view(state({})));
    const name = screen.getByRole("heading", { name: "Agreement.docx" });
    expect(name).toHaveClass("min-w-0", "truncate");
    expect(name).not.toHaveClass("break-words");
    expect(name).toHaveAttribute("title", "Agreement.docx");
});

it("turns «Unsaved changes» into a dot, with the same words for hover and for a screen reader, when cramped", () => {
    const row = (cramped: boolean) => (
        <DocumentTitleRow document={document} isReloading={false} compactActions cramped={cramped}
            saveState={state({ dirty: true })} />
    );
    const { rerender } = render(row(false));
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    expect(screen.getByRole("status").querySelector("[data-save-dot]")).toBeNull();

    rerender(row(true));
    const status = screen.getByRole("status");
    expect(status.querySelector("[data-save-dot]")).not.toBeNull();
    expect(status).toHaveAttribute("title", "Unsaved changes");
    expect(status).toHaveTextContent("Unsaved changes");
    expect(status.querySelector(".sr-only")).toHaveTextContent("Unsaved changes");
    expect(status.className).not.toMatch(/text-xs/);
});
