import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ restore: vi.fn(), list: vi.fn(), getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    restorePreviousDocumentVersion: mocks.restore,
    listDocumentVersions: mocks.list,
    getDocument: mocks.getDocument,
}));

import { MikeApiError } from "@/app/lib/mikeApi";
import { noteDocumentHead, resetDocumentState, setViewerDirty } from "@/app/lib/documentState";
import { UndoTurnEdits } from "./UndoTurnEdits";

const card = (onRestored?: (v: unknown) => void) => render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onRestored={onRestored} />);
const refusal = (status: number, code: string | null) => new MikeApiError({ message: "x", status, code });

// The document's current version is still the reply's (v2) and its viewer holds no edits.
beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    noteDocumentHead("d1", "v2");
});

describe("«Volver a la versión anterior»: focus and announcement (N8)", () => {
    it("opening the question announces it (alertdialog, named and described) and moves the focus to the safe answer", () => {
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        const dialog = screen.getByRole("alertdialog", { name: "Back to the previous version" });
        expect(dialog).toHaveAccessibleDescription(/Go back to the version before this reply\?/);
        expect(screen.getByRole("button", { name: "Keep the changes" })).toHaveFocus();
    });

    it("after «Go back» the focus goes to the result line, not to body", async () => {
        mocks.restore.mockResolvedValue({ restored_version_id: "v1", restored_version_number: 1, already: false, edits_withdrawn: 3 });
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        const line = await screen.findByRole("status");
        await waitFor(() => expect(line).toHaveFocus());
        expect(line).toHaveAttribute("tabindex", "-1");
    });

    it("a refusal also takes the focus to its sentence", async () => {
        mocks.restore.mockRejectedValue(refusal(409, "document_edited_since"));
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        const line = await screen.findByRole("status");
        await waitFor(() => expect(line).toHaveFocus());
    });
});

describe("after a reload an answer that was already undone says so", () => {
    it("the current version is the one before the reply: «Already back…», nothing to press", () => {
        resetDocumentState();
        noteDocumentHead("d1", "v1");
        card();
        expect(screen.getByRole("status")).toHaveTextContent("Already back at the version before this reply.");
        expect(screen.queryByRole("button")).toBeNull();
        expect(document.body.textContent).not.toMatch(/edited or saved after/);
    });
});

