import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
    deleteTrashedDocument,
    listProjectTrash,
    restoreProjectDocument,
    type TrashedDocument,
} from "@/app/lib/mikeApi";
import { ProjectTrashView } from "./ProjectTrashView";

vi.mock("./ProjectWorkspace", () => ({
    useProjectWorkspace: () => ({ search: "" }),
    ProjectSectionToolbar: () => null,
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    listProjectTrash: vi.fn(),
    restoreProjectDocument: vi.fn(),
    deleteTrashedDocument: vi.fn(),
}));

function entry(over: Partial<TrashedDocument> = {}): TrashedDocument {
    const trashedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    return {
        document_id: "d1",
        filename: "Convenio sintetico.docx",
        file_type: "docx",
        size_bytes: 1200,
        trashed_at: trashedAt,
        trashed_via: "mcp",
        trashed_by_you: false,
        restorable_until: new Date(Date.now() + 27 * 86_400_000).toISOString(),
        within_undo_window: true,
        from_folder_id: "f1",
        from_folder_name: "Contratos",
        can_restore: true,
        can_delete: true,
        ...over,
    };
}

describe("ProjectTrashView", () => {
    beforeEach(() => {
        vi.mocked(listProjectTrash).mockReset();
        vi.mocked(restoreProjectDocument).mockReset();
        vi.mocked(deleteTrashedDocument).mockReset();
    });

    it("shows the count, says nothing is deleted by itself, and restores with one click", async () => {
        vi.mocked(listProjectTrash).mockResolvedValue({ entries: [entry()], undo_days: 30 });
        vi.mocked(restoreProjectDocument).mockResolvedValue({ filename: "x", folder_id: "f1", folder_missing: false });
        render(<ProjectTrashView projectId="p1" />);
        expect(await screen.findByText("1 document in the Trash")).toBeVisible();
        expect(screen.getByText(/Nothing in the Trash is deleted by itself/)).toBeVisible();
        expect(screen.getByText(/A connected app/)).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: /Restore Convenio/ }));
        await waitFor(() => expect(restoreProjectDocument).toHaveBeenCalledWith("p1", "d1"));
        expect((await screen.findAllByText("The Trash is empty")).length).toBeGreaterThan(0);
    });

    it("keeps a document past the undo window and still lets it be restored", async () => {
        vi.mocked(listProjectTrash).mockResolvedValue({
            entries: [entry({ within_undo_window: false, trashed_at: new Date(Date.now() - 45 * 86_400_000).toISOString() })],
            undo_days: 30,
        });
        render(<ProjectTrashView projectId="p1" />);
        expect(await screen.findByText(/It stays here until a person deletes it/)).toBeVisible();
        expect(screen.getByRole("button", { name: /Restore Convenio/ })).toBeEnabled();
    });

    it("deletes for good only after confirming, and only for who can delete", async () => {
        vi.mocked(listProjectTrash).mockResolvedValue({
            entries: [entry(), entry({ document_id: "d2", filename: "Otro.docx", can_delete: false })],
            undo_days: 30,
        });
        vi.mocked(deleteTrashedDocument).mockResolvedValue(undefined);
        render(<ProjectTrashView projectId="p1" />);
        await screen.findByText("2 documents in the Trash");
        expect(screen.queryByRole("button", { name: /Delete Otro/ })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /Delete Convenio.*for good/ }));
        expect(deleteTrashedDocument).not.toHaveBeenCalled();
        const dialog = await screen.findByRole("dialog");
        fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
        await waitFor(() => expect(deleteTrashedDocument).toHaveBeenCalledWith("p1", "d1"));
    });
});
