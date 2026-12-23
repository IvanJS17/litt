import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { RTF } from "./officeFixtures";

// A fake LibreOffice process for the file-based conversion: it stays open
// until the test closes it, so the test can count how many are alive at once.
const processes = vi.hoisted(() => ({ alive: 0, peak: 0, close: [] as Array<() => void> }));
// docxToPdf runs LibreOffice as a process too: `finish` ends one successfully, leaving its PDF behind.
const converter = vi.hoisted(() => ({ started: 0, finish: [] as Array<() => void> }));
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const { EventEmitter } = await import("node:events");
  return {
    ...actual,
    spawn: (_binary: string, args: string[]) => {
      const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), pid: undefined, kill: () => true });
      converter.started += 1;
      let finished = false;
      converter.finish.push(() => {
        if (finished) return;
        finished = true;
        const outdir = args[args.indexOf("--outdir") + 1];
        const input = args[args.length - 1];
        writeFileSync(path.join(outdir, `${path.parse(input).name}.pdf`), "%PDF-");
        processes.alive -= 1;
        child.emit("close", 0);
      });
      processes.alive += 1;
      processes.peak = Math.max(processes.peak, processes.alive);
      processes.close.push(() => {
        processes.alive -= 1;
        child.emit("close", 1);
      });
      return child;
    },
  };
});

function sourceFile(directory: string, index: number): string {
  const file = path.join(directory, `in-${index}.docx`);
  writeFileSync(file, RTF);
  return file;
}

let docxToPdf: typeof import("../convert").docxToPdf;
let officeFileToPdf: typeof import("../convert").officeFileToPdf;
let ExtractionBusyError: typeof import("../extraction/limits").ExtractionBusyError;

beforeEach(async () => {
  converter.started = 0;
  converter.finish = [];
  // Any existing executable: the converter itself is the fake above.
  process.env.SOFFICE_BINARY_PATH = process.execPath;
  vi.resetModules();
  processes.alive = 0;
  processes.peak = 0;
  processes.close = [];
  ({ docxToPdf, officeFileToPdf } = await import("../convert.js"));
  ({ ExtractionBusyError } = await import("../extraction/limits.js"));
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.SOFFICE_BINARY_PATH;
});

// Each conversion first writes its input to disk, so give real I/O time to reach the process.
const tick = () => new Promise((resolve) => setTimeout(resolve, 80));

