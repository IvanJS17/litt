import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getDocumentSummary, startDocumentSummary } from "@/app/lib/mikeApi";
import type { Document } from "@/app/components/shared/types";
import { state } from "@/app/components/shared/__fixtures__/documentSummary";
import { ProjectDocumentPanels, type ProjectDocumentTab } from "./ProjectDocumentPanels";

vi.mock("@/app/hooks/useTrainingVersionStatus", () => ({
    useTrainingVersionStatus: (_doc: string, versionId: string | null) => ({
        versionId,
        release: "released",
        canApprove: false,
        refresh: () => {},
    }),
}));
vi.mock("@/app/components/shared/ReviewFoundationsButton", () => ({ ReviewFoundationsButton: () => null }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    startDocumentSummary: vi.fn(),
    getDocumentSummary: vi.fn(),
}));
// Stands in for the editor: what was typed lives only in this DOM node.
vi.mock("@/app/components/shared/views/DocxView", () => ({
    DocxView: ({ quotes }: { quotes?: unknown }) => (
        <textarea aria-label="Editor" data-quotes={JSON.stringify(quotes ?? [])} />
    ),
}));

const documents = [
    { id: "doc-1", project_id: "p1", filename: "Deed.docx", file_type: "docx", current_version_id: "v1" },
] as unknown as Document[];

function Viewer() {
    const [tabs, setTabs] = useState<ProjectDocumentTab[]>([{ documentId: "doc-1", filename: "Deed.docx" }]);
    return (
        <ProjectDocumentPanels
            tabs={tabs}
            documents={documents}
            activeTabId="doc-1"
            onWarningDismiss={() => {}}
            onViewChange={(_, view) => setTabs((current) => current.map((tab) => ({ ...tab, view })))}
        />
    );
}

it("asks for the summary only when «Resumen» is picked, keeps the editor behind it, and a citation goes back to the page", async () => {
    vi.mocked(startDocumentSummary).mockResolvedValue(state());
    render(<Viewer />);
    const editor = screen.getByRole("textbox", { name: "Editor" });
    fireEvent.change(editor, { target: { value: "unsaved words" } });
    expect(startDocumentSummary).not.toHaveBeenCalled();
    expect(getDocumentSummary).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Summary" }));
    await screen.findByText(/Sale deed of a house\./);
    expect(startDocumentSummary).toHaveBeenCalledExactlyOnceWith("doc-1", { auto: true, versionId: "v1" });
    expect(editor).toBeInTheDocument();
    expect(editor).toHaveValue("unsaved words");
    expect(editor.closest("[data-document-page]")).toHaveClass("invisible");
    expect(editor.closest("[data-document-page]")).toHaveAttribute("inert");

    fireEvent.click(screen.getByRole("button", { name: "3, view citation" }));
    expect(screen.getByRole("button", { name: "Document" })).toHaveAttribute("aria-pressed", "true");
    expect(editor.closest("[data-document-page]")).not.toHaveClass("invisible");
    expect(editor).toHaveAttribute("data-quotes", JSON.stringify([{ page: 2, quote: "El precio pactado" }]));
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    expect(editor).toHaveValue("unsaved words");

    // Going back to «Resumen» is the same summary, not a new request.
    fireEvent.click(screen.getByRole("button", { name: "Summary" }));
    expect(screen.getByText(/Sale deed of a house\./)).toBeInTheDocument();
    expect(startDocumentSummary).toHaveBeenCalledTimes(1);
});
