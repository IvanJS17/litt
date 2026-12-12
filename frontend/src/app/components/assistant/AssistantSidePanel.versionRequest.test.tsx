// «Volver a la versión anterior» moves the OPEN viewer to the restored version through the same
// path as choosing a version in the tab (viewers.requestClose): unsaved edits are saved first, or
// the person is asked; a clean viewer just follows.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocxCloseGuard } from "@/app/components/shared/views/DocxRenderer.types";
import type { DocumentVersion } from "@/app/lib/mikeApi";

const guard = vi.hoisted(() => ({ current: null as null | { unsaved: boolean; saves: boolean; order: string[] } }));
vi.mock("@/app/hooks/useDocumentPermissions", () => ({ useDocumentPermissions: () => () => ({ canEdit: true }) }));
vi.mock("@/app/components/shared/DocumentContent", () => ({
    DocumentContent: ({ onCloseGuardReady }: { onCloseGuardReady?: (g: DocxCloseGuard | null) => void }) => {
        onCloseGuardReady?.({
            hasUnsavedChanges: () => guard.current!.unsaved,
            prepareClose: async () => {
                guard.current!.order.push("saved");
                return guard.current!.saves;
            },
            discard: () => { guard.current!.order.push("discarded"); },
        });
        return <div>viewer</div>;
    },
}));
vi.mock("../shared/DocumentTabBar", () => ({ DocumentTabBar: () => <div /> }));

import { AssistantSidePanel, type AssistantSidePanelTab } from "./AssistantSidePanel";

const tab = {
    id: "d1",
    kind: "document",
    document: { document_id: "d1", title: "Lease.docx", type: "docx", metadata: [], quotes: [], version_id: "v2", version_number: 2 },
} as unknown as AssistantSidePanelTab;
const restored = { id: "v1", version_number: 1 } as unknown as DocumentVersion;

function panel(onVersionChange: (id: string, v: DocumentVersion) => void, request: { seq: number; documentId: string; version: DocumentVersion } | null) {
    return (
        <AssistantSidePanel
            tabs={[tab]}
            activeTabId="d1"
            onActivateTab={() => {}}
            onCloseTab={() => {}}
            onCloseAll={() => {}}
            onVersionChange={onVersionChange}
            versionRequest={request}
        />
    );
}

beforeEach(() => { guard.current = { unsaved: false, saves: true, order: [] }; });

describe("AssistantSidePanel follows a restored version", () => {
    it("moves a clean viewer to the restored version, once", async () => {
        const onVersionChange = vi.fn();
        const { rerender } = render(panel(onVersionChange, null));
        expect(onVersionChange).not.toHaveBeenCalled();
        rerender(panel(onVersionChange, { seq: 1, documentId: "d1", version: restored }));
        await waitFor(() => expect(onVersionChange).toHaveBeenCalledWith("d1", restored));
        rerender(panel(onVersionChange, { seq: 1, documentId: "d1", version: restored }));
        expect(onVersionChange).toHaveBeenCalledTimes(1);
    });

    it("saves unsaved edits first, then moves", async () => {
        guard.current = { unsaved: true, saves: true, order: [] };
        const onVersionChange = vi.fn(() => guard.current!.order.push("moved"));
        const { rerender } = render(panel(onVersionChange, null));
        rerender(panel(onVersionChange, { seq: 1, documentId: "d1", version: restored }));
        await waitFor(() => expect(onVersionChange).toHaveBeenCalled());
        expect(guard.current.order).toEqual(["saved", "moved"]);
    });

    it("when the edits cannot be saved it asks (nothing moves, nothing is lost) instead of discarding", async () => {
        guard.current = { unsaved: true, saves: false, order: [] };
        const onVersionChange = vi.fn();
        const { rerender } = render(panel(onVersionChange, null));
        rerender(panel(onVersionChange, { seq: 1, documentId: "d1", version: restored }));
        expect(await screen.findByText("Keep editing")).toBeInTheDocument();
        expect(onVersionChange).not.toHaveBeenCalled();
        expect(guard.current.order).toEqual(["saved"]);
    });

    it("ignores a request for another document", async () => {
        const onVersionChange = vi.fn();
        const { rerender } = render(panel(onVersionChange, null));
        rerender(panel(onVersionChange, { seq: 1, documentId: "other", version: restored }));
        await new Promise((r) => setTimeout(r, 20));
        expect(onVersionChange).not.toHaveBeenCalled();
    });
});

describe("AssistantSidePanel settles its viewers before a restore is sent", () => {
    it("saves unsaved edits first and then lets the restore go", async () => {
        guard.current = { unsaved: true, saves: true, order: [] };
        const settleRef = { current: null as null | ((id: string) => Promise<boolean>) };
        render(<AssistantSidePanel tabs={[tab]} activeTabId="d1" onActivateTab={() => {}} onCloseTab={() => {}} onCloseAll={() => {}} onVersionChange={() => {}} settleRef={settleRef} />);
        expect(await settleRef.current!("d1")).toBe(true);
        expect(guard.current.order).toEqual(["saved"]);
    });

    it("when the person keeps editing it resolves false: no restore, so the viewer cannot end on a non-current version", async () => {
        guard.current = { unsaved: true, saves: false, order: [] };
        const settleRef = { current: null as null | ((id: string) => Promise<boolean>) };
        render(<AssistantSidePanel tabs={[tab]} activeTabId="d1" onActivateTab={() => {}} onCloseTab={() => {}} onCloseAll={() => {}} onVersionChange={() => {}} settleRef={settleRef} />);
        const result = settleRef.current!("d1");
        fireEvent.click(await screen.findByText("Keep editing"));
        expect(await result).toBe(false);
        expect(guard.current.order).toEqual(["saved"]);
    });
});
