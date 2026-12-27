import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditCard, applyOptimisticResolution } from "./EditCard";

const { resolveDocumentEdit } = vi.hoisted(() => ({
    resolveDocumentEdit: vi.fn(),
}));

vi.mock("@/app/lib/mikeApi", () => ({ resolveDocumentEdit }));

const annotation = {
    edit_id: "edit-1",
    document_id: "document-1",
    version_id: "version-1",
    change_id: "change-1",
    deleted_text: "old text",
    inserted_text: "new text",
    reason: "Keep the language precise.",
    status: "pending" as const,
};

describe("EditCard", () => {
    it("resolves every EigenPal revision run and reverts on failure", () => {
        const { container } = render(
            <div data-document-id="document-1"><div className="docx-view-container">
                {["first", "second"].map((text) => <span key={text}
                    data-revision-kind="insert" data-revision-id="8">{text}</span>)}
                <span data-revision-kind="delete" data-revision-id="7">old text</span>
            </div></div>,
        );
        const revert = applyOptimisticResolution({ ...annotation, ins_w_id: "8", del_w_id: "7" }, "reject");
        expect(container.querySelectorAll(".docx-edit-hidden")).toHaveLength(2);
        expect(container.querySelector('[data-revision-id="7"]')).toHaveClass("docx-edit-kept");
        revert();
        expect(container.querySelectorAll(".docx-edit-hidden, .docx-edit-kept")).toHaveLength(0);
        expect(container.querySelector('[data-revision-id="8"]')).not.toHaveStyle({ display: "none" });
    });
    it("a card decided from the chat reaches the whole added paragraph: its mark and its words", () => {
        const { container } = render(
            <div data-document-id="document-1"><div className="docx-view-container">
                <p data-revision-kind="insert" data-revision-id="1002" data-revision-ids="1002 1001"><span data-revision-kind="insert" data-revision-id="1001">Nueva cláusula.</span></p>
                <p data-revision-kind="insert" data-revision-id="30">Otra.</p>
            </div></div>,
        );
        const revert = applyOptimisticResolution({ ...annotation, deleted_text: "", ins_w_id: "1002", w_ids: ["1002", "1001"] }, "reject");
        expect(container.querySelectorAll(".docx-edit-hidden")).toHaveLength(2);
        expect(container.querySelector('[data-revision-id="30"]')).not.toHaveClass("docx-edit-hidden");
        revert();
        expect(container.querySelectorAll(".docx-edit-hidden")).toHaveLength(0);
    });
    beforeEach(() => {
        resolveDocumentEdit.mockReset();
    });

    it("runs the shared View action without making the change text clickable", () => {
        const onViewClick = vi.fn();
        render(
            <EditCard
                changeNumber={3}
                annotation={annotation}
                onViewClick={onViewClick}
            />,
        );

        expect(screen.getByLabelText("Tracked change 3")).toHaveTextContent(
            "3",
        );
        expect(screen.getByText(annotation.reason)).toHaveClass(
            "font-serif",
            "text-sm",
        );
        expect(
            screen.getByText(annotation.inserted_text).parentElement,
        ).toHaveClass("font-sans", "text-xs");
        expect(screen.getByText(annotation.inserted_text).parentElement).not.toHaveAttribute(
            "role",
            "button",
        );
        fireEvent.click(screen.getByRole("button", { name: "View" }));
        expect(onViewClick).toHaveBeenCalledWith(annotation);
    });

    it.each([
        ["accept", "Accept", "Accepting...", "Accepted"],
        ["reject", "Reject", "Rejecting...", "Rejected"],
    ] as const)(
        "shows the %s action while the request is pending",
        async (verb, idleLabel, busyLabel, resolvedLabel) => {
            let finish!: (value: unknown) => void;
            resolveDocumentEdit.mockReturnValueOnce(
                new Promise((resolve) => {
                    finish = resolve;
                }),
            );

            render(<EditCard annotation={annotation} />);
            fireEvent.click(
                screen.getByRole("button", { name: idleLabel }),
            );

            expect(
                screen.getByRole("button", { name: busyLabel }),
            ).toBeDisabled();
            expect(
                screen.getByRole("button", {
                    name: verb === "accept" ? "Reject" : "Accept",
                }),
            ).toBeDisabled();

            finish({
                status: verb === "accept" ? "accepted" : "rejected",
                version_id: "version-2",
                download_url: null,
            });

            await waitFor(() =>
                expect(
                    screen.getByRole("button", { name: resolvedLabel }),
                ).toBeDisabled(),
            );
        },
    );
});

