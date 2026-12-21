import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import type { Document } from "@/app/components/shared/types";
import type { DocumentVersion } from "@/app/lib/mikeApi";
import { DocumentSidePanel, isCurrentVersion } from "./DocumentSidePanel";

// Stand in for a viewer whose context menu portals to document.body.
vi.mock("@/app/components/shared/views/DocxView", () => ({
    DocxView: () =>
        createPortal(<button type="button">Viewer menu item</button>, document.body),
}));

vi.mock("@/app/components/shared/views/PdfView", () => ({
    PdfView: () => <div data-testid="pdf-view" />,
}));

const doc: Document = {
    id: "doc-1",
    project_id: "project-1",
    filename: "agreement.docx",
    file_type: "docx",
    storage_path: "documents/agreement.docx",
    pdf_storage_path: null,
    size_bytes: 1024,
    page_count: null,
    structure_tree: null,
    status: "ready",
    created_at: "2026-09-27T00:00:00Z",
};

function renderPanel(
    onClose = vi.fn(),
    options: { readOnly?: boolean; versions?: DocumentVersion[]; doc?: Document } = {},
) {
    render(
        <DocumentSidePanel
            doc={options.doc ?? doc}
            readOnly={options.readOnly ?? true}
            versions={options.versions ?? []}
            versionsLoading={false}
            onClose={onClose}
            onLoadVersions={vi.fn()}
            onSelectVersion={vi.fn()}
            onDownloadDocument={vi.fn()}
            onDownloadVersion={vi.fn()}
            onRenameVersion={vi.fn()}
            onDeleteVersion={vi.fn()}
            onUploadNewVersion={vi.fn()}
            onReplaceVersion={vi.fn()}
            onDelete={vi.fn()}
        />,
    );
    return onClose;
}

