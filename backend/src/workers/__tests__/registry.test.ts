import { afterEach, expect, it, vi } from "vitest";
import { WORKER_REGISTRY } from "../registry";

afterEach(() => vi.unstubAllEnvs());

// enqueueConversion delivers through BullMQ whenever Redis is the driver, so a
// worker must be there for it whatever the upload flag says.
it.each([
  ["redis", true],
  ["postgres", false],
])("with the %s driver and the upload flag off, the conversion worker runs: %s", (driver, runs) => {
  vi.stubEnv("QUEUE_DRIVER", driver);
  vi.stubEnv("ASYNC_DOCUMENT_CONVERSION", "false");
  expect(WORKER_REGISTRY.find((worker) => worker.name === "document-conversion")!.enabled()).toBe(runs);
});
