import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    bulkDeleteLibraryDocuments,
    deleteDocument,
    deleteDocumentVersion,
    deleteLibraryFolder,
    deleteProject,
    deleteProjectFolder,
    deleteTrashedDocument,
    deleteWorkflow,
    deleteWorkflowAsset,
} from "./mikeApi";
import { setStepUpRunner } from "./stepUpRunner";

// Every call that permanently destroys document bytes goes through the
// second-factor prompt (`withStepUp`) and hits the route the backend guards.
const fetched = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/authEvents", () => ({ authenticatedFetch: fetched }));

const CALLS: [string, () => Promise<unknown>, string][] = [
    ["deleteTrashedDocument", () => deleteTrashedDocument("p1", "d1"), "/projects/p1/trash/d1"],
    ["deleteDocument", () => deleteDocument("d1"), "/single-documents/d1"],
    ["deleteDocumentVersion", () => deleteDocumentVersion("d1", "v1"), "/single-documents/d1/versions/v1"],
    ["deleteProjectFolder", () => deleteProjectFolder("p1", "f1"), "/projects/p1/folders/f1"],
    ["deleteProject", () => deleteProject("p1"), "/projects/p1"],
    ["deleteLibraryFolder", () => deleteLibraryFolder("files", "f1"), "/library/files/folders/f1"],
    ["bulkDeleteLibraryDocuments", () => bulkDeleteLibraryDocuments("files", ["d1"]), "/library/files/documents/bulk-delete"],
    ["deleteWorkflow", () => deleteWorkflow("w1"), "/workflows/w1"],
    ["deleteWorkflowAsset", () => deleteWorkflowAsset("w1", "a1"), "/workflows/w1/assets/a1"],
];

describe("permanent deletes", () => {
    beforeEach(() => {
        fetched.mockReset();
        fetched.mockImplementation(async () => Response.json({ deleted_version_id: "v1", current_version_id: null }));
        setStepUpRunner(null);
    });

    it.each(CALLS)("%s sends its request to the guarded route, through the second-factor prompt", async (name, call, suffix) => {
        const seen = vi.fn();
        setStepUpRunner((action) => {
            seen();
            return action();
        });
        await call();
        expect(seen).toHaveBeenCalledTimes(1);
        const [url, init] = fetched.mock.calls[0];
        expect(String(url)).toContain(suffix);
        expect(init.method).toBe(name === "bulkDeleteLibraryDocuments" ? "POST" : "DELETE");
    });
});