describe("«Volver a la versión anterior»", () => {
    it("asks once, can be cancelled, and nothing is sent until the person confirms", () => {
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        expect(screen.getByRole("button", { name: "Go back" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Keep the changes" }));
        expect(screen.getByRole("button", { name: "Back to the previous version" })).toBeInTheDocument();
        expect(mocks.restore).not.toHaveBeenCalled();
    });

    it("goes back to the version before the reply, reports it and stops offering it", async () => {
        mocks.restore.mockResolvedValue({ restored_version_id: "v1", restored_version_number: 3, already: false, edits_withdrawn: 2 });
        const onRestored = vi.fn();
        card(onRestored);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        expect(mocks.restore).toHaveBeenCalledWith("d1", "v2", "v1");
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Back to version 3."));
        // the caller routes the restored version through the one path for a change of version
        expect(onRestored).toHaveBeenCalledWith({ versionId: "v1", versionNumber: 3 });
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("when the document was saved after the reply it says so, plainly, and discards nothing (no alert, no retry button)", async () => {
        mocks.restore.mockRejectedValue(refusal(409, "document_edited_since"));
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        const note = await screen.findByRole("status");
        expect(note).toHaveTextContent("edited or saved after this reply");
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("a person who cannot edit, a vanished version and a failure each get their own calm sentence", async () => {
        for (const [error, text] of [
            [refusal(403, null), "can't edit this document"],
            [refusal(409, "previous_version_gone"), "no longer exists"],
            [refusal(500, null), "Nothing changed"],
        ] as const) {
            mocks.restore.mockRejectedValueOnce(error);
            const { unmount } = card();
            fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
            fireEvent.click(screen.getByRole("button", { name: "Go back" }));
            expect(await screen.findByRole("status")).toHaveTextContent(text);
            expect(screen.queryByRole("alert")).toBeNull();
            unmount();
        }
    });

    it("cannot be sent twice while it works", async () => {
        let finish!: (v: unknown) => void;
        mocks.restore.mockReturnValue(new Promise((r) => { finish = r; }));
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        expect(screen.getByRole("button", { name: "Go back" })).toBeDisabled();
        expect(screen.getByText("Going back…")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        expect(mocks.restore).toHaveBeenCalledTimes(1);
        finish({ restored_version_id: "v1", restored_version_number: null, already: false, edits_withdrawn: 0 });
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Back to the previous version."));
    });

    it("the viewer is settled BEFORE the undo is sent (save first, then undo)", async () => {
        const order: string[] = [];
        mocks.restore.mockImplementation(async () => { order.push("undo"); return { restored_version_id: "v1", restored_version_number: 3, already: false, edits_withdrawn: 0 }; });
        mocks.list.mockResolvedValue({ current_version_id: "v1", versions: [{ id: "v1", version_number: 3 }] });
        const before = vi.fn(async () => { order.push("saved"); return true; });
        render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onBeforeRestore={before} />);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Back to version 3."));
        expect(order).toEqual(["saved", "undo"]);
    });

    it("when the person keeps editing nothing is sent and nothing is said (cancelling is silence)", async () => {
        const before = vi.fn(async () => false);
        const onRestored = vi.fn();
        render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onBeforeRestore={before} onRestored={onRestored} />);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        await waitFor(() => expect(screen.getByRole("button", { name: "Back to the previous version" })).toBeInTheDocument());
        expect(mocks.restore).not.toHaveBeenCalled();
        expect(onRestored).not.toHaveBeenCalled();
        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("a person who cannot edit is offered nothing, no button and no sentence (the card above says it once)", () => {
        const { container } = render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" canEdit={false} />);
        expect(container).toBeEmptyDOMElement();
        expect(mocks.getDocument).not.toHaveBeenCalled();
    });

    it("when the document already moved on, the calm sentence is there from the start with a way to the history, and no confirmation", () => {
        noteDocumentHead("d1", "v3");
        const onOpenHistory = vi.fn();
        render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onOpenHistory={onOpenHistory} />);
        expect(screen.getByRole("status")).toHaveTextContent("edited or saved after this reply");
        expect(screen.queryByRole("button", { name: "Back to the previous version" })).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Open the version history" }));
        expect(onOpenHistory).toHaveBeenCalledTimes(1);
        expect(mocks.restore).not.toHaveBeenCalled();
    });

    it("an open viewer with unsaved edits says the same from the start, and offers Volver again once it is clean", () => {
        const { rerender } = render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onOpenHistory={vi.fn()} />);
        expect(screen.getByRole("button", { name: "Back to the previous version" })).toBeInTheDocument();
        act(() => setViewerDirty("d1", true));
        expect(screen.getByRole("status")).toHaveTextContent("edited or saved after this reply");
        expect(screen.queryByRole("button", { name: "Back to the previous version" })).toBeNull();
        act(() => setViewerDirty("d1", false));
        rerender(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onOpenHistory={vi.fn()} />);
        expect(screen.getByRole("button", { name: "Back to the previous version" })).toBeInTheDocument();
    });

    it("the sentence never points at a button that is not there", () => {
        noteDocumentHead("d1", "v3");
        render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" />);
        expect(screen.getByRole("status")).not.toHaveTextContent(/version history/i);
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("offers nothing while the current version is being read, and still offers Volver if it cannot be read (the server decides)", async () => {
        resetDocumentState();
        let fail!: (e: unknown) => void;
        mocks.getDocument.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
        const { container } = render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" />);
        expect(container).toBeEmptyDOMElement();
        await act(async () => fail(new Error("offline")));
        expect(screen.getByRole("button", { name: "Back to the previous version" })).toBeInTheDocument();
    });

    it("a 409 or a vanished version still brings the way to the history", async () => {
        mocks.restore.mockRejectedValue(refusal(409, "previous_version_gone"));
        render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onOpenHistory={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        expect(await screen.findByRole("status")).toHaveTextContent("no longer exists");
        expect(screen.getByRole("button", { name: "Open the version history" })).toBeInTheDocument();
    });

    it("after «Keep the changes» the focus returns to the button that opened the question", () => {
        card();
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Keep the changes" }));
        expect(screen.getByRole("button", { name: "Back to the previous version" })).toHaveFocus();
    });

    it("the focus also returns when the person chose to keep editing", async () => {
        render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onBeforeRestore={async () => false} />);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        await waitFor(() => expect(screen.getByRole("button", { name: "Back to the previous version" })).toHaveFocus());
    });
});
