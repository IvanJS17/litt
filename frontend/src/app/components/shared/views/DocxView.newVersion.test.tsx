import { useEffect, useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/app/lib/authEvents";
import { listDocumentVersions } from "@/app/lib/mikeApi";
import { noteDocumentHead, resetDocumentState } from "@/app/lib/documentState";
import { onDocumentVersionChanged } from "@/app/lib/documentVersionChanged";
import type { DocxCloseGuard, DocxRendererProps } from "./DocxRenderer.types";
import { DocxView } from "./DocxView";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import esMX from "../../../../../../packages/i18n/messages/es-MX.json";

// A new version arrives (the assistant saved one) while the person has edits
// that are not saved: they are saved first, or the person is asked. They are
// never dropped silently.

const saveVersion = vi.hoisted(() => vi.fn());
const downloadBlob = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob }));
vi.mock("@/app/lib/authEvents", () => ({ authenticatedFetch: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
    getDocumentFileUrl: (id: string) => "/api/document/" + id,
    getDocumentFileName: async () => "a.docx",
    saveDocxVersion: saveVersion,
    listDocumentVersions: vi.fn().mockResolvedValue({ current_version_id: "v1", versions: [] }),
    MikeApiError: class extends Error {},
}));
vi.mock("./EigenpalDocxRenderer", () => ({
    default: (props: DocxRendererProps) => <MockRenderer {...props} />,
}));

function MockRenderer({ onChange, onReady }: DocxRendererProps) {
    const scroll = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (scroll.current && content.current) onReady({ scroll: scroll.current, content: content.current, exportDocx: async () => new Uint8Array([2]).buffer });
    }, [onReady]);
    return (
        <div ref={scroll} data-testid="renderer" data-docx-renderer="mock" tabIndex={-1}>
            <div ref={content}>Agreement</div>
            <button type="button" onClick={onChange}>type</button>
        </div>
    );
}

// The viewer takes an edit only once its editor has reported ready (DocxView.onChange ignores one
// before that). A test that types the moment the button is on screen races that report, which on a
// slow runner arrives later: wait for the viewer's own «ready» before typing.
const saveState = vi.hoisted(() => ({ ready: false, error: null as string | null, save: undefined as (() => Promise<void>) | undefined }));
const onSaveStateChange = (_id: string, state: { ready: boolean; error: string | null; save?: () => Promise<void> } | null) => {
    saveState.ready = !!state?.ready;
    saveState.error = state?.error ?? null;
    saveState.save = state?.save;
};
async function typeWhenReady() {
    await waitFor(() => expect(saveState.ready).toBe(true));
    fireEvent.click(await screen.findByText("type"));
}
const view = (versionId: string, documentId = "doc-1") =>
    <DocxView documentId={documentId} versionId={versionId} canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} />;

const shownVersion = (container: HTMLElement) => container.querySelector("[data-version-id]")?.getAttribute("data-version-id");
const NEW_TITLE = "There is a more recent version of this document";

beforeEach(() => {
    resetDocumentState();
    vi.mocked(listDocumentVersions).mockReset().mockResolvedValue({ current_version_id: "v1", versions: [] } as never);
    saveState.ready = false;
    saveState.error = null;
    saveState.save = undefined;
    saveVersion.mockReset();
    downloadBlob.mockReset();
    saveVersion.mockResolvedValue({ id: "v2", version_number: 2, source: "user_edit", created_at: "", filename: "a.docx" });
    vi.mocked(authenticatedFetch).mockReset();
    vi.mocked(authenticatedFetch).mockResolvedValue(new Response(new Uint8Array([1])));
});
afterEach(cleanup);

it("loads the new version at once when there is nothing unsaved", async () => {
    const { container, rerender } = render(view("v1"));
    await screen.findByTestId("renderer");
    rerender(view("v3"));
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    expect(screen.queryByText(NEW_TITLE)).toBeNull();
    expect(saveVersion).not.toHaveBeenCalled();
});

it("saves the person's edits before it loads the new version", async () => {
    const { container, rerender } = render(view("v1"));
    await typeWhenReady();
    rerender(view("v3"));
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    expect(saveVersion).toHaveBeenCalledOnce();
    expect(screen.queryByText(NEW_TITLE)).toBeNull();
});

