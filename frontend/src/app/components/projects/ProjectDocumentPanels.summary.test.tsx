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

function Viewer({
    activeTabId = "doc-1",
    currentVersion = "v1",
    opened = [{ documentId: "doc-1", filename: "Deed.docx" }],
}: {
    activeTabId?: string;
    currentVersion?: string;
    opened?: ProjectDocumentTab[];
}) {
    const [tabs, setTabs] = useState<ProjectDocumentTab[]>(opened);
    return (
        <ProjectDocumentPanels
            tabs={tabs}
            documents={documents.map((doc) => ({ ...doc, current_version_id: currentVersion }))}
            activeTabId={activeTabId}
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
    // The pill that was pressed is now inert: focus moves to the citation's card, not to the body.
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Citation" }));

    // Going back to «Resumen» is the same summary, not a new request.
    fireEvent.click(screen.getByRole("button", { name: "Summary" }));
    expect(screen.getByText(/Sale deed of a house\./)).toBeInTheDocument();
    expect(startDocumentSummary).toHaveBeenCalledTimes(1);
});

it("does not ask for a new version of a tab left on «Resumen» until that tab is on show again", async () => {
    vi.mocked(startDocumentSummary).mockClear().mockResolvedValue(state());
    const opened: ProjectDocumentTab[] = [
        { documentId: "doc-1", filename: "Deed.docx", view: "summary" },
        { documentId: "doc-2", filename: "Other.docx" },
    ];
    const { rerender } = render(<Viewer opened={opened} />);
    await screen.findByText(/Sale deed of a house\./);

    rerender(<Viewer opened={opened} activeTabId="doc-2" />);
    rerender(<Viewer opened={opened} activeTabId="doc-2" currentVersion="v2" />);
    expect(startDocumentSummary).toHaveBeenCalledExactlyOnceWith("doc-1", { auto: true, versionId: "v1" });

    rerender(<Viewer opened={opened} currentVersion="v2" />);
    await screen.findByText(/Sale deed of a house\./);
    expect(vi.mocked(startDocumentSummary).mock.calls).toEqual([
        ["doc-1", { auto: true, versionId: "v1" }],
        ["doc-1", { auto: true, versionId: "v2" }],
    ]);
});

it("only reads the summary of an earlier version", async () => {
    vi.mocked(startDocumentSummary).mockClear();
    vi.mocked(getDocumentSummary).mockResolvedValue(state());
    render(<Viewer opened={[{ documentId: "doc-1", filename: "Deed.docx", versionId: "v0", view: "summary" }]} />);
    await screen.findByText(/Sale deed of a house\./);
    expect(getDocumentSummary).toHaveBeenCalledWith("doc-1", "v0", expect.any(AbortSignal));
    expect(startDocumentSummary).not.toHaveBeenCalled();
});