it("stays open for portaled menus opened from the viewer, but closes on a real outside press", async () => {
    const onClose = renderPanel();
    fireEvent.pointerDown(await screen.findByRole("button", { name: "Viewer menu item" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledOnce();
});

it.each([
    ["recibo.jpg", "jpg", false],
    ["nota.ogg", "ogg", false],
    ["agreement.docx", "docx", true],
])("shows «Pages» in the document data only for a document that has pages (%s)", (filename, file_type, shown) => {
    renderPanel(vi.fn(), { doc: { ...doc, filename, file_type } });
    expect(screen.getAllByText("Type").length).toBeGreaterThan(0);
    expect(screen.queryByText("Pages") !== null).toBe(shown);
});

it("titles the document view and lists the latest version first", () => {
    const version = (n: number, createdAt: string): DocumentVersion => ({
        id: `v${n}`,
        version_number: n,
        source: "upload",
        created_at: createdAt,
        filename: `agreement-v${n}.docx`,
    });
    renderPanel(vi.fn(), {
        readOnly: false,
        // Out of order on purpose: the list must not rely on the API's order.
        versions: [
            version(1, "2026-09-01T00:00:00Z"),
            version(3, "2026-09-02T00:00:00Z"),
            version(2, "2026-09-03T00:00:00Z"),
        ],
    });

    expect(
        screen.getByRole("heading", { name: "agreement-v3.docx" }),
    ).toBeInTheDocument();
    expect(
        screen
            .getAllByRole("button", { name: /^Download Version/ })
            .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
        "Download Version 3",
        "Download Version 2",
        "Download Version 1",
    ]);

    // Each is a glass row; the version on screen is marked as current, in
    // words for assistive tech and not by colour alone.
    const rowOf = (n: number) =>
        screen
            .getByRole("button", { name: `Download Version ${n}` })
            .closest('[role="button"]');
    expect(rowOf(2)).toHaveClass("liquid-glass-flat", "liquid-glass-hover");
    expect(rowOf(2)).not.toHaveAttribute("aria-current");
    expect(rowOf(3)).toHaveAttribute("aria-current", "true");
});

it("marks a pasante draft, hides its downloads and lets an approver approve it", async () => {
    const approve = vi.spyOn(await import("@/app/lib/mikeApi"), "approveTrainingVersion");
    approve.mockResolvedValue({ document_version_id: "v2", content_sha256: "h", approved_at: "t" });
    const onTrainingApproved = vi.fn();
    const onDownloadVersion = vi.fn();
    const held: DocumentVersion = {
        id: "v2",
        version_number: 2,
        source: "upload",
        created_at: "2026-09-02T00:00:00Z",
        filename: "agreement-v2.docx",
        training_held: true,
        training_can_approve: true,
    };
    const released: DocumentVersion = { ...held, id: "v1", version_number: 1, filename: "agreement-v1.docx", training_held: false, training_can_approve: false };
    render(
        <DocumentSidePanel
            doc={doc}
            versions={[released, held]}
            versionsLoading={false}
            currentVersionId="v2"
            onClose={vi.fn()}
            onLoadVersions={vi.fn()}
            onSelectVersion={vi.fn()}
            onDownloadDocument={vi.fn()}
            onDownloadVersion={onDownloadVersion}
            onRenameVersion={vi.fn()}
            onDeleteVersion={vi.fn()}
            onUploadNewVersion={vi.fn()}
            onReplaceVersion={vi.fn()}
            onDelete={vi.fn()}
            onTrainingApproved={onTrainingApproved}
        />,
    );
    // The selected version's mark, and the one in its history row.
    expect(screen.getAllByText("Intern draft, pending approval")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Download V2" })).toBeNull();
    expect(screen.getByRole("button", { name: /Download/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve this version" }));
    await vi.waitFor(() => expect(onTrainingApproved).toHaveBeenCalledWith("doc-1"));
    expect(approve).toHaveBeenCalledWith("doc-1", "v2");
    approve.mockRestore();
});

it("shows the draft mark and who approves on the «Documento» tab at 390 too, not only in the details", () => {
    const widthBefore = window.innerWidth;
    window.innerWidth = 390;
    try {
        render(
            <DocumentSidePanel
                doc={{ ...doc, training_held: true }}
                readOnly
                versions={[]}
                versionsLoading={false}
                onClose={vi.fn()}
                onLoadVersions={vi.fn()}
                onSelectVersion={vi.fn()}
                onDownloadDocument={vi.fn()}
                onDownloadVersion={vi.fn()}
                onRenameVersion={vi.fn()}
                onDeleteVersion={vi.fn()}
                onUploadNewVersion={vi.fn()}
                onReplaceVersion={vi.fn()}
                onDelete={vi.fn()}
            />,
        );
        // One in the document pane (shown) and one in the details pane (hidden here).
        expect(screen.getAllByText("Intern draft, pending approval")).toHaveLength(2);
        expect(screen.getAllByText("Your mentor approves it.")).toHaveLength(2);
    } finally {
        window.innerWidth = widthBefore;
    }
});

it("speaks for the current version from the row before the versions load, and hides the read-only download", () => {
    render(
        <DocumentSidePanel
            doc={{ ...doc, training_held: true }}
            readOnly
            versions={[]}
            versionsLoading={false}
            onClose={vi.fn()}
            onLoadVersions={vi.fn()}
            onSelectVersion={vi.fn()}
            onDownloadDocument={vi.fn()}
            onDownloadVersion={vi.fn()}
            onRenameVersion={vi.fn()}
            onDeleteVersion={vi.fn()}
            onUploadNewVersion={vi.fn()}
            onReplaceVersion={vi.fn()}
            onDelete={vi.fn()}
        />,
    );
    expect(screen.getByText("Intern draft, pending approval")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    // Nobody said this caller may approve.
    expect(screen.queryByRole("button", { name: "Approve this version" })).toBeNull();
});

it("offers the estimated authorship of the selected version only where the server said so", async () => {
    const authorship = vi.spyOn(await import("@/app/lib/mikeApi"), "getDocumentAuthorship");
    authorship.mockResolvedValue({
        document_id: "doc-1",
        version_id: "v2",
        status: "ok",
        estimate: true,
        baseline: "ai",
        words: { total: 10, person: 5, ai: 5, undetermined: 0 },
        shares: { person: 50, ai: 50, undetermined: 0 },
        edits: { accepted: 1, rejected: 0, pending: 0 },
        textless_pages: 0,
    });
    const version: DocumentVersion = {
        id: "v2",
        version_number: 2,
        source: "assistant_edit",
        created_at: "2026-09-02T00:00:00Z",
        filename: "agreement-v2.docx",
        training_authorship: true,
    };
    const props = {
        doc,
        versionsLoading: false,
        currentVersionId: "v2",
        onClose: vi.fn(),
        onLoadVersions: vi.fn(),
        onSelectVersion: vi.fn(),
        onDownloadDocument: vi.fn(),
        onDownloadVersion: vi.fn(),
        onRenameVersion: vi.fn(),
        onDeleteVersion: vi.fn(),
        onUploadNewVersion: vi.fn(),
        onReplaceVersion: vi.fn(),
        onDelete: vi.fn(),
    };
    const { unmount } = render(<DocumentSidePanel {...props} versions={[version]} />);
    fireEvent.click(screen.getByRole("button", { name: "Show estimated authorship" }));
    await vi.waitFor(() => expect(authorship).toHaveBeenCalledWith("doc-1", "v2"));
    unmount();

    render(<DocumentSidePanel {...props} versions={[{ ...version, training_authorship: false }]} />);
    expect(screen.queryByRole("button", { name: "Show estimated authorship" })).toBeNull();
    authorship.mockRestore();
});

const mdDoc: Document = { ...doc, id: "md-1", filename: "notes.md", file_type: "md" };
const mdVersion = (n: number, source = "upload"): DocumentVersion => ({
    id: `m${n}`,
    version_number: n,
    source,
    created_at: `2026-09-0${n}T00:00:00Z`,
    filename: "notes.md",
});

it("views a .md in the Markdown viewer and, after a save, selects the new version", async () => {
    const mikeApi = await import("@/app/lib/mikeApi");
    vi.spyOn(mikeApi, "getDocumentFile").mockResolvedValue({
        blob: new Blob(["# Notas"], { type: "text/markdown" }),
        filename: "notes.md",
    });
    vi.spyOn(mikeApi, "listDocumentVersions").mockResolvedValue({
        current_version_id: "m2",
        versions: [],
    });
    vi.spyOn(mikeApi, "saveMarkdownVersion").mockResolvedValue({
        id: "m3",
        version_number: 3,
        source: "user_edit",
        created_at: "2026-09-03T00:00:00Z",
        filename: "notes.md",
        file_type: "md",
        size_bytes: 4,
    });
    const onLoadVersions = vi.fn();
    const onSelectVersion = vi.fn();
    render(
        <DocumentSidePanel
            doc={mdDoc}
            versions={[mdVersion(1), mdVersion(2)]}
            versionsLoading={false}
            currentVersionId="m2"
            onClose={vi.fn()}
            onLoadVersions={onLoadVersions}
            onSelectVersion={onSelectVersion}
            onDownloadDocument={vi.fn()}
            onDownloadVersion={vi.fn()}
            onRenameVersion={vi.fn()}
            onDeleteVersion={vi.fn()}
            onUploadNewVersion={vi.fn()}
            onReplaceVersion={vi.fn()}
            onDelete={vi.fn()}
        />,
    );

    expect(await screen.findByRole("heading", { name: "Notas" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Text" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Markdown source" }), {
        target: { value: "# Notas nuevas" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSelectVersion).toHaveBeenCalledWith("m3", "notes.md"));
    expect(onLoadVersions).toHaveBeenCalledWith("md-1");
    vi.restoreAllMocks();
});

it("offers Compare only with two or more versions, and opens the comparison", async () => {
    const mikeApi = await import("@/app/lib/mikeApi");
    const compare = vi.spyOn(mikeApi, "compareDocumentVersions").mockReturnValue(new Promise(() => {}));
    const props = {
        doc,
        versionsLoading: false,
        currentVersionId: "v2",
        onClose: vi.fn(),
        onLoadVersions: vi.fn(),
        onSelectVersion: vi.fn(),
        onDownloadDocument: vi.fn(),
        onDownloadVersion: vi.fn(),
        onRenameVersion: vi.fn(),
        onDeleteVersion: vi.fn(),
        onUploadNewVersion: vi.fn(),
        onReplaceVersion: vi.fn(),
        onDelete: vi.fn(),
    };
    const version = (n: number, deleted = false): DocumentVersion => ({
        id: `v${n}`,
        version_number: n,
        source: n === 2 ? "assistant_edit" : "upload",
        created_at: `2026-09-0${n}T00:00:00Z`,
        filename: `agreement-v${n}.docx`,
        deleted_at: deleted ? "2026-09-09T00:00:00Z" : null,
    });
    const { rerender } = render(<DocumentSidePanel {...props} versions={[version(1)]} />);
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
    rerender(<DocumentSidePanel {...props} versions={[version(1), version(2, true)]} />);
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
    rerender(<DocumentSidePanel {...props} versions={[version(1), version(2)]} />);

    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByRole("dialog", { name: "Compare versions" })).toBeInTheDocument();
    expect(compare).toHaveBeenCalledWith("doc-1", "v1", "v2");
    // A press inside the comparison does not count as outside the panel.
    fireEvent.pointerDown(screen.getByRole("dialog", { name: "Compare versions" }));
    expect(props.onClose).not.toHaveBeenCalled();
    vi.restoreAllMocks();
});

describe("isCurrentVersion", () => {
    it("treats no picked version as the current document", () => {
        expect(isCurrentVersion(null, "v2")).toBe(true);
        expect(isCurrentVersion(undefined, null)).toBe(true);
    });
    it("matches a picked version against the known current one", () => {
        expect(isCurrentVersion("v2", "v2")).toBe(true);
        expect(isCurrentVersion("v1", "v2")).toBe(false);
    });
    it("is not the current version when no current version is known", () => {
        expect(isCurrentVersion("v1", null)).toBe(false);
        expect(isCurrentVersion("v1", undefined)).toBe(false);
    });
});

it("shows a legacy .doc as its PDF rendition once its versions have loaded", () => {
    // The DOCX viewer cannot parse the binary Word format.
    renderPanel(vi.fn(), {
        doc: { ...doc, filename: "lease.doc", file_type: "doc" },
        versions: [
            {
                id: "v1",
                version_number: 1,
                source: "upload",
                created_at: "2026-09-01T00:00:00Z",
                filename: "lease.doc",
                file_type: "doc",
            },
        ],
    });

    expect(screen.getByTestId("pdf-view")).toBeInTheDocument();
    expect(
        screen.queryByRole("button", { name: "Viewer menu item" }),
    ).not.toBeInTheDocument();
});
