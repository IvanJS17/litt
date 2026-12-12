// «Abrir historial de versiones» (card of the chat) must open the version picker of the VISIBLE tab of that
// document: a tab that is mounted but hidden (inert, invisible) never answers, and the open tab is brought
// forward as it is, never reopened at another version.
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { viewer, loadVersions } = vi.hoisted(() => ({ viewer: vi.fn(), loadVersions: vi.fn() }));
vi.mock("@/app/hooks/useTrainingVersionStatus", () => ({
    useTrainingVersionStatus: (_doc: string, versionId: string | null) => ({ versionId, release: "released", canApprove: false, refresh: () => {} }),
}));
vi.mock("./views/DocxView", () => ({
    DocxView: (props: { documentId: string; versionId?: string | null }) => {
        viewer(props);
        return <div>DOCX canvas</div>;
    },
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getDocument: vi.fn().mockResolvedValue({ can_edit: true, can_delete: true }),
    listDocumentVersions: loadVersions,
}));

import { AssistantMessage } from "../assistant/AssistantMessage";
import { AssistantSidePanel, type AssistantSidePanelTab } from "../assistant/AssistantSidePanel";
import { ProjectDocumentPanels } from "../projects/ProjectDocumentPanels";
import { noteDocumentHead, resetDocumentState } from "@/app/lib/documentState";
import { resetFollowedVersions } from "@/app/lib/followDocumentVersion";
import type { AssistantEvent } from "./types";

const versions = (id: string) => ({
    current_version_id: `${id}2`,
    versions: [1, 2].map((n) => ({ id: `${id}${n}`, version_number: n, filename: "x.docx", source: "upload", created_at: "2026-09-26" })),
});
const edited = (documentId: string, filename: string): AssistantEvent[] => [
    { type: "doc_edited", filename, document_id: documentId, version_id: `${documentId}-r`, version_number: 2, download_url: "/d", previous_version_id: `${documentId}-p`, annotations: [] } as AssistantEvent,
];
const docTab = (documentId: string, title: string): AssistantSidePanelTab =>
    ({ id: documentId, kind: "document", document: { document_id: documentId, title, type: "docx", metadata: [], quotes: [], version_id: `${documentId}1`, version_number: 1 } }) as unknown as AssistantSidePanelTab;

type Surface = "project" | "assistant";
const opened = (documentId: string, title: string) => ({ documentId, filename: title, versionId: `${documentId}1` });
const onOpenDocument = vi.fn();
const onVersionChange = vi.fn();

/** Two open documents, A and B (B visible), a chat card for `target`, and the host's tab state. */
function Harness({ surface, target, open = ["docA", "docB"], start = "docB" }: { surface: Surface; target: string; open?: string[]; start?: string }) {
    const [ids, setIds] = useState(open);
    const [active, setActive] = useState(start);
    const titles: Record<string, string> = { docA: "A.docx", docB: "B.docx", docC: "C.docx" };
    const activate = (id: string) => {
        if (!ids.includes(id)) return false;
        setActive(id);
        return true;
    };
    const openDocument = (args: { documentId: string }) => {
        onOpenDocument(args);
        setIds((current) => (current.includes(args.documentId) ? current : [...current, args.documentId]));
        setActive(args.documentId);
    };
    return (
        <>
            <AssistantMessage events={edited(target, titles[target])} onActivateDocument={activate} onOpenDocument={openDocument} />
            {surface === "project" ? (
                <ProjectDocumentPanels
                    tabs={ids.map((id) => ({ ...opened(id, titles[id]), filename: titles[id] }))}
                    documents={[]}
                    activeTabId={active}
                    onWarningDismiss={vi.fn()}
                    onVersionChange={(id, version) => onVersionChange(id, version)}
                />
            ) : (
                <AssistantSidePanel
                    tabs={ids.map((id) => docTab(id, titles[id]))}
                    activeTabId={active}
                    onActivateTab={setActive}
                    onCloseTab={() => {}}
                    onCloseAll={() => {}}
                    onVersionChange={(id, version) => onVersionChange(id, version)}
                />
            )}
        </>
    );
}

const expandedPickers = () => [...document.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-haspopup="menu"]')];
const viewerVersions = (documentId: string) => viewer.mock.calls.map(([props]) => props).filter((p) => p.documentId === documentId).map((p) => p.versionId);

beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    resetFollowedVersions();
    Element.prototype.scrollIntoView = vi.fn();
    loadVersions.mockImplementation(async (id: string) => versions(id));
});
afterEach(cleanup);

describe.each(["project", "assistant"] as const)("«Abrir historial de versiones» on the %s surface", (surface) => {
    const history = () => screen.findByRole("button", { name: "Open the version history" });

    it("a document open in a HIDDEN tab: its tab comes forward, its picker opens visibly, its version does not change, no hidden menu", async () => {
        noteDocumentHead("docA", "docA-moved");
        render(<Harness surface={surface} target="docA" />);
        const before = viewerVersions("docA");
        fireEvent.click(await history());
        await waitFor(() => expect(expandedPickers()).toHaveLength(1));
        const [picker] = expandedPickers();
        // visible: not inside an inert / hidden panel; and it is A's
        expect(picker.closest("[inert]")).toBeNull();
        const heading = screen.getByRole("heading", { name: "A.docx", hidden: true });
        expect(heading.closest("[inert]")).toBeNull();
        // the picker belongs to A: the lowest ancestor holding both is inside A's panel (B's title is not in it)
        let shared: HTMLElement | null = heading;
        while (shared && !shared.contains(picker)) shared = shared.parentElement;
        expect(shared?.textContent).not.toContain("B.docx");
        // nothing moved or reopened
        expect(onVersionChange).not.toHaveBeenCalled();
        expect(onOpenDocument).not.toHaveBeenCalled();
        expect(new Set(viewerVersions("docA"))).toEqual(new Set(before));
        // and no menu is left open in a tab that is not visible
        expect(document.querySelectorAll('[inert] [aria-expanded="true"]')).toHaveLength(0);
    });

    it("the visible tab: its picker opens and nothing else happens", async () => {
        noteDocumentHead("docB", "docB-moved");
        render(<Harness surface={surface} target="docB" />);
        fireEvent.click(await history());
        await waitFor(() => expect(expandedPickers()).toHaveLength(1));
        expect(expandedPickers()[0].closest("[inert]")).toBeNull();
        expect(onOpenDocument).not.toHaveBeenCalled();
        expect(onVersionChange).not.toHaveBeenCalled();
    });

    it("a closed document is opened, and its picker opens as it appears", async () => {
        noteDocumentHead("docC", "docC-moved");
        render(<Harness surface={surface} target="docC" />);
        fireEvent.click(await history());
        expect(onOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ documentId: "docC" }));
        await waitFor(() => expect(expandedPickers()).toHaveLength(1));
        expect(expandedPickers()[0].closest("[inert]")).toBeNull();
        expect(screen.getByRole("heading", { name: "C.docx", hidden: true }).closest("[inert]")).toBeNull();
    });
});
