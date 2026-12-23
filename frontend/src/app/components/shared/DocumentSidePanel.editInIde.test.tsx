import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Document } from "@/app/components/shared/types";
import { getDocument } from "@/app/lib/mikeApi";
import { DocumentSidePanel } from "./DocumentSidePanel";

vi.mock("@/app/components/shared/views/DocxView", () => ({ DocxView: () => null }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getDocument: vi.fn(),
    startDocumentSummary: vi.fn(async () => new Promise(() => undefined)),
}));

const doc: Document = {
    id: "doc-1", project_id: "p1", filename: "Contrato.docx", file_type: "docx", storage_path: "x", pdf_storage_path: null,
    size_bytes: 1024, page_count: 2, structure_tree: null, status: "ready", created_at: "2026-09-27T00:00:00Z",
};

function panel(canEditContent: boolean) {
    return (
        <DocumentSidePanel
            doc={doc} versions={[]} versionsLoading={false} currentVersionId="v1" versionId="v1" canEditContent={canEditContent}
            onClose={vi.fn()} onLoadVersions={vi.fn()} onSelectVersion={vi.fn()} onDownloadDocument={vi.fn()}
            onDownloadVersion={vi.fn()} onRenameVersion={vi.fn()} onDeleteVersion={vi.fn()} onUploadNewVersion={vi.fn()}
            onReplaceVersion={vi.fn()} onDelete={vi.fn()}
        />
    );
}

it("offers «Editar en el IDE» on a matter's Word file to whoever may edit it, opening it there in edit mode", async () => {
    vi.mocked(getDocument).mockResolvedValue({ ...doc, can_edit: true });
    render(panel(true));
    expect(await screen.findByRole("link", { name: "Edit in IDE" })).toHaveAttribute(
        "href",
        "/projects/p1/assistant/chat?doc=doc-1&editar=1",
    );
});

it("says «Solo lectura» and why to a reader of the matter", () => {
    render(panel(false));
    expect(screen.queryByRole("link", { name: "Edit in IDE" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read only" }));
    expect(screen.getByText(/You have read access to this matter/)).toBeInTheDocument();
});

it("offers it to every editor of the matter, not only the person who uploaded the file (same rule as the IDE)", async () => {
    vi.mocked(getDocument).mockResolvedValue({ ...doc, can_edit: false });
    render(panel(true));
    expect(await screen.findByRole("link", { name: "Edit in IDE" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Read only" })).not.toBeInTheDocument();
});
