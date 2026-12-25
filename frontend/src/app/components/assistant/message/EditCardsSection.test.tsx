import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MikeApiError } from "@/app/lib/mikeApi";
import { EditCardsSection } from "./EditCardsSection";

const { resolveDocumentEdit } = vi.hoisted(() => ({
    resolveDocumentEdit: vi.fn(),
}));

vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    resolveDocumentEdit,
}));

const annotation = {
    edit_id: "edit-1",
    document_id: "document-1",
    version_id: "version-1",
    change_id: "change-1",
    deleted_text: "old text",
    inserted_text: "new text",
    status: "pending" as const,
};

describe("EditCardsSection", () => {
    beforeEach(() => {
        resolveDocumentEdit.mockReset();
    });

    it("has no View action of its own: viewing a change is each card's", () => {
        render(
            <EditCardsSection
                pending={[{ annotation, filename: "agreement.docx" }]}
                filenameByDocId={
                    new Map([["document-1", "agreement.docx"]])
                }
                cards={[
                    <div key="one">First change</div>,
                    <div key="two">Second change</div>,
                ]}
                resolvedCount={0}
            />,
        );

        expect(screen.getByRole("button", { name: "Accept all" })).toBeVisible();
        expect(screen.queryByRole("button", { name: "View" })).toBeNull();
    });

    it.each([
        ["accept", "Accept all", "Accepting all..."],
        ["reject", "Reject all", "Rejecting all..."],
    ] as const)(
        "shows the %s-all action while the bulk request is pending",
        async (verb, idleLabel, busyLabel) => {
            let finish!: (value: unknown) => void;
            resolveDocumentEdit.mockReturnValueOnce(
                new Promise((resolve) => {
                    finish = resolve;
                }),
            );
            const onResolved = vi.fn();

            render(
                <EditCardsSection
                    pending={[{ annotation, filename: "agreement.docx" }]}
                    filenameByDocId={
                        new Map([["document-1", "agreement.docx"]])
                    }
                    cards={[
                        <div key="one">First change</div>,
                        <div key="two">Second change</div>,
                    ]}
                    resolvedCount={0}
                    onResolved={onResolved}
                />,
            );

            fireEvent.click(
                screen.getByRole("button", { name: idleLabel }),
            );
            expect(
                screen.getByRole("button", { name: busyLabel }),
            ).toBeDisabled();
            expect(
                screen.getByRole("button", {
                    name: verb === "accept" ? "Reject all" : "Accept all",
                }),
            ).toBeDisabled();

            finish({
                status: verb === "accept" ? "accepted" : "rejected",
                version_id: "version-2",
                download_url: null,
            });

            await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
            expect(
                screen.getByRole("button", { name: idleLabel }),
            ).toBeEnabled();
        },
    );

    const render2 = (props: Partial<React.ComponentProps<typeof EditCardsSection>> = {}) =>
        render(
            <EditCardsSection
                pending={[{ annotation, filename: "agreement.docx" }]}
                filenameByDocId={new Map([["document-1", "agreement.docx"]])}
                cards={[<div key="one">First change</div>, <div key="two">Second change</div>]}
                resolvedCount={0}
                {...props}
            />,
        );

    it("a reader gets no bulk actions, the cards, and one gray line on top", () => {
        render2({ canEdit: false });
        expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Reject all" })).toBeNull();
        expect(screen.getByText("First change")).toBeInTheDocument();
        expect(screen.getByText("You can only view these proposals; whoever edits the matter accepts or rejects them.")).toHaveClass("text-gray-600");
    });

    it("an editor sees no such line", () => {
        render2();
        expect(screen.queryByText(/You can only view/)).toBeNull();
    });

    it.each([
        [1, 1, "1 tracked change", 0],
        [2, 1, "2 tracked changes", 0],
        [0, 1, "3 resolved tracked changes", 3],
        [0, 1, "1 resolved tracked change", 1],
    ])("the header is a plural phrase of the catalog (%i pending, %i documents): %s", (pendingCount, docs, text, resolved) => {
        render2({
            pending: Array.from({ length: pendingCount }, (_, i) => ({ annotation: { ...annotation, edit_id: `e${i}` }, filename: "a.docx" })),
            filenameByDocId: new Map(Array.from({ length: docs }, (_, i) => [`document-${i + 1}`, `a${i}.docx`] as [string, string])),
            resolvedCount: resolved,
        });
        expect(screen.getByText(text)).toBeInTheDocument();
    });

    it("across several documents the header names how many", () => {
        render2({ pending: [{ annotation, filename: "a.docx" }, { annotation: { ...annotation, edit_id: "e2" }, filename: "b.docx" }], filenameByDocId: new Map([["d1", "a.docx"], ["d2", "b.docx"]]) });
        expect(screen.getByText("2 tracked changes across 2 documents")).toBeInTheDocument();
        cleanup();
        render2({ pending: [], resolvedCount: 4, filenameByDocId: new Map([["d1", "a.docx"], ["d2", "b.docx"]]) });
        expect(screen.getByText("4 resolved tracked changes across 2 documents")).toBeInTheDocument();
    });

    it("a bulk decision the server refuses paints a calm line (gray, never red), not silence", async () => {
        resolveDocumentEdit.mockRejectedValue(new MikeApiError({ message: "No puedes editar este documento", status: 403, code: null }));
        const onError = vi.fn();
        render2({ onError });
        fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
        const line = await screen.findByRole("status");
        expect(line).toHaveTextContent("Couldn't save one or more accepts.");
        expect(line).toHaveClass("text-gray-600");
        expect(screen.queryByRole("alert")).toBeNull();
        expect(onError).toHaveBeenCalledTimes(1);
        // a failure that may pass is amber
        resolveDocumentEdit.mockRejectedValue(new MikeApiError({ message: "x", status: 500, code: null }));
        fireEvent.click(screen.getByRole("button", { name: "Reject all" }));
        await waitFor(() => expect(screen.getByRole("status")).toHaveClass("text-warning"));
    });

    it("goes on with the other cards after one that waits for another", async () => {
        resolveDocumentEdit
            .mockRejectedValueOnce(new MikeApiError({ message: "x", status: 409, code: "decide_first" }))
            .mockResolvedValueOnce({ ok: true, version_id: "version-2", download_url: null });
        const onResolved = vi.fn();
        render2({ pending: ["edit-1", "edit-2"].map((edit_id) => ({ annotation: { ...annotation, edit_id }, filename: "agreement.docx" })), onResolved });

        fireEvent.click(screen.getByRole("button", { name: "Accept all" }));

        await waitFor(() => expect(screen.getByRole("button", { name: "Accept all" })).toBeEnabled());
        expect(resolveDocumentEdit.mock.calls.map((call) => call[1])).toEqual(["edit-1", "edit-2"]);
        expect(onResolved.mock.calls.map(([args]) => args.editId)).toEqual(["edit-2"]);
        expect(screen.getByRole("status")).toHaveTextContent("Couldn't save one or more accepts. This change was made on the text of another change that is still pending.");
    });

    it("does not ask about a card an earlier answer of the same run already closed", async () => {
        resolveDocumentEdit
            .mockResolvedValueOnce({ ok: true, version_id: "version-2", download_url: null, closed_edit_ids: ["edit-2"] })
            .mockResolvedValueOnce({ ok: true, version_id: "version-3", download_url: null });
        const onResolved = vi.fn();
        const onResolveStart = vi.fn();
        render(
            <EditCardsSection
                pending={["edit-1", "edit-2", "edit-3"].map((edit_id) => ({ annotation: { ...annotation, edit_id }, filename: "agreement.docx" }))}
                filenameByDocId={new Map([["document-1", "agreement.docx"]])}
                cards={[<div key="one">First change</div>, <div key="two">Second change</div>]}
                resolvedCount={0}
                onResolveStart={onResolveStart}
                onResolved={onResolved}
            />,
        );

        fireEvent.click(screen.getByRole("button", { name: "Reject all" }));

        await waitFor(() => expect(screen.getByRole("button", { name: "Reject all" })).toBeEnabled());
        expect(resolveDocumentEdit.mock.calls.map((call) => call[1])).toEqual(["edit-1", "edit-3"]);
        expect(onResolveStart.mock.calls.map(([args]) => args.editId)).toEqual(["edit-1", "edit-3"]);
        expect(onResolved.mock.calls.map(([args]) => args.editId)).toEqual(["edit-1", "edit-2", "edit-3"]);
    });
});
