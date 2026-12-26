import { useEffect, useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/app/lib/authEvents";
import type { DocxRendererProps, DocxSaveState } from "./DocxRenderer.types";
import { DocxView } from "./DocxView";
import { onDocRevisionsResolved } from "@/app/lib/docxDecisionBus";
import { resetDocumentState, useDocumentState } from "@/app/lib/documentState";

// LiTT ledger §16.3 "DOCX viewer and editor": editing is on for whoever may
// write (the caller's `canEdit`); every save is a new version.

const saveVersion = vi.hoisted(() => vi.fn());
const downloadBlob = vi.hoisted(() => vi.fn());
const getDocumentFileName = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob }));

vi.mock("@/app/lib/authEvents", () => ({ authenticatedFetch: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
    getDocumentFileUrl: (id: string) => "/api/document/" + id,
    getDocumentFileName,
    saveDocxVersion: saveVersion,
    getDocument: vi.fn().mockResolvedValue({ current_version_id: "v1" }),
    listDocumentVersions: vi.fn().mockResolvedValue({ current_version_id: "v1", versions: [] }),
    MikeApiError: class extends Error {},
}));
vi.mock("./EigenpalDocxRenderer", () => ({
    default: (props: DocxRendererProps) => <MockRenderer {...props} />,
}));

function MockRenderer({ mode, toolbarVisible = true, readOnly, onChange, onRevisionsResolved, onReady, onRefused }: DocxRendererProps) {
    const scroll = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (scroll.current && content.current) {
            onReady({ scroll: scroll.current, content: content.current, exportDocx: async () => new Uint8Array([2]).buffer });
            // Marker for tests: the view now holds the surface, so a decision can be stored.
            scroll.current.dataset.registered = "true";
        }
    }, [onReady]);
    return (
        <div ref={scroll} data-testid="renderer" data-mode={mode} data-toolbar={String(toolbarVisible)} data-readonly={String(!!readOnly)}>
            <div ref={content}>Agreement</div>
            <button type="button" onClick={onChange}>type</button>
            <button type="button" onClick={onRefused}>refuse</button>
            <button type="button" onClick={() => onRevisionsResolved?.(["1002", "1001"], "accept")}>decide</button>
        </div>
    );
}

// The renderer registers its surface in a passive effect; deciding before that
// would reach the view with nothing to export and no save would happen.
async function decide() {
    await waitFor(() => expect(screen.getByTestId("renderer").dataset.registered).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "decide" }));
}

beforeEach(() => {
    saveVersion.mockReset();
    saveVersion.mockResolvedValue({ id: "v2", version_number: 2, source: "user_edit", created_at: "", filename: "a.docx" });
    vi.mocked(authenticatedFetch).mockReset();
    vi.mocked(authenticatedFetch).mockResolvedValue(new Response(new Uint8Array([1])));
    getDocumentFileName.mockReset();
    getDocumentFileName.mockImplementation(async (_id: string, versionId: string) => `Deal_${versionId}.docx`);
});
afterEach(cleanup);

it("opens in edit mode with the toolbar for someone who may write", async () => {
    render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    const renderer = await screen.findByTestId("renderer");
    expect(renderer.dataset.mode).toBe("edit");
    expect(renderer.dataset.toolbar).toBe("true");
});

it("stays read-only, without the toolbar and without saving, when the caller may not write", async () => {
    render(<DocxView documentId="doc-1" versionId="v1" canEdit={false} defaultMode="edit" toolbarVisible />);
    const renderer = await screen.findByTestId("renderer");
    expect(renderer.dataset.toolbar).toBe("false");
    expect(saveVersion).not.toHaveBeenCalled();
});

it("does not save by itself; the exposed save writes one version, once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
        const states: (DocxSaveState | null)[] = [];
        render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" onSaveStateChange={(_id, state) => states.push(state)} />);
        fireEvent.click(await screen.findByText("type"));
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        expect(saveVersion).not.toHaveBeenCalled();
        expect(states.at(-1)).toMatchObject({ editable: true, dirty: true });
        await act(async () => { await states.at(-1)!.save!(); });
        expect(saveVersion).toHaveBeenCalledOnce();
        expect(states.at(-1)).toMatchObject({ dirty: false, status: "saved" });
    } finally {
        vi.useRealTimers();
    }
});

it("reports a reader, by omission or canEdit={false}, as not editable and ignores edits", async () => {
    const states: (DocxSaveState | null)[] = [];
    const { unmount } = render(<DocxView documentId="doc-1" versionId="v1" onSaveStateChange={(_id, state) => states.push(state)} />);
    fireEvent.click(await screen.findByText("type"));
    expect(states.at(-1)).toMatchObject({ editable: false, dirty: false });
    expect((await screen.findByTestId("renderer")).dataset.toolbar).toBe("false");
    unmount();
    expect(saveVersion).not.toHaveBeenCalled();
});

it("opens in view mode unless the caller asks for edit mode", async () => {
    render(<DocxView documentId="doc-1" versionId="v1" />);
    const renderer = await screen.findByTestId("renderer");
    expect(renderer.dataset.mode).toBe("view");
    expect(saveVersion).not.toHaveBeenCalled();
});

