import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ restore: vi.fn(), list: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    restorePreviousDocumentVersion: mocks.restore,
    listDocumentVersions: mocks.list,
}));

import { MikeApiError } from "@/app/lib/mikeApi";
import { UndoTurnEdits } from "./UndoTurnEdits";

const card = (onRestored?: (v: unknown) => void) => render(<UndoTurnEdits documentId="d1" versionId="v2" previousVersionId="v1" onRestored={onRestored} />);
const refusal = (status: number, code: string | null) => new MikeApiError({ message: "x", status, code });

beforeEach(() => vi.clearAllMocks());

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
        mocks.list.mockResolvedValue({ current_version_id: "v1", versions: [{ id: "v2" }, { id: "v1", version_number: 3 }] });
        const onRestored = vi.fn();
        card(onRestored);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        expect(mocks.restore).toHaveBeenCalledWith("d1", "v2", "v1");
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Back to version 3."));
        // the open viewer is handed the restored version (found in the version list)
        expect(onRestored).toHaveBeenCalledWith({ id: "v1", version_number: 3 });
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

    it("when the restored version cannot be read it says so calmly instead of leaving the viewer silently stale", async () => {
        mocks.restore.mockResolvedValue({ restored_version_id: "v1", restored_version_number: 3, already: false, edits_withdrawn: 0 });
        mocks.list.mockRejectedValue(new Error("offline"));
        const onRestored = vi.fn();
        card(onRestored);
        fireEvent.click(screen.getByRole("button", { name: "Back to the previous version" }));
        fireEvent.click(screen.getByRole("button", { name: "Go back" }));
        expect(await screen.findByRole("status")).toHaveTextContent("Reopen the document");
        expect(onRestored).not.toHaveBeenCalled();
        expect(screen.queryByRole("alert")).toBeNull();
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
});
