import { createRef } from "react";
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import { ToastViewportUI, clearToasts } from "@mike/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
    Document,
    Folder as ProjectFolder,
} from "@/app/components/shared/types";
import { ProjectExplorer, type ProjectExplorerHandle } from "./ProjectExplorer";

afterEach(() => {
    if (vi.isFakeTimers()) vi.runOnlyPendingTimers();
    vi.useRealTimers();
});

describe("ProjectExplorer uploads", () => {
    it("shows pending uploads as rows inside the rounded explorer outline", () => {
        render(
            <ProjectExplorer
                projectName="Matter files"
                documents={[]}
                onDocClick={vi.fn()}
                uploadingDocuments={[
                    { clientId: "upload-1", filename: "evidence.pdf" },
                ]}
            />,
        );

        const uploadRow = screen.getByRole("status", {
            name: "Uploading evidence.pdf",
        });
        expect(uploadRow).toBeVisible();
        expect(uploadRow.lastElementChild).toHaveClass("animate-spin");
        expect(uploadRow.querySelector("img")).toHaveClass("grayscale", "opacity-35");
        expect(uploadRow).not.toHaveTextContent("Uploading…");
        expect(uploadRow).toHaveStyle({ paddingLeft: "8px" });
        expect(screen.getByText("Matter files")).toHaveClass("font-semibold");
        expect(screen.queryByText("No documents in this project.")).toBeNull();
        expect(screen.getByRole("list")).toHaveClass(
            "rounded-bl-2xl",
            "rounded-br-lg",
        );
    });
});

describe("ProjectExplorer names", () => {
    it("shows long names on up to two lines with the full name in a title", () => {
        const projectName = "Arrendamiento Bajío 2026 — revisión integral de anexos";
        const folderName = "Anexos y correspondencia con la contraparte inmobiliaria";
        const filename = "Contrato de arrendamiento comercial Bajío 2026 — revisión integral.docx";
        render(
            <ProjectExplorer
                projectName={projectName}
                folders={[{ id: "folder-1", name: folderName, parent_folder_id: null } as ProjectFolder]}
                documents={[{ id: "doc-1", filename, file_type: "docx", folder_id: null } as Document]}
                onDocClick={vi.fn()}
            />,
        );
        for (const name of [projectName, folderName, filename]) {
            const label = screen.getByText(name);
            expect(label).toHaveAttribute("title", name);
            expect(label).toHaveClass("line-clamp-2");
            expect(label).not.toHaveClass("truncate");
        }
    });
});

