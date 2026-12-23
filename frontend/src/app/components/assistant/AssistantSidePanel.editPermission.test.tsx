// In a personal chat the panel edits a document when the server would save the edit (content.edit,
// `can_edit_content`), not only when the person uploaded it; rename and delete stay on `can_edit`.
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getDocument } from "@/app/lib/mikeApi";
import type { Document } from "@/app/components/shared/types";

vi.mock("@/app/lib/mikeApi", () => ({ getDocument: vi.fn() }));
vi.mock("@/app/components/shared/DocumentContent", () => ({
    DocumentContent: ({ canEdit }: { canEdit?: boolean }) => <div data-testid="viewer" data-can-edit={String(canEdit)} />,
}));
vi.mock("../shared/DocumentTabBar", () => ({
    DocumentTabBar: ({ tabs }: { tabs: { actions?: { onRename?: unknown; onDelete?: unknown } }[] }) => (
        <div data-testid="actions" data-rename={String(!!tabs[0]?.actions?.onRename)} data-delete={String(!!tabs[0]?.actions?.onDelete)} />
    ),
}));

import { AssistantSidePanel, type AssistantSidePanelTab } from "./AssistantSidePanel";

const tab = {
    id: "d1",
    kind: "document",
    document: { document_id: "d1", title: "Lease.docx", type: "docx", metadata: [], quotes: [], version_id: "v1", version_number: 1 },
} as unknown as AssistantSidePanelTab;

it.each([
    ["someone who may edit but did not upload it", true],
    ["a reader", false],
])("gives %s editing=%s, without rename or delete", async (_who, mayEdit) => {
    vi.mocked(getDocument).mockResolvedValue({ can_edit: false, can_delete: false, can_edit_content: mayEdit } as Document);
    render(
        <AssistantSidePanel
            tabs={[tab]}
            canEdit
            activeTabId="d1"
            onActivateTab={() => {}}
            onCloseTab={() => {}}
            onCloseAll={() => {}}
            documentActions={() => ({ onRename: async () => {}, onDelete: () => {} })}
        />,
    );
    await waitFor(() => expect(getDocument).toHaveBeenCalledWith("d1"));
    // Let the resolved rights reach the render.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByTestId("viewer")).toHaveAttribute("data-can-edit", String(mayEdit));
    expect(screen.getByTestId("actions")).toHaveAttribute("data-rename", "false");
    expect(screen.getByTestId("actions")).toHaveAttribute("data-delete", "false");
});
