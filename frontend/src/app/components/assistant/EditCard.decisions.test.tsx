import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { resolveDocumentEdit } = vi.hoisted(() => ({ resolveDocumentEdit: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    resolveDocumentEdit,
}));

import { MikeApiError } from "@/app/lib/mikeApi";
import { EditCard } from "./EditCard";

const annotation = {
    edit_id: "edit-1",
    document_id: "document-1",
    version_id: "version-1",
    change_id: "change-1",
    deleted_text: "2,5",
    inserted_text: "3,0",
    context_before: "La renta es de $1",
    context_after: "00.00 mensuales",
    // What the server's rewriter sends for a substitution (docxEditDisplay.ts).
    display_deleted: "$12,500.00",
    display_inserted: "$13,000.00",
    status: "pending" as const,
};
const refusal = (status: number, code: string | null = null) => new MikeApiError({ message: "No puedes editar este documento", status, code });

beforeEach(() => resolveDocumentEdit.mockReset());

describe("EditCard: only what the person can do, and nothing fails silently", () => {
    it("a reader sees the change and «View», no Accept or Reject, and the one gray line", () => {
        render(<EditCard annotation={annotation} canEdit={false} readOnlyNote onViewClick={vi.fn()} />);
        expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
        expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
        expect(screen.getByText("$13,000.00")).toBeInTheDocument();
        const note = screen.getByRole("status");
        expect(note).toHaveTextContent("You can only view these proposals; whoever edits the matter accepts or rejects them.");
        expect(note).toHaveClass("text-gray-600");
    });

    it("inside a group the card itself stays quiet: the group says it once", () => {
        render(<EditCard annotation={annotation} canEdit={false} />);
        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    });

    it("a refused decision (403) paints a gray line on the card, never red, and the card stays decidable", async () => {
        resolveDocumentEdit.mockRejectedValueOnce(refusal(403));
        const onError = vi.fn();
        render(<EditCard annotation={annotation} onError={onError} />);
        fireEvent.click(screen.getByRole("button", { name: "Accept" }));
        const line = await screen.findByRole("status");
        expect(line).toHaveTextContent("Couldn't save accept — reverted. You don't have permission to decide on changes in this matter.");
        // The server's own sentence (English or not) is never shown.
        expect(line).not.toHaveTextContent("No puedes editar este documento");
        expect(line).toHaveClass("text-gray-600");
        expect(line.className).not.toMatch(/red/);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(onError).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled());
    });

    it("a failure that may pass (server, network) is amber, for reject too, and the next attempt clears it", async () => {
        resolveDocumentEdit.mockRejectedValueOnce(refusal(500)).mockResolvedValueOnce({ ok: true, version_id: "v3", download_url: null, status: "rejected" });
        render(<EditCard annotation={annotation} />);
        fireEvent.click(screen.getByRole("button", { name: "Reject" }));
        const line = await screen.findByRole("status");
        expect(line).toHaveTextContent("Couldn't save reject — reverted.");
        expect(line).toHaveClass("text-warning");
        fireEvent.click(screen.getByRole("button", { name: "Reject" }));
        await waitFor(() => expect(screen.queryByText(/Couldn't save reject/)).toBeNull());
    });

    it("a change that waits for another says which to decide first, stays pending and keeps its buttons", async () => {
        resolveDocumentEdit.mockRejectedValueOnce(refusal(409, "decide_first"));
        const onResolved = vi.fn();
        render(<EditCard annotation={annotation} onResolved={onResolved} />);

        fireEvent.click(screen.getByRole("button", { name: "Accept" }));

        const line = await screen.findByRole("status");
        expect(line).toHaveTextContent("Couldn't save accept — reverted. This change was made on the text of another change that is still pending. Decide that one first; if you do not see its card, decide it in the document.");
        expect(line).toHaveClass("text-gray-600");
        expect(onResolved).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled());
        expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
    });

    it("shows the change as the whole figure: «$12,500.00 → $13,000.00», not the digits that differ", () => {
        const { container } = render(<EditCard annotation={annotation} />);
        expect(container.querySelector("del")).toHaveTextContent("$12,500.00");
        expect(container.querySelector("ins")).toHaveTextContent("$13,000.00");
        expect(container).toHaveTextContent(/\$12,500\.00 → replaced with\$13,000\.00/);
        expect(screen.getByText("replaced with")).toHaveClass("sr-only");
    });

    it("an answer from before the server sent the widening shows the plain minimal diff, never a guess from the context", () => {
        const { container } = render(<EditCard annotation={{ ...annotation, display_deleted: undefined, display_inserted: undefined }} />);
        expect(container.querySelector("del")).toHaveTextContent(/^2,5$/);
        expect(container.querySelector("ins")).toHaveTextContent(/^3,0$/);
    });

    it("a pure insertion or deletion shows one side only, without an arrow", () => {
        const { container, rerender } = render(<EditCard annotation={{ ...annotation, deleted_text: "", inserted_text: "Nueva cláusula.", context_before: "", context_after: "", display_deleted: undefined, display_inserted: undefined }} />);
        expect(container.querySelector("del")).toBeNull();
        expect(container).not.toHaveTextContent("→");
        rerender(<EditCard annotation={{ ...annotation, deleted_text: "Vieja cláusula.", inserted_text: "", context_before: "", context_after: "", display_deleted: undefined, display_inserted: undefined }} />);
        expect(container.querySelector("ins")).toBeNull();
        expect(container.querySelector("del")).toHaveTextContent("Vieja cláusula.");
    });
});

describe("EditCard: the change the server had already closed", () => {
    // Protects: the person is told why the card closed, never that it «was already rejected», and no error.
    it("a click leaves the card closed with its reason and no decision to take", async () => {
        resolveDocumentEdit.mockResolvedValueOnce({ ok: true, already_resolved: true, status: "gone", version_id: "v3", download_url: null });
        const onError = vi.fn();
        render(<EditCard annotation={{ ...annotation, edit_id: "edit-closed" }} onError={onError} />);
        fireEvent.click(screen.getByRole("button", { name: "Reject" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: /Reject/ })).toBeNull());
        expect(screen.queryByRole("button", { name: /Accept/ })).toBeNull();
        expect(screen.getByRole("status")).toHaveTextContent(
            "LiTT can no longer find this change, as it proposed it, in the file that became the current version. It was closed without being accepted or rejected.",
        );
        expect(screen.queryByText(/already/)).toBeNull();
        expect(onError).not.toHaveBeenCalled();
    });
});
