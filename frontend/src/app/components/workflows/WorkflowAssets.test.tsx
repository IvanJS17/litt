import { act, createRef } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastViewportUI, clearToasts } from "@mike/ui";
import type { Document } from "../shared/types";
import { MikeApiError } from "@/app/lib/mikeApi";
import { stepUpCancelled } from "@/app/lib/stepUpRunner";
import { WorkflowAssets, type WorkflowAssetsHandle } from "./WorkflowAssets";

const {
    copyDocumentsToWorkflowAssets,
    listWorkflowAssets,
    uploadWorkflowAssets,
    deleteWorkflowAsset,
} = vi.hoisted(() => ({
    copyDocumentsToWorkflowAssets: vi.fn(),
    listWorkflowAssets: vi.fn(),
    uploadWorkflowAssets: vi.fn(),
    deleteWorkflowAsset: vi.fn(),
}));

vi.mock("@/app/lib/mikeApi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/app/lib/mikeApi")>();
    return {
        ...actual,
        copyDocumentsToWorkflowAssets,
        listWorkflowAssets,
        uploadWorkflowAssets,
        deleteWorkflowAsset,
    };
});

vi.mock("../shared/DocumentSidePanel", () => ({
    DocumentSidePanel: ({ doc }: { doc: Document | null }) =>
        doc ? (
            <div data-testid="document-side-panel">{doc.filename}</div>
        ) : null,
}));