describe("ProjectExplorer actions", () => {
    it("downloads a document from its context menu without opening it", () => {
        const document = { id: "doc-1", filename: "Draft.docx", file_type: "docx", folder_id: null } as Document;
        const onDownloadDoc = vi.fn().mockResolvedValue(undefined);
        const onDocClick = vi.fn();
        render(<ProjectExplorer documents={[document]} onDocClick={onDocClick} onDownloadDoc={onDownloadDoc} />);
        fireEvent.contextMenu(screen.getByText("Draft.docx"));
        fireEvent.click(screen.getByRole("menuitem", { name: "Download" }));
        expect(onDownloadDoc).toHaveBeenCalledWith(document);
        expect(onDocClick).not.toHaveBeenCalled();
        expect(screen.queryByRole("menuitem", { name: "Download" })).toBeNull();
    });

    // LiTT training (W3): a pasante's held draft is marked and not downloadable.
    it("marks a held document in plain text and shows its download disabled, with the reason", () => {
        const document = { id: "doc-1", filename: "Draft.docx", file_type: "docx", folder_id: null, training_held: true } as Document;
        render(<ProjectExplorer documents={[document]} onDocClick={vi.fn()} onDownloadDoc={vi.fn()} />);
        expect(screen.getByText("Intern draft, pending approval")).toBeInTheDocument();
        fireEvent.contextMenu(screen.getByText("Draft.docx"));
        // Listed but disabled, with the reason: never silently dropped.
        const download = screen.getByRole("menuitem", { name: "Download" });
        expect(download).toHaveAttribute("aria-disabled", "true");
        expect(download).toHaveAttribute("title", "Needs your mentor's approval");
    });

    it("offers a folder download and disables it while another download starts", () => {
        const folder = { id: "folder-1", name: "Drafts", parent_folder_id: null } as ProjectFolder;
        const onDownloadFolder = vi.fn().mockResolvedValue(undefined);
        const { rerender } = render(<ProjectExplorer documents={[]} folders={[folder]} onDocClick={vi.fn()} onDownloadFolder={onDownloadFolder} downloading />);
        fireEvent.contextMenu(screen.getByText("Drafts"));
        expect(screen.getByRole("menuitem", { name: "Download" })).toHaveAttribute("aria-disabled", "true");
        rerender(<ProjectExplorer documents={[]} folders={[folder]} onDocClick={vi.fn()} onDownloadFolder={onDownloadFolder} />);
        fireEvent.click(screen.getByRole("menuitem", { name: "Download" }));
        expect(onDownloadFolder).toHaveBeenCalledWith(folder);
    });

    it("allows documents to be copied to chat or moved within the explorer", () => {
        vi.useFakeTimers();
        render(
            <ProjectExplorer
                documents={[
                    {
                        id: "doc-1",
                        filename: "Draft.docx",
                        file_type: "docx",
                        folder_id: null,
                    } as Document,
                ]}
                onDocClick={vi.fn()}
            />,
        );

        const dataTransfer = {
            effectAllowed: "none",
            setData: vi.fn(),
            setDragImage: vi.fn(),
        };
        fireEvent.dragStart(screen.getByRole("button", { name: /Draft\.docx/ }), {
            dataTransfer,
        });

        expect(dataTransfer.setData).toHaveBeenCalledWith(
            "application/mike-doc",
            "doc-1",
        );
        expect(dataTransfer.effectAllowed).toBe("copyMove");
        expect(dataTransfer.setDragImage).toHaveBeenCalledOnce();
        const [preview] = dataTransfer.setDragImage.mock.calls[0] as [HTMLElement];
        expect(preview).toHaveClass("liquid-glass-float");
        expect(preview.style.clipPath).toBe("inset(0 round var(--radius))");
        expect((preview.firstElementChild as HTMLElement).style.backgroundColor).toBe("transparent");
        expect(preview).toHaveTextContent("Draft.docx");
    });

    it("uses a rounded folder drag preview without including expanded children", () => {
        vi.useFakeTimers();
        render(<ProjectExplorer documents={[{ id: "doc", filename: "Child.pdf", folder_id: "folder" } as Document]}
            folders={[{ id: "folder", name: "Drafts", parent_folder_id: null } as ProjectFolder]} onDocClick={vi.fn()} />);
        fireEvent.click(screen.getByText("Drafts"));
        const dataTransfer = { effectAllowed: "none", setData: vi.fn(), setDragImage: vi.fn() };
        fireEvent.dragStart(screen.getByText("Drafts").closest("div[draggable]")!, { dataTransfer });
        const [preview] = dataTransfer.setDragImage.mock.calls[0] as [HTMLElement];
        expect(preview).toHaveClass("liquid-glass-float");
        expect(preview.style.borderRadius).toBe("var(--radius)");
        expect(preview).toHaveTextContent("Drafts");
        expect(preview).not.toHaveTextContent("Child.pdf");
        expect(dataTransfer.effectAllowed).toBe("move");
    });

    it("starts a root subfolder from the explorer header action", () => {
        const ref = createRef<ProjectExplorerHandle>();
        render(
            <ProjectExplorer
                ref={ref}
                documents={[]}
                onDocClick={vi.fn()}
                onCreateFolder={vi.fn()}
            />,
        );

        act(() => ref.current?.createRootFolder());

        expect(screen.getByPlaceholderText("Folder name")).toBeVisible();
    });

    it("shows rename and creates a subfolder inside the selected folder", async () => {
        const onCreateFolder = vi.fn().mockResolvedValue(undefined);
        render(
            <ProjectExplorer
                documents={[]}
                folders={[
                    {
                        id: "folder-1",
                        name: "Drafts",
                        parent_folder_id: null,
                    } as ProjectFolder,
                ]}
                onDocClick={vi.fn()}
                onCreateFolder={onCreateFolder}
                onRenameFolder={vi.fn()}
            />,
        );

        fireEvent.contextMenu(screen.getByText("Drafts"));

        expect(screen.getByRole("menuitem", { name: "Rename" })).toBeVisible();
        fireEvent.click(screen.getByRole("menuitem", { name: "New subfolder" }));
        const input = screen.getByPlaceholderText("Folder name");
        fireEvent.change(input, { target: { value: "Revisions" } });
        fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() =>
            expect(onCreateFolder).toHaveBeenCalledWith(
                "folder-1",
                "Revisions",
            ),
        );
    });

    it("reaches file and folder rows with the keyboard", () => {
        const document = {
            id: "doc-1",
            filename: "Draft.docx",
            file_type: "docx",
            folder_id: null,
        } as Document;
        const folder = {
            id: "folder",
            name: "Drafts",
            parent_folder_id: null,
        } as ProjectFolder;
        const onDocClick = vi.fn();
        render(
            <ProjectExplorer
                documents={[document]}
                folders={[folder]}
                onDocClick={onDocClick}
            />,
        );

        const file = screen.getByRole("button", { name: /Draft\.docx/ });
        file.focus();
        expect(file).toHaveFocus();
        expect(file).toHaveClass("focus-visible:ring-focus");
        fireEvent.keyDown(file, { key: "Enter" });
        fireEvent.keyDown(file, { key: " " });
        fireEvent.keyDown(file, { key: "a" });
        expect(onDocClick).toHaveBeenCalledTimes(2);

        const row = screen.getByRole("button", { name: /Drafts/ });
        expect(row).toHaveAttribute("aria-expanded", "false");
        fireEvent.keyDown(row, { key: "Enter" });
        expect(row).toHaveAttribute("aria-expanded", "true");
    });

    it("opens a file in the document view or adds it to chat from its context menu", () => {
        const document = {
            id: "doc-1",
            filename: "Draft.docx",
            file_type: "docx",
            folder_id: null,
        } as Document;
        const onDocClick = vi.fn();
        const onAddToChat = vi.fn();
        render(
            <ProjectExplorer
                documents={[document]}
                onDocClick={onDocClick}
                onAddToChat={onAddToChat}
            />,
        );

        fireEvent.contextMenu(screen.getByText("Draft.docx"));
        fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
        expect(onDocClick).toHaveBeenCalledWith(document);
        expect(screen.queryByRole("menuitem", { name: "Open" })).toBeNull();

        fireEvent.contextMenu(screen.getByText("Draft.docx"));
        fireEvent.click(screen.getByRole("menuitem", { name: "Add to chat" }));
        expect(onAddToChat).toHaveBeenCalledWith(document);
    });

    it("disables add to chat for a read-only composer", () => {
        render(
            <ProjectExplorer
                documents={[
                    {
                        id: "doc-1",
                        filename: "Draft.docx",
                        file_type: "docx",
                        folder_id: null,
                    } as Document,
                ]}
                onDocClick={vi.fn()}
                onAddToChat={vi.fn()}
                addToChatDisabled
            />,
        );
        fireEvent.contextMenu(screen.getByText("Draft.docx"));
        expect(
            screen.getByRole("menuitem", { name: "Add to chat" }),
        ).toHaveAttribute("aria-disabled", "true");
    });

    it("renames a file without offering new subfolder", async () => {
        const onRenameDoc = vi.fn().mockResolvedValue(undefined);
        render(
            <ProjectExplorer
                documents={[
                    {
                        id: "doc-1",
                        filename: "Draft.docx",
                        file_type: "docx",
                        folder_id: null,
                    } as Document,
                ]}
                onDocClick={vi.fn()}
                onCreateFolder={vi.fn()}
                onRenameDoc={onRenameDoc}
            />,
        );

        fireEvent.contextMenu(screen.getByText("Draft.docx"));
        expect(
            screen.queryByRole("menuitem", { name: "New subfolder" }),
        ).toBeNull();
        fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

        const input = screen.getByDisplayValue("Draft.docx");
        fireEvent.change(input, { target: { value: "Final.docx" } });
        fireEvent.keyDown(input, { key: "Enter" });

        await waitFor(() =>
            expect(onRenameDoc).toHaveBeenCalledWith("doc-1", "Final.docx"),
        );
    });
});

