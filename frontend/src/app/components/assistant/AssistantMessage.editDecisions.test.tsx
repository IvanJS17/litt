import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), list: vi.fn(), getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    resolveDocumentEdit: mocks.resolve,
    listDocumentVersions: mocks.list,
    getDocument: mocks.getDocument,
}));

import { announceDocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import { noteDocumentHead, resetDocumentState, setViewerDirty } from "@/app/lib/documentState";
import { resetFollowedVersions } from "@/app/lib/followDocumentVersion";
import { onVersionHistoryRequest } from "@/app/lib/versionHistoryRequest";
import { AssistantMessage } from "./AssistantMessage";
import type { AssistantEvent } from "../shared/types";

const annotation = (n: number) => ({
    edit_id: `e${n}`, document_id: "d1", version_id: "v2", change_id: `c${n}`, ins_w_id: `${10 + n}`, del_w_id: `${20 + n}`,
    deleted_text: "2,5", inserted_text: "3,0", context_before: "renta $1", context_after: "00.00", status: "pending" as const,
});
const edited = (annotations: ReturnType<typeof annotation>[], extra: Record<string, unknown> = {}): AssistantEvent[] => [
    { type: "doc_edited", filename: "lease.docx", document_id: "d1", version_id: "v2", version_number: 2, download_url: "/download/x", previous_version_id: "v1", annotations, ...extra } as AssistantEvent,
];
const versions = { current_version_id: "v3", versions: [{ id: "v1", version_number: 1 }, { id: "v2", version_number: 2 }, { id: "v3", version_number: 3 }] };

beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    resetFollowedVersions();
    mocks.getDocument.mockResolvedValue({ current_version_id: "v2" });
    mocks.list.mockResolvedValue(versions);
    mocks.resolve.mockResolvedValue({ ok: true, version_id: "v3", download_url: "/download/y", status: "accepted" });
});
afterEach(cleanup);