describe("conversion admission", () => {
  it("runs one conversion at a time, queues some, and refuses the rest instead of starting more", async () => {
    const calls = Array.from({ length: 40 }, () =>
      docxToPdf(Buffer.from(RTF)).then(
        () => "done",
        (error: Error) => error.message,
      ),
    );
    await tick();

    const running = converter.started;
    expect(running).toBeGreaterThan(0);
    expect(running).toBeLessThan(10);

    // Refused calls have already settled; the running and queued ones have not.
    const settled = await Promise.race([
      Promise.all(calls),
      tick().then(() => null),
    ]);
    expect(settled).toBeNull();
    const refused = (
      await Promise.all(calls.map((call) => Promise.race([call, Promise.resolve("pending")])))
    ).filter((outcome) => outcome !== "pending" && outcome !== "done");
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.length).toBeLessThan(40);
    expect(refused[0]).toMatch(/busy/i);

    // Finishing the running ones lets queued ones start; never more than the limit at once.
    let finished = 0;
    while (converter.finish.length > finished) {
      converter.finish[finished]!();
      finished += 1;
      await tick();
      expect(converter.started - finished).toBeLessThanOrEqual(running);
    }
    await Promise.all(calls);
    expect(converter.started).toBe(40 - refused.length);
  });

  it("starts no LibreOffice for a large source while another large file is being read", async () => {
    const { LARGE_FILE_BYTES, tryClaimLargeFile } = await import("../extraction/largeFile.js");
    const sources = mkdtempSync(path.join(tmpdir(), "litt-large-"));
    onTestFinished(() => rmSync(sources, { recursive: true, force: true }));
    const large = Buffer.alloc(LARGE_FILE_BYTES + 1);
    writeFileSync(path.join(sources, "large.pptx"), large);
    const release = tryClaimLargeFile()!;
    onTestFinished(release);
    const calls = [docxToPdf(large), officeFileToPdf(path.join(sources, "large.pptx"), path.join(sources, "out"))]
      .map((call) => call.then(() => "done", (error: unknown) => error));
    for (const outcome of await Promise.all(calls)) expect(outcome).toBeInstanceOf(ExtractionBusyError);
    expect(converter.started).toBe(0);
  }, 20_000);

  it("starts a small conversion only once the large file being read lets go of the claim", async () => {
    const { tryClaimLargeFile } = await import("../extraction/largeFile.js");
    const release = tryClaimLargeFile()!;
    onTestFinished(release);
    const call = docxToPdf(Buffer.from(RTF));
    await tick();
    expect(converter.started).toBe(0);
    release();
    await vi.waitFor(() => expect(converter.started).toBe(1), { timeout: 5_000 });
    converter.finish[0]!();
    await call;
  });

  it("refuses with its own busy error, not the generic conversion failure", async () => {
    const calls = Array.from({ length: 40 }, () => docxToPdf(Buffer.from(RTF)).catch((error: unknown) => error));
    await tick();
    const refusals = (await Promise.all(calls.map((call) => Promise.race([call, Promise.resolve("pending")])))).filter(
      (outcome) => outcome instanceof Error,
    );
    expect(refusals.length).toBeGreaterThan(0);
    for (const refusal of refusals) expect(refusal).toBeInstanceOf(ExtractionBusyError);
  });

  it("refuses a queued conversion that has waited its fixed time without a place", async () => {
    const running = [docxToPdf(Buffer.from(RTF))];
    await vi.waitFor(() => expect(converter.started).toBe(1));
    vi.useFakeTimers();
    const waiting = docxToPdf(Buffer.from(RTF)).then(
      () => "done",
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await waiting).toBeInstanceOf(ExtractionBusyError);
    for (const finish of converter.finish) finish();
    await Promise.all(running);
  });

  it("takes a queued conversion out of the queue when its request is aborted", async () => {
    const running = [docxToPdf(Buffer.from(RTF))];
    await tick();
    const request = new AbortController();
    const aborted = docxToPdf(Buffer.from(RTF), { signal: request.signal }).then(
      () => "done",
      (error: unknown) => error,
    );
    const next = docxToPdf(Buffer.from(RTF));
    await tick();
    request.abort();
    expect(await aborted).toBeInstanceOf(Error);

    converter.finish[0]!();
    await tick();
    // The place went to the next in line; the aborted one never started.
    expect(converter.started).toBe(2);
    for (const finish of converter.finish) finish();
    await Promise.all([...running, next]);
    expect(converter.started).toBe(2);
  });

  it("limits the file-based conversion the upload worker uses to the same few at once", async () => {
    const sources = mkdtempSync(path.join(tmpdir(), "litt-admission-"));
    onTestFinished(() => rmSync(sources, { recursive: true, force: true }));
    const calls = Array.from({ length: 12 }, (_, index) =>
      officeFileToPdf(sourceFile(sources, index), path.join(sources, `out-${index}`)).catch((error: unknown) => error),
    );
    // Wait for the first conversions to start, however busy the machine is.
    for (let waited = 0; waited < 200 && processes.peak === 0; waited++) await tick();
    await tick();
    expect(processes.peak).toBeLessThan(10);
    expect(processes.peak).toBeGreaterThan(0);
    let closed = 0;
    while (closed < processes.close.length || closed < 12) {
      if (processes.close[closed]) processes.close[closed++]!();
      else await tick();
      if (closed >= processes.close.length && (await Promise.race([Promise.all(calls), tick().then(() => null)]))) break;
    }
    await Promise.all(calls);
    expect(processes.peak).toBe(1);
  });
});
