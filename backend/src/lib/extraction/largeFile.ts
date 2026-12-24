// One large file, or one LibreOffice conversion, at a time in the whole API process: a large file's bytes sit in this
// process and again in a parser process, LibreOffice takes hundreds of MiB whatever the file's size, and two of either
// would overrun the container's memory (deploy/prod/compose.yaml). The claim is shared by the API's thread and its
// worker threads (index.ts hands each thread the same memory), so it has no database and no queue.
import { AsyncLocalStorage } from "node:async_hooks";
import { threadId, workerData } from "node:worker_threads";
import { ExtractionBusyError, extractionTimeoutMs } from "./limits";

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
export async function claimLargeFile(waitMs: number, signal?: AbortSignal): Promise<() => void> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    signal?.throwIfAborted();
    const release = tryClaimLargeFile();
    if (release) return release;
    if (Date.now() >= deadline) throw new ExtractionBusyError();
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
}

const held = new AsyncLocalStorage<{ live: boolean }>();

/**
 * Runs `work` as the holder of the claim that `release` gives back: the parses `work` makes do not ask for it again.
 * It is given back when `work` ends, or earlier if `work` calls `letGo`. Without a release (a small file) `work` just
 * runs. Per call, not per thread: another request on the same thread is not the holder.
 */
export async function withLargeClaim<T>(release: (() => void) | null | undefined, work: (letGo: () => void) => Promise<T>): Promise<T> {
  if (!release) return work(() => {});
  const claim = { live: true };
  const letGo = () => {
    claim.live = false;
    release();
  };
  try {
    return await held.run(claim, () => work(letGo));
  } finally {
    letGo();
  }
}

export function holdsLargeClaim(): boolean {
  return held.getStore()?.live === true;
}

/**
 * For a source still to be read whose caller can wait: `work` (download it, then parse it) runs once a large file's
 * turn comes, so its bytes are not in memory while it waits. A smaller file does not wait. The turn is taken here,
 * before the parser's request slot (withExtractionRequest), as every claim is.
 */
export async function withLargeFileTurn<T>(
  size: number | string | null | undefined,
  work: () => Promise<T>,
  waitMs = extractionTimeoutMs(),
): Promise<T> {
  if (!isLargeFile(size) || holdsLargeClaim()) return work();
  return withLargeClaim(await claimLargeFile(waitMs), work);
}

/**
 * For a caller that must not wait (a person is waiting, or the bytes are already in memory): runs `work` as the claim's
 * holder when `size` is large, or throws ExtractionBusyError at once. Call it before downloading where the size is known.
 */
export async function withLargeFileOrBusy<T>(size: number | string | null | undefined, work: () => Promise<T>): Promise<T> {
  if (!isLargeFile(size) || holdsLargeClaim()) return work();
  const release = tryClaimLargeFile();
  if (!release) throw new ExtractionBusyError();
  return withLargeClaim(release, work);
}

/**
 * For a source still to be read: runs `work` (download it, then use it) as the claim's holder, so nothing is held in
 * memory while waiting. A large source is refused at once while the claim is taken; a smaller one waits `waitMs`.
 */
export async function withClaimBeforeRead<T>(
  size: number | string | null | undefined,
  waitMs: number,
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (holdsLargeClaim()) return work();
  if (isLargeFile(size)) return withLargeFileOrBusy(size, work);
  return withLargeClaim(await claimLargeFile(waitMs, signal), work);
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
