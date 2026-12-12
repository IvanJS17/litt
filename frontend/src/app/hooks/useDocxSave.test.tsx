import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDocxSave } from "./useDocxSave";
import { listDocumentVersions, saveDocxVersion } from "@/app/lib/mikeApi";
import { UploadBatchError } from "@mike/client";
import { invalidateDocxBytes } from "./useFetchDocxBytes";
import { noteDocumentHead } from "@/app/lib/documentState";
import { notifyError } from "@/app/lib/userFacingError";

vi.mock("@/app/lib/mikeApi", () => ({
    listDocumentVersions: vi.fn(), saveDocxVersion: vi.fn(),
    MikeApiError: class extends Error {},
}));
vi.mock("./useFetchDocxBytes", () => ({ invalidateDocxBytes: vi.fn() }));
vi.mock("@/app/lib/documentState", () => ({ noteDocumentHead: vi.fn(), claimVersionAnnouncement: () => true, noteVersionWithdrawn: vi.fn() }));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError: vi.fn(),
}));
const original = new Uint8Array([1]).buffer;
const edited = new Uint8Array([2]).buffer;
let saves = 0;
const exportDocx = vi.fn<() => Promise<ArrayBuffer>>();
const options = () => ({ documentId: "doc", versionId: "v1", filename: "Agreement.docx", bytes: original, enabled: true, exportDocx });
beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    saves = 0;
    exportDocx.mockResolvedValue(edited);
    vi.mocked(saveDocxVersion).mockImplementation(async () => ({ id: `v${++saves + 1}`, version_number: saves + 1, source: "user_edit", created_at: "", filename: "Agreement.docx" }));
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v1", versions: [] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("never saves on its own, however long it waits; one explicit save makes one NEW version and evicts cached bytes", async () => {
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    act(() => result.current.markChanged());
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(saveDocxVersion).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ dirty: true, status: "idle" });
    await act(() => result.current.save());
    expect(saveDocxVersion).toHaveBeenCalledExactlyOnceWith("doc", "v1", expect.objectContaining({ name: "Agreement.docx", size: 1 }));
    expect(result.current).toMatchObject({ dirty: false, status: "saved", error: null });
    expect(invalidateDocxBytes).toHaveBeenCalledWith("doc");
    await act(() => result.current.save());
    expect(saveDocxVersion).toHaveBeenCalledOnce();
});

it("serializes saves; an edit made during an upload stays dirty for the next explicit save, built on the new version", async () => {
    let finish!: () => void;
    vi.mocked(saveDocxVersion).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ id: "v2", version_number: 2, source: "user_edit", created_at: "", filename: "Agreement.docx" }); }));
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    let pending!: Promise<void>;
    await act(async () => { pending = result.current.save(); await vi.waitFor(() => expect(saveDocxVersion).toHaveBeenCalledOnce()); });
    exportDocx.mockResolvedValue(new Uint8Array([3]).buffer);
    act(() => result.current.markChanged());
    expect(result.current.dirty).toBe(true);
    expect(result.current.save()).toBe(pending);
    await act(async () => { finish(); await pending; });
    expect(saveDocxVersion).toHaveBeenCalledOnce();
    // Unsaved, not stuck on "saving": the Save button is enabled again.
    expect(result.current).toMatchObject({ dirty: true, status: "idle" });
    await act(() => result.current.save());
    expect(saveDocxVersion).toHaveBeenCalledTimes(2);
    expect(vi.mocked(saveDocxVersion).mock.calls[0][1]).toBe("v1");
    expect(vi.mocked(saveDocxVersion).mock.calls[1][1]).toBe("v2");
    expect(result.current.dirty).toBe(false);
});

it("retains dirty state on conflict and does not retry automatically", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new UploadBatchError("internal details", [{ clientId: "a", filename: "a.docx", status: "error", result: null, errorCode: "document_changed" }]));
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    // A conflict is not an error: the viewer's one notice speaks, not this hook.
    expect(result.current.error).toBeNull();
    expect(result.current.conflict).toBe(true);
    expect(result.current.dirty).toBe(true);
    act(() => result.current.markChanged());
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(saveDocxVersion).toHaveBeenCalledOnce();
    await act(() => result.current.save());
    expect(result.current).toMatchObject({ dirty: false, status: "saved", conflict: false });
});

it("keeps a failed save retryable and resolves an unpinned version before writing", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new Error("private storage detail"));
    const { result } = renderHook(() => useDocxSave({ ...options(), versionId: null }));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(result.current.error).toMatch(/could not be saved/);
    expect(result.current.error).not.toMatch(/private/);
    expect(result.current.dirty).toBe(true);
    await act(() => result.current.save());
    expect(listDocumentVersions).toHaveBeenCalledOnce();
    expect(result.current.dirty).toBe(false);
});

it("does not upload local previews or unchanged documents", async () => {
    const { result } = renderHook(() => useDocxSave({ ...options(), enabled: false }));
    await act(() => result.current.save());
    act(() => result.current.markChanged());
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(() => result.current.save());
    expect(saveDocxVersion).not.toHaveBeenCalled();
});

