import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({ getDocument: mocks.getDocument }));

import { noteDocumentHead, resetDocumentState, setViewerDirty, useDocumentState } from "./documentState";

beforeEach(() => {
    resetDocumentState();
    mocks.getDocument.mockReset();
});
afterEach(cleanup);

describe("documentState: what the chat knows of a document without asking again", () => {
    it("reads the current version once for any number of cards of the same document", async () => {
        mocks.getDocument.mockResolvedValue({ current_version_id: "v2" });
        const a = renderHook(() => useDocumentState("d1"));
        const b = renderHook(() => useDocumentState("d1"));
        expect(a.result.current.head).toBeUndefined();
        await waitFor(() => expect(a.result.current.head).toBe("v2"));
        expect(b.result.current.head).toBe("v2");
        expect(mocks.getDocument).toHaveBeenCalledTimes(1);
        // a card mounted later reuses the answer
        const c = renderHook(() => useDocumentState("d1"));
        expect(c.result.current.head).toBe("v2");
        expect(mocks.getDocument).toHaveBeenCalledTimes(1);
    });

    it("a document without a current version, or a read that failed, is «unknown» (null), never a guess", async () => {
        mocks.getDocument.mockResolvedValueOnce({ current_version_id: null }).mockRejectedValueOnce(new Error("offline"));
        const a = renderHook(() => useDocumentState("d1"));
        const b = renderHook(() => useDocumentState("d2"));
        await waitFor(() => expect(a.result.current.head).toBeNull());
        await waitFor(() => expect(b.result.current.head).toBeNull());
    });

    it("a version learned from a decision, a save or a restore replaces the read and reaches every card", async () => {
        mocks.getDocument.mockResolvedValue({ current_version_id: "v2" });
        const a = renderHook(() => useDocumentState("d1"));
        await waitFor(() => expect(a.result.current.head).toBe("v2"));
        act(() => noteDocumentHead("d1", "v3"));
        expect(a.result.current.head).toBe("v3");
        act(() => noteDocumentHead("d1", "v3"));
        expect(a.result.current.head).toBe("v3");
    });

    it("a version learned while the read is on its way wins over the read", async () => {
        let finish!: (value: unknown) => void;
        mocks.getDocument.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        const a = renderHook(() => useDocumentState("d1"));
        act(() => noteDocumentHead("d1", "v4"));
        await act(async () => { finish({ current_version_id: "v2" }); });
        expect(a.result.current.head).toBe("v4");
    });

    it("a version noted before any read needs no read at all", () => {
        noteDocumentHead("d9", "v7");
        const a = renderHook(() => useDocumentState("d9"));
        expect(a.result.current.head).toBe("v7");
        expect(mocks.getDocument).not.toHaveBeenCalled();
    });

    it("knows whether the open viewer of the document holds unsaved edits", () => {
        mocks.getDocument.mockResolvedValue({ current_version_id: "v2" });
        const a = renderHook(() => useDocumentState("d1"));
        expect(a.result.current.dirty).toBe(false);
        act(() => setViewerDirty("d1", true));
        expect(a.result.current.dirty).toBe(true);
        act(() => setViewerDirty("d1", true));
        act(() => setViewerDirty("d1", false));
        expect(a.result.current.dirty).toBe(false);
        act(() => setViewerDirty("other", false));
    });
});

describe("documentState under the React Compiler (what production runs)", () => {
    it("the hook is compiled by the same compiler as next build", () => {
        // The compiler's memo cache is `_c(n)` from react/compiler-runtime.
        expect(String(useDocumentState)).toMatch(/\$\[\d+\]|compiler-runtime|_c\(/);
    });

    it("a version that arrives after the first render reaches the hook (head was stuck on «being read»)", async () => {
        mocks.getDocument.mockResolvedValue({ current_version_id: "v2" });
        const a = renderHook(() => useDocumentState("d1"));
        expect(a.result.current.head).toBeUndefined();
        await waitFor(() => expect(a.result.current.head).toBe("v2"));
        act(() => noteDocumentHead("d1", "v3"));
        expect(a.result.current.head).toBe("v3");
    });

    it("a re-render with nothing changed hands back the same answer", () => {
        noteDocumentHead("d1", "v1");
        const a = renderHook(() => useDocumentState("d1"));
        const first = a.result.current;
        a.rerender();
        expect(a.result.current).toBe(first);
    });

    it("the unsaved-edits flag reaches the hook the same way", () => {
        noteDocumentHead("d1", "v1");
        const a = renderHook(() => useDocumentState("d1"));
        expect(a.result.current.dirty).toBe(false);
        act(() => setViewerDirty("d1", true));
        expect(a.result.current.dirty).toBe(true);
        act(() => setViewerDirty("d1", false));
        expect(a.result.current.dirty).toBe(false);
    });
});

describe("N10: a turn is withdrawn whenever the head is the version it started from", () => {
    it("derived once in the store: live, and not for a head that is anything else", async () => {
        const { registerTurn, useWithdrawnVersions } = await import("./documentState");
        const w = renderHook(() => useWithdrawnVersions());
        act(() => registerTurn("d1", "v3", "v1"));
        expect(w.result.current.has("v3")).toBe(false);
        act(() => noteDocumentHead("d1", "v2"));
        expect(w.result.current.has("v3")).toBe(false);
        act(() => noteDocumentHead("d1", "v1"));
        expect(w.result.current.has("v3")).toBe(true);
        act(() => noteDocumentHead("d1", "v4"));
        expect(w.result.current.has("v3")).toBe(false);
    });
});
