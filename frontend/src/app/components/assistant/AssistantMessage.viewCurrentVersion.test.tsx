import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocument: vi.fn(), list: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getDocument: mocks.getDocument,
    listDocumentVersions: mocks.list,
}));

import { MikeApiError } from "@/app/lib/mikeApi";
import { noteDocumentHead, resetDocumentState } from "@/app/lib/documentState";
import { resetFollowedVersions } from "@/app/lib/followDocumentVersion";
import { AssistantMessage } from "./AssistantMessage";
import type { AssistantEvent } from "../shared/types";

// An old answer made V2; the document has since moved on to V6.
const annotation = {
    edit_id: "e1", document_id: "d1", version_id: "v2", version_number: 2, change_id: "c1", ins_w_id: "11", del_w_id: "21",
    deleted_text: "2,5", inserted_text: "3,0", context_before: "renta $1", context_after: "00.00", status: "pending" as const,
};
const events = (extra: Record<string, unknown> = {}): AssistantEvent[] => [
    { type: "doc_edited", filename: "lease.docx", document_id: "d1", version_id: "v2", version_number: 2, download_url: "/download/x", previous_version_id: "v1", annotations: [annotation], ...extra } as AssistantEvent,
];
const current = { documentId: "d1", filename: "lease.docx", versionId: null, versionNumber: null };

beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    resetFollowedVersions();
    mocks.getDocument.mockResolvedValue({ current_version_id: "v6" });
    mocks.list.mockResolvedValue({ current_version_id: "v6", versions: [] });
});
afterEach(cleanup);

describe("«View» on an old answer opens the document's current version", () => {
    it("the edit card's «View» opens the current version, not the answer's V2", async () => {
        const onOpenDocument = vi.fn();
        const onEditViewClick = vi.fn();
        render(<AssistantMessage events={events()} onOpenDocument={onOpenDocument} onEditViewClick={onEditViewClick} />);
        fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]);
        await waitFor(() => expect(onOpenDocument).toHaveBeenCalledWith(current));
        expect(onEditViewClick).not.toHaveBeenCalled();
    });

    it("the format-changes card and the answer's document chip do the same", async () => {
        const onOpenDocument = vi.fn();
        render(<AssistantMessage events={events({ annotations: [], format_changes: 2 })} onOpenDocument={onOpenDocument} />);
        fireEvent.click(screen.getByRole("button", { name: "View" }));
        await waitFor(() => expect(onOpenDocument).toHaveBeenCalledWith(current));
        expect(onOpenDocument).not.toHaveBeenCalledWith(expect.objectContaining({ versionId: "v2" }));
    });

    it("says, quietly, which version the answer edited and that the current one opens", async () => {
        noteDocumentHead("d1", "v6");
        render(<AssistantMessage events={events()} onOpenDocument={vi.fn()} />);
        expect(await screen.findByText(/This reply edited V2; “View” opens the current version\./)).toBeInTheDocument();
    });

    it("when the answer's version IS the current one, «View» opens it as before and there is no note", async () => {
        mocks.getDocument.mockResolvedValue({ current_version_id: "v2" });
        noteDocumentHead("d1", "v2");
        const onEditViewClick = vi.fn();
        render(<AssistantMessage events={events()} onOpenDocument={vi.fn()} onEditViewClick={onEditViewClick} />);
        fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]);
        await waitFor(() => expect(onEditViewClick).toHaveBeenCalled());
        expect(screen.queryByText(/opens the current version/)).toBeNull();
    });

    describe("when the current version cannot be read", () => {
        const failure = (status: number) => new MikeApiError({ status, message: "boom" } as ConstructorParameters<typeof MikeApiError>[0]);

        it("opens NOTHING (never the answer's old version) and says so, for a network or server failure", async () => {
            mocks.getDocument.mockRejectedValue(failure(500));
            const onOpenDocument = vi.fn();
            const onEditViewClick = vi.fn();
            render(<AssistantMessage events={events()} onOpenDocument={onOpenDocument} onEditViewClick={onEditViewClick} />);
            fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]);
            expect(await screen.findByText(/Could not check which version of the document is current, so nothing was opened/)).toBeInTheDocument();
            expect(onOpenDocument).not.toHaveBeenCalled();
            expect(onEditViewClick).not.toHaveBeenCalled();
        });

        it("says the document is no longer available on 403/404, also from the document chip", async () => {
            mocks.getDocument.mockRejectedValue(failure(404));
            const onOpenDocument = vi.fn();
            render(<AssistantMessage events={events({ annotations: [], format_changes: 1 })} onOpenDocument={onOpenDocument} />);
            fireEvent.click(screen.getByRole("button", { name: "View" }));
            expect(await screen.findByText("This document is no longer available.")).toBeInTheDocument();
            expect(onOpenDocument).not.toHaveBeenCalled();
        });

        it("one click, one read: a second click while it is pending adds no second opening; a retry that works clears the line", async () => {
            let down = true;
            mocks.getDocument.mockImplementation(async () => {
                if (down) throw failure(500);
                return { current_version_id: "v6" };
            });
            const onOpenDocument = vi.fn();
            render(<AssistantMessage events={events({ annotations: [], format_changes: 1 })} onOpenDocument={onOpenDocument} />);
            const view = screen.getByRole("button", { name: "View" });
            fireEvent.click(view);
            fireEvent.click(view);
            await screen.findByText(/nothing was opened/);
            // The card's own head read may also have asked; the two clicks asked once between them.
            const asked = mocks.getDocument.mock.calls.length;
            fireEvent.click(view);
            await screen.findByText(/nothing was opened/);
            expect(mocks.getDocument.mock.calls.length).toBe(asked + 1);
            down = false;
            fireEvent.click(view);
            await waitFor(() => expect(onOpenDocument).toHaveBeenCalledTimes(1));
            expect(onOpenDocument).toHaveBeenCalledWith(current);
            expect(screen.queryByText(/nothing was opened/)).toBeNull();
        });
    });
});
