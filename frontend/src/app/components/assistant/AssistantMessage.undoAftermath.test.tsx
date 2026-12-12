import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ restore: vi.fn(), resolve: vi.fn(), list: vi.fn(), getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    restorePreviousDocumentVersion: mocks.restore,
    resolveDocumentEdit: mocks.resolve,
    listDocumentVersions: mocks.list,
    getDocument: mocks.getDocument,
}));

import { resetDocumentState, useDocumentState } from "@/app/lib/documentState";
import { documentVersionChanged, onDocumentVersionChanged, type DocumentVersionChange } from "@/app/lib/documentVersionChanged";
import { resetFollowedVersions } from "@/app/lib/followDocumentVersion";
import { AssistantMessage } from "./AssistantMessage";
import type { AssistantEvent } from "../shared/types";

const annotation = (n: number) => ({
    edit_id: `e${n}`, document_id: "d1", version_id: "v3", change_id: `c${n}`, ins_w_id: `${10 + n}`, del_w_id: `${20 + n}`,
    deleted_text: "12,500", inserted_text: "13,000", context_before: "renta $", context_after: ".00", status: "pending" as const,
});
const events = (): AssistantEvent[] => [
    { type: "doc_edited", filename: "lease.docx", document_id: "d1", version_id: "v3", version_number: 3, download_url: "/download/x", previous_version_id: "v1", annotations: [annotation(1), annotation(2), annotation(3)] } as AssistantEvent,
];
const versions = { current_version_id: "v1", versions: [{ id: "v1", version_number: 1 }, { id: "v3", version_number: 3 }] };

beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    resetFollowedVersions();
    mocks.getDocument.mockResolvedValue({ current_version_id: "v3" });
    mocks.list.mockResolvedValue(versions);
    mocks.restore.mockResolvedValue({ restored_version_id: "v1", restored_version_number: 1, already: false, edits_withdrawn: 3 });
});
afterEach(cleanup);

async function goBack() {
    fireEvent.click(await screen.findByRole("button", { name: "Back to the previous version" }));
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
}

describe("«Volver» goes through the same path as a decision (one truth of the version)", () => {
    it("tells the explorer's host, moves the open tab and header, withdraws the cards and keeps the head, all without reload", async () => {
        const changes: DocumentVersionChange[] = [];
        const stop = onDocumentVersionChanged((change) => changes.push(change));
        const onDocumentVersionRestored = vi.fn();
        render(<AssistantMessage events={events()} onDocumentVersionRestored={onDocumentVersionRestored} />);
        await goBack();
        await waitFor(() => expect(screen.getByText(/Back to version 1\./)).toBeInTheDocument());
        // explorer (project list) host learns it, once, with the cause
        expect(changes).toEqual([{ documentId: "d1", versionId: "v1", versionNumber: 1, cause: "undo", withdrawnVersionId: "v3" }]);
        // the tab and header move to the restored version
        await waitFor(() => expect(onDocumentVersionRestored).toHaveBeenCalledWith("d1", { id: "v1", version_number: 1 }));
        // the turn's cards say «Withdrawn» and offer nothing to decide
        const group = screen.getAllByRole("group", { name: "Edit actions" });
        expect(group).toHaveLength(3);
        for (const actions of group) {
            expect(within(actions).getByRole("button", { name: "Withdrawn" })).toBeDisabled();
            expect(within(actions).getByRole("button", { name: "Accept" })).toBeDisabled();
        }
        expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
        stop();
    });

    it("what is opened later sees the current version: the shared head is the restored one", async () => {
        function Head() {
            const { head } = useDocumentState("d1");
            return <output aria-label="head">{String(head)}</output>;
        }
        render(<><AssistantMessage events={events()} onDocumentVersionRestored={vi.fn()} /><Head /></>);
        expect(await screen.findByLabelText("head")).toHaveTextContent("v3");
        await goBack();
        await waitFor(() => expect(screen.getByLabelText("head")).toHaveTextContent("v1"));
    });

    it("a decision on a card announces its version through the same path", async () => {
        mocks.resolve.mockResolvedValue({ ok: true, version_id: "v4", download_url: "/download/y", status: "accepted" });
        mocks.list.mockResolvedValue({ current_version_id: "v4", versions: [{ id: "v4", version_number: 4 }] });
        const changes: DocumentVersionChange[] = [];
        const stop = onDocumentVersionChanged((change) => changes.push(change));
        const moved = vi.fn();
        render(<AssistantMessage events={events()} onDocumentVersionRestored={moved} />);
        fireEvent.click(screen.getAllByRole("button", { name: "Accept" })[0]);
        await waitFor(() => expect(moved).toHaveBeenCalledWith("d1", { id: "v4", version_number: 4 }));
        expect(changes.map((change) => [change.versionId, change.cause])).toEqual([["v4", "decision"]]);
        stop();
    });

    it("when the viewer cannot be moved the cards say to reopen the document (nothing silent)", async () => {
        mocks.list.mockRejectedValue(new Error("offline"));
        render(<AssistantMessage events={events()} onDocumentVersionRestored={vi.fn()} />);
        await goBack();
        expect(await screen.findByText(/Reopen the document to see the new version|Vuelve a abrir|reopen/i)).toBeInTheDocument();
    });
});

describe("N10: a window that learns the turn was undone withdraws ALL its cards (derived from the head, in one place)", () => {
    const expectAllWithdrawn = () => {
        const groups = screen.getAllByRole("group", { name: "Edit actions" });
        expect(groups).toHaveLength(3);
        for (const actions of groups) {
            expect(within(actions).getByRole("button", { name: "Withdrawn" })).toBeDisabled();
            expect(within(actions).getByRole("button", { name: "Accept" })).toBeDisabled();
        }
        expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
        expect(screen.queryByText(/changes marked/)).toBeNull();
    };

    it("learned live: the head becomes the version before the reply (no «Volver» here) and every card says «Withdrawn»", async () => {
        render(<AssistantMessage events={events()} onDocumentVersionRestored={vi.fn()} />);
        await screen.findByRole("button", { name: "Back to the previous version" });
        expect(screen.getAllByRole("button", { name: "Reject" })[0]).toBeEnabled();
        act(() => documentVersionChanged({ documentId: "d1", versionId: "v1", cause: "undo" }));
        await waitFor(expectAllWithdrawn);
    });

    it("learned on load: the first read of the head is already the version before the reply", async () => {
        mocks.getDocument.mockResolvedValue({ current_version_id: "v1" });
        render(<AssistantMessage events={events()} />);
        await waitFor(expectAllWithdrawn);
    });
});

describe("a decision on a change that is already decided explains why", () => {
    it("«Accept» met «rejected»: the card says it was already rejected or withdrawn, not just «Rejected»", async () => {
        mocks.resolve.mockResolvedValue({ ok: true, already_resolved: true, status: "rejected", version_id: null, download_url: null });
        render(<AssistantMessage events={events()} />);
        fireEvent.click(screen.getAllByRole("button", { name: "Accept" })[0]);
        expect(await screen.findByText(/already been rejected or withdrawn \(for example, by going back to the previous version\)/)).toBeInTheDocument();
    });

    it("a decision that did what was asked says nothing extra", async () => {
        mocks.resolve.mockResolvedValue({ ok: true, already_resolved: true, status: "accepted", version_id: null, download_url: null });
        render(<AssistantMessage events={events()} />);
        fireEvent.click(screen.getAllByRole("button", { name: "Accept" })[0]);
        await act(async () => {});
        expect(screen.queryByText(/your decision was not applied/)).toBeNull();
    });
});