describe("ProjectExplorer moves", () => {
    afterEach(() => {
        clearToasts();
    });

    it("says a dropped document did not move and offers a Retry", async () => {
        // The drop is fired as `void handleDropOnTarget(...)`: an unhandled
        // rejection used to be the only trace of a move that never happened.
        const onMoveDoc = vi.fn().mockRejectedValue(new Error("boom"));
        render(
            <>
                <ProjectExplorer
                    documents={[
                        {
                            id: "doc-1",
                            filename: "Draft.docx",
                            folder_id: null,
                        } as Document,
                    ]}
                    folders={[
                        {
                            id: "folder-1",
                            name: "Drafts",
                            parent_folder_id: null,
                        } as ProjectFolder,
                    ]}
                    onDocClick={vi.fn()}
                    onMoveDoc={onMoveDoc}
                />
                <ToastViewportUI />
            </>,
        );

        const dataTransfer = {
            types: ["application/mike-doc"],
            getData: (type: string) =>
                type === "application/mike-doc" ? "doc-1" : "",
        };
        fireEvent.drop(screen.getByText("Drafts").closest("div[draggable]")!, {
            dataTransfer,
        });

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Couldn't move this document");
        expect(onMoveDoc).toHaveBeenCalledWith("doc-1", "folder-1");

        onMoveDoc.mockClear();
        onMoveDoc.mockResolvedValue(undefined);
        fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
        await waitFor(() =>
            expect(onMoveDoc).toHaveBeenCalledWith("doc-1", "folder-1"),
        );
    });
});
