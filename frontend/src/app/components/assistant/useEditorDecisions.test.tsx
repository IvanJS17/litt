import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { announceDocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import { resetServerCards, useEditCardsReader, type EditCardsReader } from "@/app/lib/serverEditCards";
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
    resetServerCards();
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
    expect(resolveDocumentEdit).toHaveBeenCalledWith("d1", "e1", "reject", { del_w_id: null, ins_w_id: "1002" });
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
    expect(resolveDocumentEdit).toHaveBeenCalledWith("d1", "e1", "accept", { del_w_id: null, ins_w_id: "1002" });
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

function Screen({ read }: { read: EditCardsReader }) {
    useEditCardsReader(read);
    return null;
}
const answered = (editId: string, insW: string) => ["d1", editId, "reject", { del_w_id: null, ins_w_id: insW }];

// Protects: a decision made in the document is never recorded on a card only because it had that number before a
// file from outside became current; it is looked for again in what the server has now, one time.
it("after «your numbers are old», reads the cards again and records on the one that matches now, not on the old match", async () => {
    resetServerCards();
    const stale = edit({ edit_id: "stale", ins_w_id: "5" });
    const other = edit({ edit_id: "other", ins_w_id: "9" });
    const read = vi.fn().mockResolvedValue([{ ...stale, ins_w_id: "7" }, { ...other, ins_w_id: "5" }]);
    const changed = Object.assign(new Error("changed"), { code: "changes_changed" });
    resolveDocumentEdit.mockRejectedValueOnce(changed);
    const h = handlers();
    render(<><Screen read={read} /><Probe h={h} pending={[stale, other]} /></>);
    await decide({ documentId: "d1", ids: ["5"], verb: "reject" });
    await waitFor(() => expect(h.onResolved).toHaveBeenCalledTimes(1));
    expect(resolveDocumentEdit.mock.calls).toEqual([answered("stale", "5"), answered("other", "5")]);
    expect(h.onResolved).toHaveBeenCalledWith(expect.objectContaining({ editId: "other", status: "rejected" }));
    expect(read).toHaveBeenCalledTimes(1);

    // One more round only: refused again, it stays quiet.
    cleanup();
    resetServerCards();
    resolveDocumentEdit.mockReset();
    resolveDocumentEdit.mockRejectedValue(changed);
    read.mockClear();
    render(<><Screen read={read} /><Probe h={handlers()} pending={[stale]} /></>);
    await decide({ documentId: "d1", ids: ["5"], verb: "reject" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(resolveDocumentEdit.mock.calls).toEqual([answered("stale", "5"), answered("other", "5")]);
    expect(read).toHaveBeenCalledTimes(1);
});

// Protects: a file from outside gives the marks numbers no card on screen has; the decision taken in the document
// is still looked for once in what the server has, instead of being lost until a card records the opposite.
it("looks for a decision that matches no card once, in what the server has, and records it there", async () => {
    const moved = edit({ edit_id: "moved", ins_w_id: "31" });
    const read = vi.fn().mockResolvedValue([moved]);
    const h = handlers();
    render(<><Screen read={read} /><Probe h={h} pending={[edit({ edit_id: "stale", ins_w_id: "5" })]} /></>);
    await decide({ documentId: "d1", ids: ["31"], verb: "reject" });
    await waitFor(() => expect(h.onResolved).toHaveBeenCalledTimes(1));
    expect(read).toHaveBeenCalledTimes(1);
    expect(resolveDocumentEdit.mock.calls).toEqual([answered("moved", "31")]);
    expect(h.onResolved).toHaveBeenCalledWith(expect.objectContaining({ editId: "moved", status: "rejected" }));

    // Another one in the same page that matches nothing: no second read.
    resolveDocumentEdit.mockClear();
    await decide({ documentId: "d1", ids: ["32"], verb: "accept" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(read).toHaveBeenCalledTimes(1);
    expect(resolveDocumentEdit).not.toHaveBeenCalled();
});

// Protects: a closed change keeps the numbers it had, so the old card passes the comparison; the mark was another's.
it("does the same when the card it matched turns out to be closed already", async () => {
    resetServerCards();
    const closed = edit({ edit_id: "closed", ins_w_id: "5" });
    const other = edit({ edit_id: "other", ins_w_id: "9" });
    const read = vi.fn().mockResolvedValue([{ ...closed, status: "gone" }, { ...other, ins_w_id: "5" }]);
    resolveDocumentEdit.mockResolvedValueOnce({ ok: true, already_resolved: true, status: "gone", version_id: "v2", download_url: null });
    const h = handlers();
    render(<><Screen read={read} /><Probe h={h} pending={[closed, other]} /></>);
    await decide({ documentId: "d1", ids: ["5"], verb: "reject" });
    await waitFor(() => expect(h.onResolved).toHaveBeenCalledTimes(2));
    expect(resolveDocumentEdit.mock.calls).toEqual([answered("closed", "5"), answered("other", "5")]);
    expect(h.onResolved.mock.calls.map(([args]) => [args.editId, args.status])).toEqual([["closed", "gone"], ["other", "rejected"]]);
});
