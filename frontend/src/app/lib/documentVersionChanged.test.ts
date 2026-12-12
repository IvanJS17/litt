import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: vi.fn(), getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({ listDocumentVersions: mocks.list, getDocument: mocks.getDocument }));

import { act, renderHook } from "@testing-library/react";
import { noteDocumentHead, resetDocumentState, useDocumentState, useHeadCause, useWithdrawnVersions } from "./documentState";
import { documentVersionChanged, onDocumentVersionChanged } from "./documentVersionChanged";
import { reportOpenDocuments, resetFollowedVersions } from "./followDocumentVersion";

beforeEach(() => {
    vi.clearAllMocks();
    resetDocumentState();
    resetFollowedVersions();
    mocks.getDocument.mockResolvedValue({ current_version_id: "v9" });
});

describe("documentVersionChanged: the one path for a change of version", () => {
    it("updates the head, records the cause, withdraws the undone turn and tells every host once", () => {
        const heard = vi.fn();
        const stop = onDocumentVersionChanged(heard);
        const head = renderHook(() => useDocumentState("d1"));
        const cause = renderHook(() => useHeadCause("d1"));
        const withdrawn = renderHook(() => useWithdrawnVersions());
        const change = { documentId: "d1", versionId: "v1", versionNumber: 1, cause: "undo" as const, withdrawnVersionId: "v3" };
        act(() => {
            documentVersionChanged(change);
            documentVersionChanged(change);
        });
        expect(heard).toHaveBeenCalledTimes(1);
        expect(heard).toHaveBeenCalledWith(change);
        expect(head.result.current.head).toBe("v1");
        expect(cause.result.current).toBe("undo");
        expect(withdrawn.result.current.has("v3")).toBe(true);
        stop();
    });

    it("moves the viewer through followDocumentVersion, and says so when it cannot", async () => {
        mocks.list.mockResolvedValue({ versions: [{ id: "v1", version_number: 1 }] });
        const move = vi.fn();
        documentVersionChanged({ documentId: "d1", versionId: "v1", cause: "decision" }, { moveViewer: move });
        await vi.waitFor(() => expect(move).toHaveBeenCalledWith({ id: "v1", version_number: 1 }));
        mocks.list.mockRejectedValue(new Error("offline"));
        const fail = vi.fn();
        documentVersionChanged({ documentId: "d2", versionId: "x", cause: "decision" }, { moveViewer: move, onViewerFail: fail });
        await vi.waitFor(() => expect(fail).toHaveBeenCalled());
    });

    it("a version nobody announced has no known cause (never guessed)", () => {
        const cause = renderHook(() => useHeadCause("d1"));
        expect(cause.result.current).toBeUndefined();
    });

    it("a head already known without a cause learns its cause, and the same cause again is no news", () => {
        const cause = renderHook(() => useHeadCause("d1"));
        act(() => noteDocumentHead("d1", "v1"));
        expect(cause.result.current).toBeUndefined();
        act(() => noteDocumentHead("d1", "v1", "decision"));
        expect(cause.result.current).toBe("decision");
        act(() => noteDocumentHead("d1", "v1", "decision"));
        expect(cause.result.current).toBe("decision");
    });

    it("W1: a cause is kept per version: it never speaks for another one", () => {
        const here = renderHook(() => useHeadCause("d1", "v3"));
        const other = renderHook(() => useHeadCause("d1", "v5"));
        const current = renderHook(() => useHeadCause("d1"));
        act(() => noteDocumentHead("d1", "v3", "assistant-edit"));
        expect(here.result.current).toBe("assistant-edit");
        expect(other.result.current).toBeUndefined();
        expect(current.result.current).toBe("assistant-edit");
        act(() => noteDocumentHead("d1", "v4"));
        expect(here.result.current).toBeUndefined(); // a newer head without a seen cause: nothing is claimed
        expect(current.result.current).toBeUndefined();
    });

    it("W4: a version for a document no viewer shows is noted but its versions are not read", async () => {
        reportOpenDocuments("host", ["other"]);
        const move = vi.fn();
        documentVersionChanged({ documentId: "d1", versionId: "v1", cause: "decision" }, { moveViewer: move });
        await Promise.resolve();
        expect(mocks.list).not.toHaveBeenCalled();
        expect(move).not.toHaveBeenCalled();
        const head = renderHook(() => useDocumentState("d1"));
        expect(head.result.current.head).toBe("v1");
        // a host that leaves forgets what it showed: with no host reporting, every version is followed
        reportOpenDocuments("host", null);
        mocks.list.mockResolvedValue({ versions: [{ id: "v1", version_number: 1 }] });
        documentVersionChanged({ documentId: "d1", versionId: "v1b", cause: "decision" }, { moveViewer: move });
        await vi.waitFor(() => expect(mocks.list).toHaveBeenCalled());
        // a host that shows it does read
        reportOpenDocuments("host", ["d1"]);
        mocks.list.mockResolvedValue({ versions: [{ id: "v2", version_number: 2 }] });
        mocks.list.mockResolvedValue({ versions: [{ id: "v2", version_number: 2 }] });
        reportOpenDocuments("host", ["d1"]);
        documentVersionChanged({ documentId: "d1", versionId: "v2", cause: "decision" }, { moveViewer: move });
        await vi.waitFor(() => expect(move).toHaveBeenCalledWith({ id: "v2", version_number: 2 }));
    });
});