it("shows its own warning for a refused file, with a Download of the original bytes that stays out after dismissal", async () => {
    downloadBlob.mockClear();
    render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" filename="Deal" />);
    fireEvent.click(await screen.findByRole("button", { name: "refuse" }));
    const popup = await screen.findByRole("alert");
    expect(popup).toHaveTextContent("Couldn't open this document");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(downloadBlob.mock.calls[0][1]).toBe("Deal_v1.docx");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss warning" }));
    expect(screen.queryByText("Couldn't open this document")).toBeNull();
    // The message in the panel stays.
    expect(screen.getByText("This document could not be displayed. Please download it to view it.")).toBeVisible();
});

it("offers no Download for a refusal that follows an edit, whose bytes would lack it", async () => {
    render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
    fireEvent.click(await screen.findByRole("button", { name: "type" }));
    fireEvent.click(await screen.findByRole("button", { name: "refuse" }));
    expect(screen.queryByText("Couldn't open this document")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("could not be displayed");
});

it("a change decided in the document is stored first and only then told to the chat cards", async () => {
    const heard: unknown[] = [];
    const stop = onDocRevisionsResolved((event) => {
        heard.push({ ...event, saved: saveVersion.mock.calls.length });
    });
    try {
        render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
        await decide();
        await waitFor(() => expect(heard).toHaveLength(1));
        expect(saveVersion).toHaveBeenCalledOnce();
        // The card hears of it after the file without the change is stored.
        expect(heard[0]).toEqual({ documentId: "doc-1", ids: ["1002", "1001"], verb: "accept", saved: 1 });
        expect((await screen.findByTestId("renderer")).dataset.readonly).toBe("false");
    } finally {
        stop();
    }
});

it("tells the chat nothing when the decision could not be stored; the failed save says so by itself", async () => {
    const heard: unknown[] = [];
    const stop = onDocRevisionsResolved((event) => heard.push(event));
    try {
        saveVersion.mockRejectedValue(new Error("offline"));
        render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" />);
        await decide();
        await waitFor(() => expect(saveVersion).toHaveBeenCalledOnce());
        await act(async () => { await Promise.resolve(); });
        expect(heard).toEqual([]);
    } finally {
        stop();
    }
});

it("a reader who may not edit decides nothing: no save, no announcement, and the renderer is told it is read-only", async () => {
    const heard: unknown[] = [];
    const stop = onDocRevisionsResolved((event) => heard.push(event));
    try {
        render(<DocxView documentId="doc-2" versionId="v1" canEdit={false} defaultMode="edit" />);
        expect((await screen.findByTestId("renderer")).dataset.readonly).toBe("true");
        fireEvent.click(screen.getByRole("button", { name: "decide" }));
        await act(async () => { await Promise.resolve(); });
        expect(saveVersion).not.toHaveBeenCalled();
        expect(heard).toEqual([]);
    } finally {
        stop();
    }
});

it("tells the chat while its viewer holds unsaved edits, and which version a save made", async () => {
    resetDocumentState();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
        const states: (DocxSaveState | null)[] = [];
        const seen: { dirty: boolean; head: string | null | undefined }[] = [];
        function Probe() {
            seen.push(useDocumentState("doc-1"));
            return null;
        }
        render(<><Probe /><DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" onSaveStateChange={(_id, state) => states.push(state)} /></>);
        fireEvent.click(await screen.findByText("type"));
        await waitFor(() => expect(seen.at(-1)?.dirty).toBe(true));
        await act(async () => { await states.at(-1)!.save!(); });
        await waitFor(() => expect(seen.at(-1)).toMatchObject({ dirty: false, head: "v2" }));
    } finally {
        vi.useRealTimers();
    }
});

it("downloads under the server's name for the version on screen, the saved one after a save", async () => {
    downloadBlob.mockClear();
    let download: (() => Promise<void>) | null = null;
    render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" filename="Deal.docx"
        onDownloadReady={(handler) => { download = handler; }} />);
    await decide();
    await waitFor(() => expect(saveVersion).toHaveBeenCalledOnce());
    await act(async () => download?.());
    // The screen is v2 now, and its file was never fetched again.
    expect(getDocumentFileName).toHaveBeenLastCalledWith("doc-1", "v2");
    expect(downloadBlob).toHaveBeenLastCalledWith(expect.any(Blob), "Deal_v2.docx");
});

it("still downloads, under the stored name, when the server's name cannot be read", async () => {
    downloadBlob.mockClear();
    getDocumentFileName.mockRejectedValue(new Error("no answer"));
    render(<DocxView documentId="doc-1" versionId="v1" canEdit defaultMode="edit" filename="Deal.docx" />);
    // The Download a refused file offers: often the only way to keep it.
    fireEvent.click(await screen.findByRole("button", { name: "refuse" }));
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "Deal.docx"));
    expect(screen.queryByText("Download failed")).toBeNull();
});