describe("EditCard: a decision that closes other changes", () => {
    beforeEach(() => resolveDocumentEdit.mockReset());

    const change = (edit_id: string, inserted_text: string) => ({ ...annotation, edit_id, inserted_text });
    const decided = (closed_edit_ids: string[]) =>
        resolveDocumentEdit.mockResolvedValue({ ok: true, version_id: "version-2", download_url: "/download/2", closed_edit_ids });

    /** Cards that keep their statuses where their screens do: one state, fed by every `onResolved`. */
    function Cards({ ids, onResolved }: { ids: string[]; onResolved?: (args: { editId: string; status: "accepted" | "rejected" | "gone" }) => void }) {
        const [statuses, setStatuses] = useState<Record<string, "accepted" | "rejected" | "gone">>({});
        return ids.map((id) => (
            <EditCard
                key={id}
                annotation={change(id, id)}
                resolvedStatus={statuses[id]}
                onResolved={(args) => {
                    setStatuses((current) => ({ ...current, [args.editId]: args.status }));
                    onResolved?.(args);
                }}
            />
        ));
    }

    it.each([
        ["one", ["later-1"], "1 change made on that text was closed too."],
        ["several", ["later-2", "later-3"], "2 changes made on that text were closed too."],
    ])("says on the decided card how many went with it, and marks each as rejected: %s", async (name, later, said) => {
        decided(later);
        const onResolved = vi.fn();
        render(<Cards ids={[`first-${name}`, ...later]} onResolved={onResolved} />);

        fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);

        expect(await screen.findByText(said)).toHaveAttribute("role", "status");
        expect(screen.getAllByText("Closed with another change: the text it was made on is no longer in the document.")).toHaveLength(later.length);
        const rejected = screen.getAllByRole("button", { name: "Rejected" });
        expect(rejected).toHaveLength(later.length + 1);
        for (const button of rejected) expect(button).toBeDisabled();
        expect(resolveDocumentEdit).toHaveBeenCalledOnce();
        expect(onResolved.mock.calls.map(([args]) => [args.editId, args.status, args.versionId, args.closedWithAnother])).toEqual([
            [`first-${name}`, "rejected", "version-2", undefined],
            ...later.map((id) => [id, "rejected", "version-2", true]),
        ]);
    });

    it("says nothing more when the decision closed nothing else", async () => {
        resolveDocumentEdit.mockResolvedValue({ ok: true, version_id: "version-2", download_url: "/download/2" });
        render(<Cards ids={["alone"]} />);

        fireEvent.click(screen.getByRole("button", { name: "Reject" }));

        expect(await screen.findByRole("button", { name: "Rejected" })).toBeDisabled();
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("keeps a closed card rejected, and saying why, where nobody else holds its status", async () => {
        decided(["closed-alone"]);
        render(
            <>
                <Cards ids={["decided"]} />
                <EditCard annotation={change("closed-alone", "closed-alone")} />
            </>,
        );

        fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);

        expect(await screen.findByText("Closed with another change: the text it was made on is no longer in the document.")).toBeVisible();
        await waitFor(() => expect(screen.getAllByRole("button", { name: "Rejected" })).toHaveLength(2));
    });
});
