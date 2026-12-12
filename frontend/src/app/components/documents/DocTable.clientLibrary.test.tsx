import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DocTable, type DocTableFolder } from "./DocTable";
import { ToastViewportUI, clearToasts } from "@mike/ui";
import type { Document } from "@/app/components/shared/types";
import { MikeApiError } from "@/app/lib/mikeApi";

// «Permitir al cliente» / «Quitar del cliente» on a retainer matter's documents
// (docs/client-library.md): offered only when the matter hands the table the
// operations, asks one line before allowing, removes without asking, and reports
// a failure once.
vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({ user: { id: "user-1", email: "me@example.com" } }),
}));

function makeDoc(id: string, filename: string, over: Partial<Document> = {}): Document {
    return {
        id,
        filename,
        file_type: "pdf",
        size_bytes: 10,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
        user_id: "user-1",
        folder_id: null,
        status: "ready",
        current_version_id: `${id}-v2`,
        ...over,
    } as unknown as Document;
}

type DocTableOperations = Parameters<typeof DocTable>[0]["operations"];

function makeOperations(clientLibrary?: DocTableOperations["clientLibrary"]) {
    return {
        uploadDocument: vi.fn(),
        refreshCollection: vi.fn().mockResolvedValue(undefined),
        createFolder: vi.fn(),
        resolveFolderPath: vi.fn(),
        renameFolder: vi.fn(),
        deleteFolder: vi.fn(),
        moveFolder: vi.fn(),
        moveDocument: vi.fn(),
        renameDocument: vi.fn(),
        ...(clientLibrary ? { clientLibrary } : {}),
    } as DocTableOperations;
}

function Harness({ documents: initial, operations }: { documents: Document[]; operations: DocTableOperations }) {
    const [documents, setDocuments] = useState(initial);
    const [folders, setFolders] = useState<DocTableFolder[]>([]);
    return (
        <>
            <DocTable
                scopeKey="test"
                documents={documents}
                setDocuments={setDocuments}
                folders={folders}
                setFolders={setFolders}
                loading={false}
                search=""
                operations={operations}
                emptyStateTitle="No documents"
                canDo={() => true}
            />
            <ToastViewportUI />
        </>
    );
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click((await screen.findAllByRole("button", { name: "Open row actions" }))[0]);

describe("DocTable client library", () => {
    beforeEach(() => clearToasts());
    afterEach(() => clearToasts());

    it("offers nothing where the matter has no client library", async () => {
        const user = userEvent.setup();
        render(<Harness documents={[makeDoc("doc-1", "Lease.pdf")]} operations={makeOperations()} />);
        await openMenu(user);
        expect(screen.queryByRole("menuitem", { name: "Allow for the client" })).not.toBeInTheDocument();
        expect(screen.queryByRole("menuitem", { name: "Remove from the client" })).not.toBeInTheDocument();
    });

    it("asks one line, then marks the document's current version", async () => {
        const user = userEvent.setup();
        const mark = vi.fn().mockResolvedValue(undefined);
        const library = { isMarked: () => false, mark, unmark: vi.fn() };
        render(<Harness documents={[makeDoc("doc-1", "Lease.pdf")]} operations={makeOperations(library)} />);
        await openMenu(user);
        await user.click(screen.getByRole("menuitem", { name: "Allow for the client" }));
        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("The client will be able to read this version through Donna.")).toBeInTheDocument();
        expect(mark).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole("button", { name: "Allow" }));
        await waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
        expect(mark.mock.calls[0][0]).toMatchObject({ id: "doc-1", current_version_id: "doc-1-v2" });
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("cancelling the question marks nothing", async () => {
        const user = userEvent.setup();
        const mark = vi.fn();
        render(<Harness documents={[makeDoc("doc-1", "Lease.pdf")]} operations={makeOperations({ isMarked: () => false, mark, unmark: vi.fn() })} />);
        await openMenu(user);
        await user.click(screen.getByRole("menuitem", { name: "Allow for the client" }));
        await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
        expect(mark).not.toHaveBeenCalled();
    });

    it("a document whose current version is marked offers «Quitar del cliente», which removes it with no question", async () => {
        const user = userEvent.setup();
        const unmark = vi.fn().mockResolvedValue(undefined);
        render(<Harness documents={[makeDoc("doc-1", "Lease.pdf")]} operations={makeOperations({ isMarked: () => true, mark: vi.fn(), unmark })} />);
        await openMenu(user);
        expect(screen.queryByRole("menuitem", { name: "Allow for the client" })).not.toBeInTheDocument();
        await user.click(screen.getByRole("menuitem", { name: "Remove from the client" }));
        await waitFor(() => expect(unmark).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("is not offered for a document that is not ready or has no current version", async () => {
        const user = userEvent.setup();
        const library = { isMarked: () => false, mark: vi.fn(), unmark: vi.fn() };
        render(<Harness documents={[makeDoc("doc-1", "Scan.pdf", { status: "processing" }), makeDoc("doc-2", "Old.pdf", { current_version_id: null })]} operations={makeOperations(library)} />);
        for (const button of await screen.findAllByRole("button", { name: "Open row actions" })) {
            await user.click(button);
            expect(screen.queryByRole("menuitem", { name: "Allow for the client" })).not.toBeInTheDocument();
            await user.keyboard("{Escape}");
        }
    });

    it("reports a refused mark once and keeps the question open for another try", async () => {
        const user = userEvent.setup();
        const mark = vi.fn().mockRejectedValue(new MikeApiError({ message: "x", status: 409, code: "client_library_version_not_current" }));
        render(<Harness documents={[makeDoc("doc-1", "Lease.pdf")]} operations={makeOperations({ isMarked: () => false, mark, unmark: vi.fn() })} />);
        await openMenu(user);
        await user.click(screen.getByRole("menuitem", { name: "Allow for the client" }));
        await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Allow" }));
        await waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
        expect(await screen.findAllByText(/Couldn.t allow the document for the client/)).toHaveLength(1);
        expect(screen.getByText("The client will be able to read this version through Donna.")).toBeInTheDocument();
    });
});
