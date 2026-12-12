import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DocTable, type DocTableFolder } from "./DocTable";
import type { Document } from "@/app/components/shared/types";
import { noteDocumentHead, resetDocumentState, useDocumentState } from "@/app/lib/documentState";
import { onDocumentVersionChanged, type DocumentVersionChange } from "@/app/lib/documentVersionChanged";

const api = vi.hoisted(() => ({ deleteDocumentVersion: vi.fn(), listDocumentVersions: vi.fn(), getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    deleteDocumentVersion: api.deleteDocumentVersion,
    listDocumentVersions: api.listDocumentVersions,
    getDocument: api.getDocument,
}));
vi.mock("@/app/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1", email: "me@example.com" } }) }));
// The version list lives in the side panel; only its «delete this version» action matters here.
vi.mock("@/app/components/shared/DocumentSidePanel", () => ({
    DocumentSidePanel: ({ doc, onDeleteVersion }: { doc: { id: string } | null; onDeleteVersion: (docId: string, versionId: string) => Promise<void> }) =>
        doc ? <button onClick={() => void onDeleteVersion(doc.id, "v3")}>delete version</button> : null,
}));

const doc = { id: "doc-1", filename: "Lease.pdf", file_type: "pdf", size_bytes: 10, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", user_id: "user-1", folder_id: null, status: "ready" } as unknown as Document;
const operations = { uploadDocument: vi.fn(), refreshCollection: vi.fn().mockResolvedValue(undefined), createFolder: vi.fn(), resolveFolderPath: vi.fn(), renameFolder: vi.fn(), deleteFolder: vi.fn(), moveFolder: vi.fn(), moveDocument: vi.fn(), renameDocument: vi.fn(), deleteDocument: vi.fn(), downloadDocument: vi.fn() };

function Harness() {
    const [documents, setDocuments] = useState<Document[]>([doc]);
    const [folders, setFolders] = useState<DocTableFolder[]>([]);
    const { head } = useDocumentState("doc-1");
    return (
        <>
            <output aria-label="head">{String(head)}</output>
            <DocTable scopeKey="t" documents={documents} setDocuments={setDocuments} folders={folders} setFolders={setFolders} loading={false} search="" operations={operations as never} emptyStateTitle="none" canDo={() => true} />
        </>
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    api.getDocument.mockResolvedValue({ current_version_id: "v3" });
    api.listDocumentVersions.mockResolvedValue({ current_version_id: "v2", versions: [{ id: "v2", version_number: 2 }] });
});

describe("deleting the current version goes through the one path for a change of version", () => {
    it("announces the version that became current, and the head the chat reads moves with it", async () => {
        api.deleteDocumentVersion.mockResolvedValue({ deleted_version_id: "v3", current_version_id: "v2" });
        const heard: DocumentVersionChange[] = [];
        const stop = onDocumentVersionChanged((change) => heard.push(change));
        render(<Harness />);
        noteDocumentHead("doc-1", "v3");
        const row = document.querySelector("[data-document-row][data-document-id='doc-1']") as HTMLElement;
        fireEvent.click(row.querySelector("[role='button'], a, button, span") ?? row);
        fireEvent.click(await screen.findByRole("button", { name: "delete version" }));
        await waitFor(() => expect(heard).toHaveLength(1));
        expect(heard[0]).toMatchObject({ documentId: "doc-1", versionId: "v2", cause: "delete" });
        expect(screen.getByLabelText("head")).toHaveTextContent("v2");
        await act(async () => {});
        stop();
    });
});
