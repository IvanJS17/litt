import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Document } from "@/app/components/shared/types";
import { downloadDocumentSummaryPdf, startDocumentSummary } from "@/app/lib/mikeApi";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { notifyError } from "@/app/lib/userFacingError";
import { DocumentSidePanel } from "./DocumentSidePanel";
import { state } from "./__fixtures__/documentSummary";

const pdf = vi.hoisted(() => ({ props: vi.fn() }));
vi.mock("@/app/components/shared/views/PdfView", () => ({
    PdfView: (props: unknown) => {
        pdf.props(props);
        return <div data-testid="pdf-view" />;
    },
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    startDocumentSummary: vi.fn(),
    getDocumentSummary: vi.fn(),
    downloadDocumentSummaryPdf: vi.fn(),
    getScanReading: vi.fn(async () => new Promise(() => undefined)),
}));

vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob: vi.fn() }));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: vi.fn(),
}));

const doc: Document = {
    id: "doc-1", project_id: "p1", filename: "escritura.pdf", file_type: "pdf", storage_path: "x", pdf_storage_path: null,
    size_bytes: 1024, page_count: 17, structure_tree: null, status: "ready", created_at: "2026-09-27T00:00:00Z",
};

function open() {
    return render(
        <DocumentSidePanel
            doc={doc} readOnly={false} versions={[]} versionsLoading={false} currentVersionId="v1" versionId="v1"
            onClose={vi.fn()} onLoadVersions={vi.fn()} onSelectVersion={vi.fn()} onDownloadDocument={vi.fn()}
            onDownloadVersion={vi.fn()} onRenameVersion={vi.fn()} onDeleteVersion={vi.fn()} onUploadNewVersion={vi.fn()}
            onReplaceVersion={vi.fn()} onDelete={vi.fn()}
        />,
    );
}

afterEach(() => {
    window.innerWidth = 1024;
    window.localStorage.clear();
    vi.clearAllMocks();
});

describe("the summary in the document panel", () => {
    it("starts the summary when the document opens, and a citation takes the viewer to its page and walks the others with ‹ ›", async () => {
        vi.mocked(startDocumentSummary).mockResolvedValue(state());
        open();
        await screen.findByText(/Sale deed of a house\./);
        expect(startDocumentSummary).toHaveBeenCalledWith("doc-1", { auto: true, versionId: "v1" });

        fireEvent.click(screen.getByRole("button", { name: "3, view citation" }));
        expect(pdf.props).toHaveBeenLastCalledWith(expect.objectContaining({ quotes: [{ page: 2, quote: "El precio pactado" }] }));
        expect(screen.getByText("3 of 3")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Previous citation" }));
        await waitFor(() => expect(screen.getByText("2 of 3")).toBeInTheDocument());
        fireEvent.click(screen.getByRole("button", { name: "Previous citation" }));
        expect(pdf.props).toHaveBeenLastCalledWith(expect.objectContaining({ quotes: [{ page: 1, quote: "Escritura pública número 4,872" }] }));
    });

    it("remembers the tab last used, and at 390 a citation goes to the document", async () => {
        vi.mocked(startDocumentSummary).mockResolvedValue(state());
        window.innerWidth = 390;
        open();
        await act(async () => undefined);
        // The phone selector comes first in the page; the tabs of the column are hidden at this width.
        fireEvent.click((await screen.findAllByRole("button", { name: "Summary" }))[0]);
        // The ··· menu has its own row under the selector at this width, with the version it speaks of.
        expect(screen.getByText("Version 2 · written by AI")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Summary options" })).toBeInTheDocument();
        fireEvent.click(await screen.findByRole("button", { name: "1, view citation" }));
        // The page the person is on is the document again, with its citation card above the page.
        expect(screen.getByText("1 of 3")).toBeInTheDocument();
        expect(pdf.props).toHaveBeenLastCalledWith(expect.objectContaining({ quotes: [{ page: 1, quote: "Escritura pública número 4,872" }] }));
        fireEvent.click(screen.getAllByRole("button", { name: "Details" })[0]);
        expect(window.localStorage.getItem("litt.documentPanelTab")).toBe("details");
    });

    it("downloads the summary as its own PDF from the menu, and says LandingAI Extract read the key data", async () => {
        const record = state().summary!;
        vi.mocked(startDocumentSummary).mockResolvedValue(state({ summary: { ...record, content: { ...record.content, extract: { status: "done" } } } }));
        const blob = new Blob(["%PDF"]);
        vi.mocked(downloadDocumentSummaryPdf).mockResolvedValue({ blob, filename: "Summary - escritura.pdf" });
        open();
        await screen.findByText("Key data: LandingAI Extract.");
        fireEvent.pointerDown(screen.getByRole("button", { name: "Summary options" }), { button: 0, ctrlKey: false });
        fireEvent.click(await screen.findByRole("menuitem", { name: "Download summary as PDF" }));
        await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(blob, "Summary - escritura.pdf"));
        expect(downloadDocumentSummaryPdf).toHaveBeenCalledWith("doc-1", "v1", "en-US");
    });

    it("says the PDF is being prepared, asks for it once, and says what failed", async () => {
        vi.mocked(startDocumentSummary).mockResolvedValue(state());
        let fail!: (error: Error) => void;
        vi.mocked(downloadDocumentSummaryPdf).mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
        open();
        await screen.findByText(/Sale deed of a house\./);
        const trigger = screen.getByRole("button", { name: "Summary options" });
        const menu = () => fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

        menu();
        fireEvent.click(await screen.findByRole("menuitem", { name: "Download summary as PDF" }));
        await waitFor(() => expect(trigger).toHaveAttribute("aria-busy", "true"));
        expect(trigger.querySelector(".animate-spin")).not.toBeNull();
        menu();
        const item = await screen.findByRole("menuitem", { name: "Preparing the PDF…" });
        expect(item).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(item);
        expect(downloadDocumentSummaryPdf).toHaveBeenCalledTimes(1);

        const error = new Error("busy");
        await act(async () => fail(error));
        expect(notifyError).toHaveBeenCalledWith(error, { action: "download the summary as a PDF" });
        expect(trigger).toHaveAttribute("aria-busy", "false");
    });
});