describe("AssistantMessage: the assistant's proposals offer only what the person can do", () => {
    it("a reader sees the change, «View» and one gray line; no Accept, Reject, or Back to the previous version", async () => {
        render(<AssistantMessage events={edited([annotation(1)])} canEdit={false} onEditViewClick={vi.fn()} onOpenDocument={vi.fn()} />);
        expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
        expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
        expect(screen.getAllByText("You can only view these proposals; whoever edits the matter accepts or rejects them.")).toHaveLength(1);
        await act(async () => {});
        expect(screen.queryByRole("button", { name: "Back to the previous version" })).toBeNull();
    });

    it("several changes: the group says it once", () => {
        render(<AssistantMessage events={edited([annotation(1), annotation(2)])} canEdit={false} />);
        expect(screen.getAllByText(/You can only view these proposals/)).toHaveLength(1);
        expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    });

    it("an editor whose document moved on is told from the start, with the way to the history at one click", async () => {
        noteDocumentHead("d1", "v3");
        const onOpenDocument = vi.fn();
        const asked = vi.fn();
        const stop = onVersionHistoryRequest(asked);
        render(<AssistantMessage events={edited([annotation(1)])} onOpenDocument={onOpenDocument} />);
        expect(screen.queryByRole("button", { name: "Back to the previous version" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Open the version history" }));
        expect(onOpenDocument).toHaveBeenCalledWith({ documentId: "d1", filename: "lease.docx", versionId: null, versionNumber: null });
        expect(asked).toHaveBeenCalledWith("d1");
        stop();
    });

    it("with the document already open in another version, the picker of THAT tab opens and nothing else is asked or moved", () => {
        noteDocumentHead("d1", "v3");
        const onOpenDocument = vi.fn();
        const opened = vi.fn(() => true);
        const stop = onVersionHistoryRequest(opened);
        render(<AssistantMessage events={edited([annotation(1)])} onOpenDocument={onOpenDocument} onDocumentVersionRestored={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Open the version history" }));
        expect(opened).toHaveBeenCalledWith("d1");
        expect(onOpenDocument).not.toHaveBeenCalled();
        stop();
    });

    it("an open viewer with unsaved edits gets no history button that would do nothing", () => {
        noteDocumentHead("d1", "v3");
        act(() => setViewerDirty("d1", true));
        render(<AssistantMessage events={edited([annotation(1)])} onOpenDocument={vi.fn()} />);
        expect(screen.getByText(/edited or saved after this reply/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Open the version history" })).toBeNull();
        act(() => setViewerDirty("d1", false));
    });
});

describe("AssistantMessage: one truth of the version after a decision", () => {
    it("a decision on the card moves the open viewer to the version it made", async () => {
        const onDocumentVersionRestored = vi.fn();
        render(<AssistantMessage events={edited([annotation(1)])} onDocumentVersionRestored={onDocumentVersionRestored} />);
        fireEvent.click(screen.getByRole("button", { name: "Accept" }));
        await waitFor(() => expect(onDocumentVersionRestored).toHaveBeenCalledWith("d1", { id: "v3", version_number: 3 }));
        expect(onDocumentVersionRestored).toHaveBeenCalledTimes(1);
    });

    it("a decision taken by right-click in the viewer moves it the same way", async () => {
        const onDocumentVersionRestored = vi.fn();
        render(<AssistantMessage events={edited([annotation(1)])} onDocumentVersionRestored={onDocumentVersionRestored} />);
        await act(async () => {
            announceDocRevisionsResolved({ documentId: "d1", ids: ["11"], verb: "accept" });
            await Promise.resolve();
        });
        await waitFor(() => expect(onDocumentVersionRestored).toHaveBeenCalledWith("d1", { id: "v3", version_number: 3 }));
        expect(mocks.resolve).toHaveBeenCalledWith("d1", "e1", "accept", { del_w_id: "21", ins_w_id: "11" });
    });

    it("when the viewer cannot be moved, the card says the decision was saved and to reopen the document (gray, no alert)", async () => {
        mocks.list.mockRejectedValue(new Error("offline"));
        render(<AssistantMessage events={edited([annotation(1)])} onDocumentVersionRestored={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Accept" }));
        const line = await screen.findByText("The decision was saved. Reopen the document to see the new version.");
        expect(line).toHaveClass("text-gray-600");
        expect(line.className).not.toMatch(/red/);
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("with nothing to move (no viewer wired, or a decision without a version) nothing is asked", async () => {
        render(<AssistantMessage events={edited([annotation(1)])} />);
        fireEvent.click(screen.getByRole("button", { name: "Accept" }));
        await waitFor(() => expect(mocks.resolve).toHaveBeenCalled());
        expect(mocks.list).not.toHaveBeenCalled();
    });
});

describe("AssistantMessage: tracked format changes say where to decide them", () => {
    it("one minimal card per document: the count, where to decide, and «View»", async () => {
        const onOpenDocument = vi.fn();
        render(<AssistantMessage events={edited([], { format_changes: 2 })} onOpenDocument={onOpenDocument} />);
        expect(screen.getByText("2 formatting changes in the document. Review them in the viewer (right-click → Accept or Reject).")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "View" }));
        await waitFor(() => expect(onOpenDocument).toHaveBeenCalledWith({ documentId: "d1", filename: "lease.docx", versionId: "v2", versionNumber: 2 }));
    });

    it("counts add up across the calls of one reply, and a single one is singular", () => {
        const events = [...edited([], { format_changes: 1 }), ...edited([], { format_changes: 2 })];
        render(<AssistantMessage events={events} />);
        expect(screen.getAllByText(/3 formatting changes/)).toHaveLength(1);
        cleanup();
        render(<AssistantMessage events={edited([], { format_changes: 1 })} />);
        expect(screen.getByText(/^1 formatting change in the document\. Review it/)).toBeInTheDocument();
    });

    it("a reader is told they can only view them, and there is no card when nothing was formatted", () => {
        render(<AssistantMessage events={edited([], { format_changes: 2 })} canEdit={false} />);
        expect(screen.getByText(/You can only view them; whoever edits the matter accepts or rejects them/)).toBeInTheDocument();
        cleanup();
        render(<AssistantMessage events={edited([annotation(1)])} />);
        expect(screen.queryByText(/formatting change/)).toBeNull();
    });
});

describe("AssistantMessage: a change LiTT closed because a file from outside no longer had it", () => {
    // Protects: it is not offered for a decision, not named as one, and counts with the resolved changes.
    it("is drawn closed with its reason and left out of «Accept all» and of the pending count", async () => {
        // The host keeps what each decision answered, as the chat views do.
        function Chat() {
            const [resolved, setResolved] = useState<Record<string, "accepted" | "rejected" | "gone">>({});
            return (
                <AssistantMessage
                    events={edited([{ ...annotation(1), status: "gone" } as never, annotation(2)])}
                    onEditViewClick={vi.fn()}
                    onEditResolved={({ editId, status }) => setResolved((current) => ({ ...current, [editId]: status }))}
                    resolvedEditStatuses={resolved}
                />
            );
        }
        render(<Chat />);
        const card = document.querySelector<HTMLElement>("[data-edit-status='gone']")!;
        expect(within(card).getByRole("status")).toHaveTextContent("LiTT can no longer find this change, as it proposed it");
        expect(within(card).getAllByRole("button").map((button) => button.textContent)).toEqual(["View"]);
        expect(within(card).getByRole("button", { name: "View" })).not.toHaveAttribute("title");
        expect(screen.getByText("1 tracked change")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
        await screen.findByText("2 resolved tracked changes");
        expect(mocks.resolve.mock.calls).toEqual([["d1", "e2", "accept"]]);
    });
});
