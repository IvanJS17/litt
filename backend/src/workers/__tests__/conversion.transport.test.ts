import { expect, it, vi } from "vitest";
import { DelayedError, type Job } from "bullmq";
import { DbJobDeferredError } from "../../lib/dbq/types";
import type { ConversionJobData } from "../../lib/queue/conversionQueue";

const mocks = vi.hoisted(() => ({ run: vi.fn(), worker: vi.fn() }));
vi.mock("bullmq", async (importOriginal) => ({
    ...(await importOriginal<typeof import("bullmq")>()),
    Worker: class {
        constructor(...args: unknown[]) { mocks.worker(...args); }
        on = vi.fn();
        close = vi.fn();
    },
}));
vi.mock("../../lib/queue/connection", () => ({ getRedisConnection: () => ({}), watchQueueErrors: vi.fn() }));
vi.mock("../../modules/documents/documents.service", async () => ({
    isJobSetAside: (await vi.importActual<typeof import("../../modules/documents/documents.jobStanding")>("../../modules/documents/documents.jobStanding")).isJobSetAside,
    runConversionJob: mocks.run,
    setDocumentTerminalStatus: vi.fn(),
}));
import { createConversionWorker } from "../conversion.transport";

it("delays the Redis job of a document in the Papelera instead of counting a failed attempt", async () => {
    const runAt = "2026-12-23T12:00:00.000Z";
    mocks.run.mockRejectedValue(new DbJobDeferredError(runAt, "document_in_papelera"));
    createConversionWorker();
    const processJob = mocks.worker.mock.calls[0][1] as (job: Job<ConversionJobData>, token: string) => Promise<void>;
    const job = { data: {}, moveToDelayed: vi.fn() } as unknown as Job<ConversionJobData>;

    await expect(processJob(job, "lock")).rejects.toBeInstanceOf(DelayedError);

    expect(job.moveToDelayed).toHaveBeenCalledWith(Date.parse(runAt), "lock");
});
