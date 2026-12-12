import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({ listDocumentVersions: mocks.list }));

import { followDocumentVersion, resetFollowedVersions } from "./followDocumentVersion";
import { resetDocumentState } from "./documentState";

const v = (id: string) => ({ id, version_number: 1 });
beforeEach(() => {
    mocks.list.mockReset();
    resetFollowedVersions();
    resetDocumentState();
});

describe("followDocumentVersion: one truth of the version after a decision", () => {
    it("hands the viewer the version the decision made, found in the document's list", async () => {
        mocks.list.mockResolvedValue({ current_version_id: "v3", versions: [v("v2"), v("v3")] });
        const apply = vi.fn();
        await followDocumentVersion("d1", "v3", apply);
        expect(apply).toHaveBeenCalledWith(v("v3"));
    });

    it("asks once for the same version, however many decisions announce it", async () => {
        mocks.list.mockResolvedValue({ current_version_id: "v3", versions: [v("v3")] });
        const apply = vi.fn();
        await Promise.all([followDocumentVersion("d1", "v3", apply), followDocumentVersion("d1", "v3", apply)]);
        await followDocumentVersion("d1", "v3", apply);
        expect(mocks.list).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledTimes(1);
    });

    it("a bulk decision that makes several versions ends on the last one", async () => {
        mocks.list
            .mockResolvedValueOnce({ current_version_id: "v3", versions: [v("v3")] })
            .mockResolvedValueOnce({ current_version_id: "v5", versions: [v("v3"), v("v4"), v("v5")] });
        const apply = vi.fn();
        const first = followDocumentVersion("d1", "v3", apply);
        const second = followDocumentVersion("d1", "v5", apply);
        await Promise.all([first, second]);
        expect(apply).toHaveBeenLastCalledWith(v("v5"));
    });

    it("a version that is not in the list, or a list that cannot be read, moves nothing and does not throw", async () => {
        const apply = vi.fn();
        const onFail = vi.fn();
        mocks.list.mockResolvedValueOnce({ current_version_id: "v3", versions: [v("v2")] });
        await followDocumentVersion("d1", "v3", apply, onFail);
        mocks.list.mockRejectedValueOnce(new Error("offline"));
        await followDocumentVersion("d2", "v3", apply, onFail);
        expect(apply).not.toHaveBeenCalled();
        // never silent: the caller is told both times
        expect(onFail).toHaveBeenCalledTimes(2);
        // and a later decision is still followed
        mocks.list.mockResolvedValueOnce({ current_version_id: "v4", versions: [v("v4")] });
        await followDocumentVersion("d1", "v4", apply);
        expect(apply).toHaveBeenCalledWith(v("v4"));
    });
});

describe("M: a version that moved the head without moving the viewer is not remembered as followed", () => {
    it("after following v3, a change to v4 that moved nobody makes a later change back to v3 news again", async () => {
        const { headMovedTo } = await import("./followDocumentVersion");
        mocks.list.mockResolvedValue({ current_version_id: "v3", versions: [v("v3")] });
        const apply = vi.fn();
        await followDocumentVersion("d1", "v3", apply);
        headMovedTo("d1", "v4");
        await followDocumentVersion("d1", "v3", apply);
        expect(apply).toHaveBeenCalledTimes(2);
    });
});