it("flushes a pending edit when its viewer unmounts", async () => {
    const { result, unmount } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    unmount();
    await vi.waitFor(() => expect(saveDocxVersion).toHaveBeenCalledOnce());
});

it("retries a failed save when its viewer closes, so the edits are not dropped", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new Error("network"));
    const { result, unmount } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(result.current.status).toBe("error");
    unmount();
    await vi.waitFor(() => expect(saveDocxVersion).toHaveBeenCalledTimes(2));
});

it("does not retry a conflicting save when its viewer closes", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new UploadBatchError("internal details", [{ clientId: "a", filename: "a.docx", status: "error", result: null, errorCode: "document_changed" }]));
    const { result, unmount } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(saveDocxVersion).toHaveBeenCalledOnce();
});

it("keeps failed and conflicting drafts open until saved or explicitly discarded", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new Error("network"));
    const { result, unmount } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(async () => { expect(await result.current.prepareClose()).toBe(false); });
    expect(result.current.hasUnsavedChanges()).toBe(true);
    await act(async () => { expect(await result.current.prepareClose()).toBe(true); });
    expect(result.current.hasUnsavedChanges()).toBe(false);
    act(() => result.current.markChanged());
    act(() => result.current.discard());
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(saveDocxVersion).toHaveBeenCalledTimes(2);
});

it("treats the server's version-conflict code as a conflict and does not retry it", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(Object.assign(new Error("409"), { code: "document_version_conflict" }));
    const { result, unmount } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(result.current.error).toBeNull();
    expect(result.current.conflict).toBe(true);
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(saveDocxVersion).toHaveBeenCalledOnce();
});

it("never rolls the editor back to a pinned version after saving a newer one", async () => {
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    // The pinned version v1 is refetched later: its bytes predate the saved edits.
    expect(result.current.adoptSnapshot(new Uint8Array([9]).buffer, result.current.captureSnapshotRevision())).toBe(false);
});

it("adopts a different snapshot of an unpinned document and saves on top of the latest version", async () => {
    const { result } = renderHook(() => useDocxSave({ ...options(), versionId: null }));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(listDocumentVersions).toHaveBeenCalledOnce();
    expect(result.current.adoptSnapshot(new Uint8Array([9]).buffer, result.current.captureSnapshotRevision())).toBe(true);
    exportDocx.mockResolvedValue(new Uint8Array([4]).buffer);
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    // The base was re-resolved, not carried over from the save before the new snapshot.
    expect(listDocumentVersions).toHaveBeenCalledTimes(2);
});

it("tells the user when the save made on unmount fails, since no viewer is left to show it", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new Error("offline"));
    const { result, unmount } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    unmount();
    await vi.waitFor(() => expect(notifyError).toHaveBeenCalledOnce());
    expect(vi.mocked(notifyError).mock.calls[0][1]).toMatchObject({ operation: "documents.edit" });
});

it("shows no toast for a failed save while the viewer is mounted: it shows the error itself", async () => {
    vi.mocked(saveDocxVersion).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(result.current.status).toBe("error");
    expect(notifyError).not.toHaveBeenCalled();
});

it("saves edits made during an upload before a close, so the keep-or-discard popup is not raised", async () => {
    let finish!: () => void;
    vi.mocked(saveDocxVersion).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ id: "v2", version_number: 2, source: "user_edit", created_at: "", filename: "Agreement.docx" }); }));
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(async () => { void result.current.save(); await vi.waitFor(() => expect(saveDocxVersion).toHaveBeenCalledOnce()); });
    act(() => result.current.markChanged());
    let closing!: Promise<boolean>;
    act(() => { closing = result.current.prepareClose(); });
    await act(async () => { finish(); expect(await closing).toBe(true); });
    expect(saveDocxVersion).toHaveBeenCalledTimes(2);
});

it("ignores changes while editing is disabled", async () => {
    const { result } = renderHook(() => useDocxSave({ ...options(), enabled: false }));
    act(() => result.current.markChanged());
    expect(result.current.dirty).toBe(false);
    await act(() => result.current.save());
    expect(saveDocxVersion).not.toHaveBeenCalled();
});

it("tells the chat which version each save made, so a reply's «Volver» knows the document moved on", async () => {
    const { result } = renderHook(() => useDocxSave(options()));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(noteDocumentHead).toHaveBeenCalledExactlyOnceWith("doc", "v2", "save");
});

it("M: a save hands the version it made to the tab through the follow path, even after the tab followed another version", async () => {
    const { resetFollowedVersions, followDocumentVersion } = await import("@/app/lib/followDocumentVersion");
    resetFollowedVersions();
    // the tab had followed a change of version («Volver» to v1)
    vi.mocked(listDocumentVersions).mockResolvedValue({ current_version_id: "v1", versions: [{ id: "v1", version_number: 1 }, { id: "v2", version_number: 2 }] } as never);
    await followDocumentVersion("doc", "v1", vi.fn());
    const onVersionSaved = vi.fn();
    const { result } = renderHook(() => useDocxSave({ ...options(), onVersionSaved }));
    act(() => result.current.markChanged());
    await act(() => result.current.save());
    expect(onVersionSaved).toHaveBeenCalledExactlyOnceWith({ id: "v2", version_number: 2 });
});