it("warns with ONE calm notice in the viewer, and keeps the person's edits on screen, when they cannot be saved; loading the new version is the person's choice", async () => {
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { container, rerender } = render(view("v1"));
    await typeWhenReady();
    rerender(view("v3"));
    expect(await screen.findByText(NEW_TITLE)).toBeVisible();
    expect(shownVersion(container)).toBe("v1");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    expect(screen.queryByText(NEW_TITLE)).toBeNull();
});

it("after «Load the current version» focus goes to the viewer's container, not to the body", async () => {
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { container, rerender } = render(view("v1"));
    await typeWhenReady();
    rerender(view("v3"));
    const load = await screen.findByRole("button", { name: "Load the current version" });
    load.focus();
    await act(async () => { fireEvent.click(load); });
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    await waitFor(() => expect(screen.getByTestId("renderer")).toHaveFocus());
});

it("speaks es-MX, once, as a status in the viewer (not an alert, not a toast), with two ways out", async () => {
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { container, rerender } = render(
        <IntlClientProvider locale="es-MX" messages={esMX}>{view("v1")}</IntlClientProvider>,
    );
    await typeWhenReady();
    rerender(<IntlClientProvider locale="es-MX" messages={esMX}>{view("v3")}</IntlClientProvider>);
    const notice = (await screen.findByText("Hay una versión más reciente de este documento")).closest("[role='status']") as HTMLElement;
    expect(notice).not.toBeNull();
    expect(container.contains(notice)).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    // One notice, none of the old English text, no second card.
    expect(screen.getAllByText(/versión más reciente|versión actual/i).filter((node) => node.closest("[role='status']") === notice)).not.toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/changed elsewhere|Changes could not be saved|Cambios sin guardar —/);
    expect(notice.className).toMatch(/warning/);
    expect(notice.className).not.toMatch(/destructive|red-/);
    expect(within(notice).getAllByRole("button").map((button) => button.textContent)).toEqual([
        "Cargar la versión actual",
        "Descargar mis cambios",
    ]);
    // Download keeps the person's edits (their live export) and leaves the version alone.
    await act(async () => { fireEvent.click(within(notice).getByRole("button", { name: "Descargar mis cambios" })); });
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(shownVersion(container)).toBe("v1");
    await act(async () => { fireEvent.click(within(notice).getByRole("button", { name: "Cargar la versión actual" })); });
    await waitFor(() => expect(shownVersion(container)).toBe("v3"));
    expect(screen.queryByText("Hay una versión más reciente de este documento")).toBeNull();
});

it("says so in the viewer when a save meets a newer version before one is known: no second error, only a way to keep the edits", async () => {
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    const { container } = render(view("v1"));
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    const title = await screen.findByText(NEW_TITLE);
    expect(title.closest("[role='status']")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/changed elsewhere|Changes could not be saved/)).toBeNull();
    expect(saveState.error).toBeNull();
    // «Load the current version» is ALWAYS offered, next to «Download my changes»
    expect(screen.getByRole("button", { name: "Load the current version" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Download my changes" })).toBeEnabled();
    expect(shownVersion(container)).toBe("v1");
});

it("never blames the assistant when it does not know who made the newer version", async () => {
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    render(view("v1"));
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    const notice = (await screen.findByText(NEW_TITLE)).closest("[role='status']") as HTMLElement;
    expect(notice).not.toHaveTextContent(/assistant/i);
    expect(notice).toHaveTextContent("Your unsaved changes could not be saved on top of it.");
});

it("when only the save met the conflict it names no one, even if this session's head says the assistant made it", async () => {
    // The head this session holds can be older than what the server has: someone else may have saved after it.
    noteDocumentHead("doc-1", "v3", "assistant-edit");
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    render(view("v1"));
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    const notice = (await screen.findByText(NEW_TITLE)).closest("[role='status']") as HTMLElement;
    expect(notice).not.toHaveTextContent(/assistant/i);
    expect(notice).toHaveTextContent("Your unsaved changes could not be saved on top of it.");
});

it("«Load the current version» after a save conflict reads the current version, drops the edits and moves the tab to it", async () => {
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v1b", versions: [{ id: "v1b", version_number: 1 }] } as never);
    const onVersionChange = vi.fn();
    render(<DocxView documentId="doc-1" versionId="v5" canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} onVersionChange={onVersionChange} />);
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    await screen.findByText(NEW_TITLE);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    await waitFor(() => expect(onVersionChange).toHaveBeenCalledWith({ id: "v1b", version_number: 1 }));
});

it("574-R4: with a newer version known AND a save conflict, «Load the current version» reads which one is current", async () => {
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    // the server moved on again after the version this tab was told about (v3): v4 is the current one
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v4", versions: [{ id: "v4", version_number: 4 }] } as never);
    const onVersionChange = vi.fn();
    const withHost = (versionId: string) => (
        <DocxView documentId="doc-1" versionId={versionId} canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} onVersionChange={onVersionChange} />
    );
    const { rerender } = render(withHost("v1"));
    await typeWhenReady();
    rerender(withHost("v3"));
    await screen.findByText(NEW_TITLE);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    await waitFor(() => expect(onVersionChange).toHaveBeenCalledWith({ id: "v4", version_number: 4 }));
});

