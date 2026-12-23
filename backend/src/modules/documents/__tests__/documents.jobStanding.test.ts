import { beforeEach, describe, expect, it, vi } from "vitest";
import { scriptedDb } from "../../../__tests__/helpers/scriptedDb";
import type { DbJob } from "../../../lib/dbq/types";
import { DbJobDeferredError } from "../../../lib/dbq/types";

const mocks = vi.hoisted(() => ({ download: vi.fn(), upload: vi.fn(), convert: vi.fn(), enqueue: vi.fn() }));
vi.mock("../../../lib/storage", () => ({
    downloadFile: mocks.download,
    uploadFile: mocks.upload,
    extractedTextKey: (id: string) => `extracted-text/${id}.txt`,
    storageEnabled: true,
}));
vi.mock("../../../lib/convert", () => ({ docxToPdf: mocks.convert, convertedPdfKey: () => "converted.pdf" }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueue }));

import { processClaimedJob } from "../../../lib/dbq/runner";
import { runConversionJob } from "../documents.conversion";
import { handleDocumentExtractText, processDocumentTextInline } from "../documents.indexing";
import { handleDocumentPrecomputeText } from "../documents.textJobs";

const job = (kind: string, payload: Record<string, unknown>): DbJob => ({
    id: "job", kind, payload, status: "running", attempts: 1, max_attempts: 3, run_at: "",
    claimed_at: "2026-12-23T00:00:00Z", finished_at: null, last_error: null, dedupe_key: null, result: null, created_at: "",
});
const version = { id: "v", document_id: "d", storage_path: "source", file_type: "docx", text_revision: "r" };
const trashed = { table: "documents", data: { trashed_at: "2026-12-01T00:00:00Z" } };
const gone = { table: "documents", data: null };

const JOBS = [
    {
        kind: "document.extract_text",
        before: [{ table: "document_versions", data: version }],
        run: (db: Parameters<typeof runConversionJob>[1]) =>
            handleDocumentExtractText(db!, job("document.extract_text", { versionId: "v", revision: "r" })),
    },
    {
        kind: "document.precompute_text",
        before: [{ table: "document_versions", data: { id: "v", document_id: "d", size_bytes: 1 } }],
        run: (db: Parameters<typeof runConversionJob>[1]) =>
            handleDocumentPrecomputeText(db!, job("document.precompute_text", { versionId: "v", storagePath: "source", fileType: "doc" })),
    },
    {
        kind: "conversion.convert",
        before: [],
        run: (db: Parameters<typeof runConversionJob>[1]) =>
            runConversionJob({ documentId: "d", versionId: "v", userId: "u", storagePath: "source", fileType: "docx" }, db),
    },
];

beforeEach(() => vi.resetAllMocks());

describe.each(JOBS)("$kind, when it runs", ({ before, run }) => {
    const untouched = () => {
        expect(mocks.download).not.toHaveBeenCalled();
        expect(mocks.upload).not.toHaveBeenCalled();
        expect(mocks.convert).not.toHaveBeenCalled();
    };

    it("is put off, unread, while the document is in the Papelera", async () => {
        const fake = scriptedDb([...before, trashed]);
        const error = await run(fake.db).catch((err: unknown) => err);
        expect(error).toBeInstanceOf(DbJobDeferredError);
        expect((error as DbJobDeferredError).code).toBe("document_in_papelera");
        expect(Date.parse((error as DbJobDeferredError).runAt)).toBeGreaterThan(Date.now());
        untouched();
        fake.done();
    });

    it("does nothing with a document deleted for good", async () => {
        const retired = before[0] && "data" in before[0] && !("storage_path" in (before[0].data as object));
        const fake = scriptedDb([...before, gone]);
        await run(fake.db);
        untouched();
        // The legacy-text cache of a purged document is retired, as for a purged version.
        expect(mocks.enqueue).toHaveBeenCalledTimes(retired ? 1 : 0);
        fake.done();
    });
});

it("keeps a job for a document in the Papelera pending, without spending an attempt", async () => {
    const fake = scriptedDb([{ table: "document_versions", data: version }, trashed, { table: "db_jobs", op: "update" }]);
    await processClaimedJob(fake.db, { "document.extract_text": handleDocumentExtractText },
        job("document.extract_text", { versionId: "v", revision: "r" }));
    expect(fake.calls[2].payload).toMatchObject({ status: "pending", attempts: 0 });
    fake.done();
});

it("does not mark the text failed on the path with no queue runner either", async () => {
    vi.stubEnv("DB_JOBS_ENABLED", "false");
    const fake = scriptedDb([
        { table: "db_jobs", data: [{ ...job("document.extract_text", { versionId: "v", revision: "r" }), status: "pending" }] },
        { table: "document_versions", data: version },
        trashed,
        { table: "db_jobs", op: "update" },
    ]);
    await processDocumentTextInline(fake.db, ["v"]);
    expect(fake.calls[3].payload).toEqual({ run_at: expect.any(String) });
    fake.done();
    vi.unstubAllEnvs();
});