describe("WorkflowAssets", () => {
    afterEach(() => clearToasts());

    beforeEach(() => {
        clearToasts();
        vi.clearAllMocks();
        listWorkflowAssets.mockResolvedValue([
            {
                id: "reference-1",
                workflow_id: "workflow-1",
                filename: "Precedent.docx",
                file_type: "docx",
                size_bytes: 42,
                created_at: "2026-08-28T00:00:00.000Z",
                updated_at: "2026-08-28T00:00:00.000Z",
            },
        ]);
        copyDocumentsToWorkflowAssets.mockResolvedValue([
            {
                id: "asset-2",
                workflow_id: "workflow-1",
                filename: "Saved file.pdf",
                file_type: "pdf",
                size_bytes: 84,
                created_at: "2026-08-28T00:00:00.000Z",
                updated_at: "2026-08-28T00:00:00.000Z",
            },
        ]);
    });

    it("opens an asset in the document side panel when its row is clicked", async () => {
        const user = userEvent.setup();
        render(
            <WorkflowAssets workflowId="workflow-1" readOnly={false} />,
        );

        await waitFor(() =>
            expect(screen.getByText("Precedent.docx")).toBeVisible(),
        );
        await user.click(screen.getByText("Precedent.docx"));

        expect(screen.getByTestId("document-side-panel")).toHaveTextContent(
            "Precedent.docx",
        );
    });

    describe("selection", () => {
        const asset = (id: string, filename: string) => ({
            id,
            workflow_id: "workflow-1",
            filename,
            file_type: "docx",
            size_bytes: 42,
            created_at: "2026-08-28T00:00:00.000Z",
            updated_at: "2026-08-28T00:00:00.000Z",
        });
        beforeEach(() => {
            listWorkflowAssets.mockResolvedValue([
                asset("a1", "One.docx"),
                asset("a2", "Two.docx"),
                asset("a3", "Three.docx"),
            ]);
            deleteWorkflowAsset.mockResolvedValue(undefined);
        });

        it("selects with row checkboxes and a select-all box, without opening the document", async () => {
            const user = userEvent.setup();
            render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
            await screen.findByText("One.docx");

            await user.click(screen.getByRole("checkbox", { name: "Select One.docx" }));
            expect(screen.getByRole("checkbox", { name: "Select One.docx" })).toBeChecked();
            expect(screen.getByRole("checkbox", { name: "Select all assets" })).toBePartiallyChecked();
            expect(screen.queryByTestId("document-side-panel")).toBeNull();

            await user.click(screen.getByRole("checkbox", { name: "Select all assets" }));
            for (const name of ["One", "Two", "Three"]) {
                expect(screen.getByRole("checkbox", { name: `Select ${name}.docx` })).toBeChecked();
            }
            await user.click(screen.getByRole("checkbox", { name: "Select all assets" }));
            expect(screen.getByRole("checkbox", { name: "Select Two.docx" })).not.toBeChecked();
        });

        it("selects a range with shift and adds a row with ctrl, instead of opening", async () => {
            const user = userEvent.setup();
            render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
            await screen.findByText("One.docx");

            await user.click(screen.getByRole("checkbox", { name: "Select One.docx" }));
            await user.keyboard("{Shift>}");
            await user.click(screen.getByText("Two.docx"));
            await user.keyboard("{/Shift}");
            expect(screen.getByRole("checkbox", { name: "Select Two.docx" })).toBeChecked();
            expect(screen.getByRole("checkbox", { name: "Select Three.docx" })).not.toBeChecked();
            await user.keyboard("{Control>}");
            await user.click(screen.getByText("Three.docx"));
            await user.keyboard("{/Control}");
            for (const name of ["One", "Two", "Three"]) {
                expect(screen.getByRole("checkbox", { name: `Select ${name}.docx` })).toBeChecked();
            }
            expect(screen.queryByTestId("document-side-panel")).toBeNull();
        });

        it("draws the Actions menu in the page's toolbar slot while assets are selected, and deletes the selection after confirming", async () => {
            const user = userEvent.setup();
            const slot = document.createElement("div");
            document.body.append(slot);
            const onHasSelectionChange = vi.fn();
            render(
                <WorkflowAssets
                    workflowId="workflow-1"
                    readOnly={false}
                    toolbarActionsContainer={slot}
                    onHasSelectionChange={onHasSelectionChange}
                />,
            );
            await screen.findByText("One.docx");
            expect(slot).toBeEmptyDOMElement();

            await user.click(screen.getByRole("checkbox", { name: "Select One.docx" }));
            await user.click(screen.getByRole("checkbox", { name: "Select Two.docx" }));
            expect(onHasSelectionChange).toHaveBeenLastCalledWith(true);
            await user.click(within(slot).getByRole("button", { name: "Actions" }));
            await user.click(await screen.findByRole("menuitem", { name: "Delete 2 assets" }));

            const confirm = await screen.findByRole("dialog", { name: "Delete 2 assets" });
            expect(confirm).toHaveTextContent("2 assets will be permanently deleted.");
            await user.click(within(confirm).getByRole("button", { name: "Delete" }));
            await waitFor(() => expect(deleteWorkflowAsset).toHaveBeenCalledTimes(2));
            await waitFor(() => expect(screen.queryByText("One.docx")).toBeNull());
            expect(screen.getByText("Three.docx")).toBeVisible();
            expect(onHasSelectionChange).toHaveBeenLastCalledWith(false);
            slot.remove();
        });

        it("keeps an asset the server refuses to delete, as a single delete would, and removes the rest", async () => {
            const user = userEvent.setup();
            // The same per-asset request as a single delete: the server decides.
            deleteWorkflowAsset.mockImplementation(async (_workflowId: string, assetId: string) => {
                if (assetId === "a2") {
                    throw new MikeApiError({ message: "Forbidden", status: 403 });
                }
            });
            render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
            await screen.findByText("One.docx");
            await user.click(screen.getByRole("checkbox", { name: "Select all assets" }));
            fireEvent.contextMenu(screen.getByText("One.docx"));
            await user.click(await screen.findByRole("menuitem", { name: "Delete 3 assets" }));
            await user.click(
                within(await screen.findByRole("dialog", { name: "Delete 3 assets" })).getByRole("button", { name: "Delete" }),
            );
            expect(await screen.findByRole("alert")).toHaveTextContent("1 of 3 assets could not be deleted.");
            expect(deleteWorkflowAsset).toHaveBeenCalledTimes(3);
            expect(deleteWorkflowAsset).toHaveBeenCalledWith("workflow-1", "a2");
            await waitFor(() => expect(screen.queryByText("One.docx")).toBeNull());
            expect(screen.queryByText("Three.docx")).toBeNull();
            expect(screen.getByText("Two.docx")).toBeVisible();
        });

        it("ends in silence when the code prompt is cancelled on a single delete: no red alert, the asset stays", async () => {
            const user = userEvent.setup();
            deleteWorkflowAsset.mockRejectedValue(stepUpCancelled());
            render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
            await screen.findByText("One.docx");
            await user.click(screen.getByRole("checkbox", { name: "Select One.docx" }));
            fireEvent.contextMenu(screen.getByText("One.docx"));
            await user.click(await screen.findByRole("menuitem", { name: /^Delete/ }));
            await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
            await waitFor(() => expect(deleteWorkflowAsset).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
            expect(screen.queryByRole("alert")).toBeNull();
            expect(screen.getByText("One.docx")).toBeVisible();
        });

        it("stops the whole batch at the first cancelled code prompt: one prompt, no red alert, every asset stays", async () => {
            const user = userEvent.setup();
            deleteWorkflowAsset.mockRejectedValue(stepUpCancelled());
            render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
            await screen.findByText("One.docx");
            await user.click(screen.getByRole("checkbox", { name: "Select all assets" }));
            fireEvent.contextMenu(screen.getByText("One.docx"));
            await user.click(await screen.findByRole("menuitem", { name: "Delete 3 assets" }));
            await user.click(within(await screen.findByRole("dialog", { name: "Delete 3 assets" })).getByRole("button", { name: "Delete" }));
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
            expect(screen.queryByRole("alert")).toBeNull();
            for (const name of ["One.docx", "Two.docx", "Three.docx"]) expect(screen.getByText(name)).toBeVisible();
        });

        it("reports how many of the selection could not be deleted", async () => {
            const user = userEvent.setup();
            deleteWorkflowAsset.mockRejectedValueOnce(new Error("nope"));
            render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
            await screen.findByText("One.docx");
            await user.click(screen.getByRole("checkbox", { name: "Select all assets" }));
            fireEvent.contextMenu(screen.getByText("One.docx"));
            await user.click(await screen.findByRole("menuitem", { name: "Delete 3 assets" }));
            await user.click(
                within(await screen.findByRole("dialog", { name: "Delete 3 assets" })).getByRole("button", { name: "Delete" }),
            );
            expect(await screen.findByRole("alert")).toHaveTextContent("1 of 3 assets could not be deleted.");
        });
    });

    // LiTT training (W3): a pasante's copied draft is marked in its row.
    it("marks a held asset in plain text in its row", async () => {
        listWorkflowAssets.mockResolvedValue([
            {
                id: "reference-1",
                workflow_id: "workflow-1",
                filename: "Precedent.docx",
                file_type: "docx",
                size_bytes: 42,
                training_held: true,
                created_at: "2026-08-28T00:00:00.000Z",
                updated_at: "2026-08-28T00:00:00.000Z",
            },
        ]);
        render(<WorkflowAssets workflowId="workflow-1" readOnly={false} />);
        expect(
            await screen.findByText("Intern draft, pending approval"),
        ).toBeVisible();
    });

    it("copies selected saved documents into the workflow assets", async () => {
        const ref = createRef<WorkflowAssetsHandle>();
        render(
            <WorkflowAssets
                ref={ref}
                workflowId="workflow-1"
                readOnly={false}
            />,
        );
        await screen.findByText("Precedent.docx");

        act(() => {
            ref.current?.addSavedDocuments([
                { id: "saved-document-1" } as Document,
            ]);
        });

        await waitFor(() =>
            expect(copyDocumentsToWorkflowAssets).toHaveBeenCalledWith(
                "workflow-1",
                ["saved-document-1"],
            ),
        );
        expect(await screen.findByText("Saved file.pdf")).toBeVisible();
    });

    it("explains why a pasante's draft cannot be added to a personal workflow", async () => {
        // R1: a 409 with its own code, not "Unable to add saved files.".
        const { MikeApiError } = await import("@/app/lib/mikeApi");
        const detail =
            "Este archivo es un borrador de pasante y solo puede copiarse a un workflow de una organización, donde alguien pueda aprobarlo.";
        copyDocumentsToWorkflowAssets.mockRejectedValueOnce(
            new MikeApiError({
                message: detail,
                status: 409,
                code: "training_copy_needs_organization",
            }),
        );
        const ref = createRef<WorkflowAssetsHandle>();
        render(
            <WorkflowAssets ref={ref} workflowId="workflow-1" readOnly={false} />,
        );
        await screen.findByText("Precedent.docx");

        act(() => {
            ref.current?.addSavedDocuments([{ id: "draft-1" } as Document]);
        });

        expect(await screen.findByText(detail)).toBeVisible();
        expect(screen.queryByText("Unable to add saved files.")).toBeNull();
    });

    it("names the files an upload batch dropped and retries only those", async () => {
        const user = userEvent.setup();
        uploadWorkflowAssets.mockResolvedValue([
            {
                clientId: "c1",
                filename: "Good.pdf",
                status: "completed",
                result: {
                    id: "asset-3",
                    filename: "Good.pdf",
                    file_type: "pdf",
                    size_bytes: 1,
                    created_at: "2026-08-28T00:00:00.000Z",
                    updated_at: "2026-08-28T00:00:00.000Z",
                },
                errorCode: null,
            },
            {
                clientId: "c2",
                filename: "Bad.pdf",
                status: "error",
                result: null,
                errorCode: null,
            },
        ]);
        const ref = createRef<WorkflowAssetsHandle>();
        render(
            <>
                <WorkflowAssets
                    ref={ref}
                    workflowId="workflow-1"
                    readOnly={false}
                />
                <ToastViewportUI />
            </>,
        );
        await screen.findByText("Precedent.docx");

        act(() => {
            ref.current?.uploadFiles([
                new File(["a"], "Good.pdf", { type: "application/pdf" }),
                new File(["b"], "Bad.pdf", { type: "application/pdf" }),
            ]);
        });

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Couldn't upload 1 of 2 files");
        expect(alert).toHaveTextContent(
            "Bad.pdf could not be uploaded. Please try again.",
        );

        uploadWorkflowAssets.mockClear();
        uploadWorkflowAssets.mockResolvedValue([]);
        await user.click(screen.getByRole("button", { name: "Retry" }));

        await waitFor(() =>
            expect(uploadWorkflowAssets).toHaveBeenCalledWith("workflow-1", [
                { file: expect.objectContaining({ name: "Bad.pdf" }) },
            ]),
        );
    });

    it("reports a whole upload batch that never reached the server", async () => {
        uploadWorkflowAssets.mockRejectedValue(new TypeError("Failed to fetch"));
        const ref = createRef<WorkflowAssetsHandle>();
        render(
            <>
                <WorkflowAssets
                    ref={ref}
                    workflowId="workflow-1"
                    readOnly={false}
                />
                <ToastViewportUI />
            </>,
        );
        await screen.findByText("Precedent.docx");

        act(() => {
            ref.current?.uploadFiles([
                new File(["a"], "Dropped.pdf", { type: "application/pdf" }),
            ]);
        });

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Couldn't upload this file");
        expect(alert).not.toHaveTextContent("Failed to fetch");
    });
    it("reports a file refused as not a PDF, without a Retry that would resend it", async () => {
        const refused = new File(["plain text"], "Notes.pdf", { type: "application/pdf" });
        uploadWorkflowAssets.mockResolvedValueOnce([
          {clientId: "1", filename: refused.name, status: "error", result: null, errorCode: "invalid_pdf_file"},
        ]);
        const ref = createRef<WorkflowAssetsHandle>();
        render(<><WorkflowAssets ref={ref} workflowId="workflow-1" readOnly={false}/><ToastViewportUI/></>);
        await screen.findByText("Precedent.docx");
        act(() => { ref.current?.uploadFiles([refused]); });
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("Notes.pdf is not a valid PDF file.");
        expect(screen.queryByRole("button", {name: "Retry"})).toBeNull();
        expect(uploadWorkflowAssets).toHaveBeenCalledTimes(1);
    });
    it("retry does not resend the successful same-name file", async () => {
        const user = userEvent.setup();
        const good = new File(["good"], "Contract.pdf", { type: "application/pdf" });
        const bad = new File(["bad"], "Contract.pdf", { type: "application/pdf" });
        uploadWorkflowAssets.mockResolvedValueOnce([
          {clientId: "1", filename: good.name, status: "completed", result: {id: "landed", filename: good.name}, errorCode: null},
          {clientId: "2", filename: bad.name, status: "error", result: null, errorCode: null},
        ]).mockResolvedValue([]);
        const ref = createRef<WorkflowAssetsHandle>();
        render(<><WorkflowAssets ref={ref} workflowId="workflow-1" readOnly={false}/><ToastViewportUI/></>);
        await screen.findByText("Precedent.docx");
        act(() => { ref.current?.uploadFiles([good,bad]); });
        await screen.findByRole("alert");
        await user.click(screen.getByRole("button", {name: "Retry"}));
        await waitFor(() => expect(uploadWorkflowAssets).toHaveBeenCalledTimes(2));
        expect(uploadWorkflowAssets.mock.calls[1][1]).toHaveLength(1);
        expect(uploadWorkflowAssets.mock.calls[1][1][0].file).toBe(bad);
    });

});
