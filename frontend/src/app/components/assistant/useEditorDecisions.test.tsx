import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { announceDocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import type { EditAnnotation } from "../shared/types";
import { useEditorDecisions } from "./useEditorDecisions";

const { resolveDocumentEdit } = vi.hoisted(() => ({ resolveDocumentEdit: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({ resolveDocumentEdit }));

const edit = (over: Partial<EditAnnotation>): EditAnnotation => ({
    edit_id: "e1", document_id: "d1", version_id: "v1", change_id: "para-0", deleted_text: "", inserted_text: "Nueva.",
    context_before: "", context_after: "", status: "pending", ...over,
});
const handlers = () => ({ onResolveStart: vi.fn(), onResolved: vi.fn(), onError: vi.fn() });

function Probe({ pending, h }: { pending: EditAnnotation[]; h: ReturnType<typeof handlers> }) {
    useEditorDecisions(pending.map((annotation) => ({ annotation })), h);
    return null;
}

beforeEach(() => {
    resolveDocumentEdit.mockReset();
    resolveDocumentEdit.mockResolvedValue({ ok: true, version_id: "v2", download_url: "/download/x", status: undefined });
});
afterEach(cleanup);

const decide = async (event: Parameters<typeof announceDocRevisionsResolved>[0]) => {
    await act(async () => {
        announceDocRevisionsResolved(event);
        await Promise.resolve();
    });
};

it("records a decision taken in the document on the card of that change, through the card's own route", async () => {
    const h = handlers();
    // The words' id is what the editor announces; the card was made knowing the mark's and, since then, all of them.
    render(<Probe h={h} pending={[
        edit({ ins_w_id: "1002", w_ids: ["1002", "1001"] }),
        edit({ edit_id: "e2", ins_w_id: "30" }),
        edit({ edit_id: "e3", document_id: "d2", ins_w_id: "1002" }),
    ]} />);
    await decide({ documentId: "d1", ids: ["1001"], verb: "reject" });
    expect(resolveDocumentEdit).toHaveBeenCalledTimes(1);
    expect(resolveDocumentEdit).toHaveBeenCalledWith("d1", "e1", "reject");
    expect(h.onResolved).toHaveBeenCalledWith(expect.objectContaining({ editId: "e1", documentId: "d1", status: "rejected", versionId: "v2" }));
    // The document already shows it: no spinner to start, no optimistic change to repaint, no error.
    expect(h.onResolveStart).not.toHaveBeenCalled();
    expect(h.onError).not.toHaveBeenCalled();
});

it("finds the card by the mark's id alone, and ignores a decision that is none of its changes", async () => {
    const h = handlers();
    render(<Probe h={h} pending={[edit({ ins_w_id: "1002" })]} />);
    await decide({ documentId: "d1", ids: ["77"], verb: "accept" });
    expect(resolveDocumentEdit).not.toHaveBeenCalled();
    await decide({ documentId: "d1", ids: ["1002", "1001"], verb: "accept" });
    expect(resolveDocumentEdit).toHaveBeenCalledWith("d1", "e1", "accept");
});

it("records one decision once, even when the same answer is on screen twice", async () => {
    const h1 = handlers();
    const h2 = handlers();
    render(<><Probe h={h1} pending={[edit({ ins_w_id: "1002" })]} /><Probe h={h2} pending={[edit({ ins_w_id: "1002" })]} /></>);
    await decide({ documentId: "d1", ids: ["1002"], verb: "accept" });
    expect(resolveDocumentEdit).toHaveBeenCalledTimes(1);
});

it("keeps quiet when the card cannot be told: one retry, then the card stays pending for a click, with no red error", async () => {
    resolveDocumentEdit.mockRejectedValue(new Error("offline"));
    const h = handlers();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<Probe h={h} pending={[edit({ ins_w_id: "1002" })]} />);
    await decide({ documentId: "d1", ids: ["1002"], verb: "accept" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(resolveDocumentEdit).toHaveBeenCalledTimes(2);
    expect(h.onError).not.toHaveBeenCalled();
    expect(h.onResolved).not.toHaveBeenCalled();
    log.mockRestore();
});

it("stops listening when the answer leaves the screen", async () => {
    const h = handlers();
    const { unmount } = render(<Probe h={h} pending={[edit({ ins_w_id: "1002" })]} />);
    unmount();
    await decide({ documentId: "d1", ids: ["1002"], verb: "accept" });
    expect(resolveDocumentEdit).not.toHaveBeenCalled();
});
