import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveEdit } from "./editResolution";

const { resolveDocumentEdit } = vi.hoisted(() => ({ resolveDocumentEdit: vi.fn() }));

vi.mock("@/app/lib/mikeApi", () => ({ resolveDocumentEdit }));

const annotation = {
    edit_id: "edit-1",
    document_id: "document-1",
    version_id: "version-1",
    change_id: "change-1",
    deleted_text: "300",
    inserted_text: "350",
    status: "pending" as const,
};

describe("resolveEdit", () => {
    beforeEach(() => resolveDocumentEdit.mockReset());

    it("tells the handlers of every change the decision closed, as rejected, on the same version and link", async () => {
        resolveDocumentEdit.mockResolvedValue({ ok: true, version_id: "version-2", download_url: "/download/2", training_held: true, closed_edit_ids: ["edit-2"] });
        const onResolved = vi.fn();

        // Accepting the removal of a paragraph closes what was inside it: the closed one is rejected all the same.
        await expect(resolveEdit(annotation, "accept", { onResolved })).resolves.toBe("accepted");

        const made = { documentId: "document-1", versionId: "version-2", downloadUrl: "/download/2", trainingHeld: true };
        expect(onResolved.mock.calls).toEqual([
            [{ ...made, editId: "edit-1", status: "accepted" }],
            [{ ...made, editId: "edit-2", status: "rejected", closedWithAnother: true }],
        ]);
    });
});
