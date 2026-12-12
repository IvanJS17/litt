import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: vi.fn(), getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({ listDocumentVersions: mocks.list, getDocument: mocks.getDocument }));

import { act, renderHook } from "@testing-library/react";
import { noteDocumentHead, resetDocumentState, useDocumentState, useHeadCause, useWithdrawnVersions } from "./documentState";
import { documentVersionChanged, onDocumentVersionChanged } from "./documentVersionChanged";
import { resetFollowedVersions } from "./followDocumentVersion";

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
});
