// One large file at a time in the whole API process: its bytes sit in this process and again in a parser process, and
// two of them would overrun the container's memory (deploy/prod/compose.yaml). The claim is shared by the API's thread
// and its worker threads (index.ts hands each thread the same memory), so it has no database and no queue.
import { threadId, workerData } from "node:worker_threads";
import { ExtractionBusyError } from "./limits";

/** A file over this is large: at this size and under it, the peak stays near the baseline. */
export const LARGE_FILE_BYTES = 25 * 1024 * 1024;

const handed = (workerData as { largeFileClaim?: unknown } | null)?.largeFileClaim;
export const largeFileClaimBuffer = handed instanceof SharedArrayBuffer ? handed : new SharedArrayBuffer(4);
/** 0 = free, else the holder's thread id + 1. */
const holder = new Int32Array(largeFileClaimBuffer);
const WAIT_STEP_MS = 250;

/** A size that is not known counts as large. */
export function isLargeFile(bytes: number | string | null | undefined): boolean {
  return bytes == null || !(Number(bytes) <= LARGE_FILE_BYTES);
}

/** Takes the claim and returns its release, or null when a large file is already being read. No await between check and take. */
export function tryClaimLargeFile(): (() => void) | null {
  if (Atomics.compareExchange(holder, 0, 0, threadId + 1) !== 0) return null;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    Atomics.compareExchange(holder, 0, threadId + 1, 0);
  };
}

/** Waits for the claim; still busy after `waitMs` is a retry-later (ExtractionBusyError), never a verdict on the file. */
export async function claimLargeFile(waitMs: number): Promise<() => void> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const release = tryClaimLargeFile();
    if (release) return release;
    if (Date.now() >= deadline) throw new ExtractionBusyError();
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
}

export function thisThreadHoldsLargeClaim(): boolean {
  return Atomics.load(holder, 0) === threadId + 1;
}

/** A thread that died holding the claim gives it back (index.ts). */
export function releaseLargeClaimOfThread(id: number): void {
  Atomics.compareExchange(holder, 0, id + 1, 0);
}

/** The bytes of a Buffer as an ArrayBuffer, copied only when the Buffer is a window into a bigger one. */
export function wholeArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}