it("N9: «Load the current version» also announces the version it loaded, once and without a cause, so the explorer moves with the tab", async () => {
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v1b", versions: [{ id: "v1b", version_number: 1 }] } as never);
    const announced: unknown[] = [];
    const stop = onDocumentVersionChanged((change) => announced.push(change));
    render(<DocxView documentId="doc-1" versionId="v5" canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} onVersionChange={vi.fn()} />);
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    await screen.findByText(NEW_TITLE);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    await waitFor(() => expect(announced).toEqual([{ documentId: "doc-1", versionId: "v1b", versionNumber: 1 }]));
    stop();
});

it("M: after its own save the tab moves to the saved version and the editor stays (no remount, no lost undo)", async () => {
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v2", versions: [{ id: "v2", version_number: 2 }] } as never);
    const onVersionChange = vi.fn();
    const element = (versionId: string) => <DocxView documentId="doc-1" versionId={versionId} canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} onVersionChange={onVersionChange} />;
    const { rerender } = render(element("v1"));
    const renderer = await screen.findByTestId("renderer");
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    await waitFor(() => expect(onVersionChange).toHaveBeenCalledWith({ id: "v2", version_number: 2 }));
    // The saved version is read back from the server; the editor stays only because those bytes are
    // the ones the viewer saved (exportDocx above), so wait for that read before asserting.
    vi.mocked(authenticatedFetch).mockImplementation(async () => new Response(new Uint8Array([2])));
    const reads = vi.mocked(authenticatedFetch).mock.calls.length;
    rerender(element("v2"));
    await waitFor(() => expect(vi.mocked(authenticatedFetch).mock.calls.length).toBeGreaterThan(reads));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(screen.getByTestId("renderer")).toBe(renderer);
});

it("when the current version cannot be read it says so, calmly, and the edits stay", async () => {
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    vi.mocked(listDocumentVersions).mockRejectedValue(new Error("offline"));
    const onVersionChange = vi.fn();
    render(<DocxView documentId="doc-1" versionId="v5" canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} onVersionChange={onVersionChange} />);
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    await screen.findByText(NEW_TITLE);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    expect(await screen.findByText(/Could not load the current version/)).toBeInTheDocument();
    expect(onVersionChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Download my changes" })).toBeEnabled();
});

it("says a plain save failure in the person's language, and as an error", async () => {
    saveVersion.mockRejectedValue(new Error("boom"));
    render(<IntlClientProvider locale="es-MX" messages={esMX}>{view("v1")}</IntlClientProvider>);
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    expect(saveState.error).toMatch(/No se pudieron guardar los cambios/);
    expect(screen.queryByText("Hay una versión más reciente de este documento")).toBeNull();
});

