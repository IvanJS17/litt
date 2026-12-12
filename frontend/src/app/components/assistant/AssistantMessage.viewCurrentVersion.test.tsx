import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocument: vi.fn(), list: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getDocument: mocks.getDocument,
    listDocumentVersions: mocks.list,
}));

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
});