it("opens a different document at once, whatever its tab had", async () => {
    const { container, rerender } = render(view("v1"));
    await typeWhenReady();
    rerender(view("w1", "doc-2"));
    await waitFor(() => expect(shownVersion(container)).toBe("w1"));
});

it("W1: a cause seen for ANOTHER version never makes the notice blame the assistant", async () => {
    noteDocumentHead("doc-1", "v9", "assistant-edit");
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { rerender } = render(view("v1"));
    await typeWhenReady();
    rerender(view("v3"));
    const notice = (await screen.findByText(NEW_TITLE)).closest("[role='status']") as HTMLElement;
    expect(notice).not.toHaveTextContent(/assistant/i);
});

it("W1: the assistant is named when the waiting version is the one it made", async () => {
    noteDocumentHead("doc-1", "v3", "assistant-edit");
    saveVersion.mockRejectedValue(new Error("document_version_conflict"));
    const { rerender } = render(view("v1"));
    await typeWhenReady();
    rerender(view("v3"));
    const notice = (await screen.findByText(NEW_TITLE)).closest("[role='status']") as HTMLElement;
    expect(notice).toHaveTextContent("The assistant saved a new version");
});

// A host like the project page: asks before it moves if the viewer still holds edits.
function Host({ moves, document: docId = "doc-1", initial = "v5" }: { moves: boolean; document?: string; initial?: string }) {
    const [version, setVersion] = useState(initial);
    const guard = useRef<DocxCloseGuard | null>(null);
    return (
        <>
            <output aria-label="asked">{String(asked.count)}</output>
            <DocxView
                documentId={docId}
                versionId={version}
                canEdit
                defaultMode="edit"
                onSaveStateChange={onSaveStateChange}
                onCloseGuardReady={(next) => { guard.current = next; }}
                onVersionChange={(next) => {
                    if (guard.current?.hasUnsavedChanges()) asked.count += 1; // the generic «Discard unsaved changes?» popup
                    else if (moves) setVersion(next.id);
                }}
            />
        </>
    );
}
const asked = { count: 0 };

it("W2: «Load the current version» takes ONE click: the host is not asked again, the edits are dropped, the tab moves", async () => {
    asked.count = 0;
    saveVersion.mockRejectedValue(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v1b", versions: [{ id: "v1b", version_number: 1 }] } as never);
    const { container } = render(<Host moves />);
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    await screen.findByText(NEW_TITLE);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    await waitFor(() => expect(shownVersion(container)).toBe("v1b"));
    expect(asked.count).toBe(0);
    expect(screen.queryByText(NEW_TITLE)).toBeNull();
});

it("W2: if the move does not happen nothing was discarded: the edits stay and saving still works", async () => {
    asked.count = 0;
    saveVersion.mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "document_version_conflict" }));
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v1b", versions: [{ id: "v1b", version_number: 1 }] } as never);
    const { container } = render(<Host moves={false} />);
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); });
    await screen.findByText(NEW_TITLE);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load the current version" })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(shownVersion(container)).toBe("v5");
    saveVersion.mockResolvedValue({ id: "v6", version_number: 6, source: "user_edit", created_at: "", filename: "a.docx" });
    await act(async () => { await saveState.save?.(); });
    expect(saveVersion).toHaveBeenCalledTimes(2);
});

it("edits made after the viewer's own save are saved first when the tab moves back to that saved version", async () => {
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v2", versions: [{ id: "v2", version_number: 2 }] } as never);
    const onVersionChange = vi.fn();
    const element = (versionId: string) => <DocxView documentId="doc-1" versionId={versionId} canEdit defaultMode="edit" onSaveStateChange={onSaveStateChange} onVersionChange={onVersionChange} />;
    const { rerender } = render(element("v1"));
    await typeWhenReady();
    await act(async () => { await saveState.save?.(); }); // v2 is this viewer's own save
    await waitFor(() => expect(onVersionChange).toHaveBeenCalledWith({ id: "v2", version_number: 2 }));
    expect(saveVersion).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByText("type")); // typed again after it
    rerender(element("v2")); // a route moves the tab to the version it saved earlier
    await waitFor(() => expect(saveVersion).toHaveBeenCalledTimes(2));
});
