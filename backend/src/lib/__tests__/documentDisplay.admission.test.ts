import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LARGE_FILE_BYTES } from "../extraction/largeFile";
import { RTF } from "./officeFixtures";

// Ten displays at once with a converter that never finishes: the display reads
// nothing and starts nothing for a source over the bound; and a source is read
// only once the large-file claim is its own (a large one is refused at once
// while it is taken, a smaller one waits for it holding nothing).
const converter = vi.hoisted(() => ({ started: 0, finishes: false }));
// The converter is a LibreOffice process: this one starts and, unless `finishes`, never ends.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const { EventEmitter } = await import("node:events");
  const { writeFileSync } = await import("node:fs");
  const nodePath = await import("node:path");
  return {
    ...actual,
    spawn: (_binary: string, args: string[]) => {
      const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), pid: undefined, kill: () => true });
      converter.started += 1;
      if (converter.finishes) {
        setImmediate(() => {
          const outdir = args[args.indexOf("--outdir") + 1];
          writeFileSync(nodePath.join(outdir, `${nodePath.parse(args[args.length - 1]).name}.pdf`), "%PDF-converted");
          child.emit("close", 0);
        });
      }
      return child;
    },
  };
});

const storage = vi.hoisted(() => ({ size: 0, downloads: 0, onDownload: null as (() => void) | null }));
vi.mock("../storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../storage")>()),
  headFile: async () => ({ size: storage.size, etag: null, contentType: null }),
  downloadFile: async () => {
    storage.downloads += 1;
    storage.onDownload?.();
    return Uint8Array.from(Buffer.from(RTF)).buffer;
  },
  downloadFileIfAvailable: async () => null,
}));

let loadDocumentDisplay: typeof import("../documentDisplay").loadDocumentDisplay;
let CONVERSION_MAX_SOURCE_BYTES: number;

beforeEach(async () => {
  converter.started = 0;
  converter.finishes = false;
  storage.downloads = 0;
  storage.onDownload = null;
  process.env.SOFFICE_BINARY_PATH = process.execPath;
  vi.resetModules();
  ({ loadDocumentDisplay } = await import("../documentDisplay.js"));
  ({ CONVERSION_MAX_SOURCE_BYTES } = await import("../conversionLimits.js"));
});

afterEach(() => {
  delete process.env.SOFFICE_BINARY_PATH;
});

const word = { filename: "Big.docx", fileType: "docx", storagePath: "big.docx" };
// Each conversion first writes its input to disk, so give real I/O time to reach the process.
const tick = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("concurrent displays of a Word file with no stored rendition", () => {
  it("reads nothing and starts no conversion when the source is over the bound", async () => {
    storage.size = CONVERSION_MAX_SOURCE_BYTES + 1;
    const calls = Array.from({ length: 10 }, () => loadDocumentDisplay(word).then(() => "done", (e: unknown) => e));
    const outcomes = await Promise.all(calls);
    expect(outcomes.every((o) => o instanceof Error)).toBe(true);
    expect(storage.downloads).toBe(0);
    expect(converter.started).toBe(0);
  });

  it("reads a large source only one at a time: the rest are told to retry and read nothing", async () => {
    storage.size = CONVERSION_MAX_SOURCE_BYTES;
    const controller = new AbortController();
    const calls = Array.from({ length: 10 }, () =>
      loadDocumentDisplay({ ...word, signal: controller.signal }).then(() => "done", (e: unknown) => (e as Error).name),
    );
    await tick();
    expect([storage.downloads, converter.started]).toEqual([1, 1]);
    controller.abort();
    expect((await Promise.all(calls.slice(1))).every((name) => name === "ExtractionBusyError")).toBe(true);
  });

  it("downloads nothing while another holds the large-file claim: the display waits for its turn first", async () => {
    storage.size = LARGE_FILE_BYTES;
    converter.finishes = true;
    const { tryClaimLargeFile } = await import("../extraction/largeFile.js");
    const release = tryClaimLargeFile()!;
    const display = loadDocumentDisplay(word);
    await tick();
    expect(storage.downloads).toBe(0);
    release();
    expect((await display)?.contentType).toBe("application/pdf");
    expect(storage.downloads).toBe(1);
  });

  it("reads and converts only one source at a time, whatever their size: the others hold nothing", async () => {
    storage.size = LARGE_FILE_BYTES;
    const controller = new AbortController();
    const calls = Array.from({ length: 10 }, () =>
      loadDocumentDisplay({ ...word, signal: controller.signal }).then(() => "done", () => "stopped"),
    );
    await tick();
    expect(storage.downloads).toBe(1);
    expect(converter.started).toBe(1);
    controller.abort();
    await Promise.all(calls.slice(1));
  });

  it("takes at most as many displays as the converter has places: the rest are told to retry and read nothing", async () => {
    storage.size = LARGE_FILE_BYTES;
    const controller = new AbortController();
    const calls = Array.from({ length: 30 }, () =>
      loadDocumentDisplay({ ...word, signal: controller.signal }).then(() => "done", (e: unknown) => (e as Error).name),
    );
    await tick();
    expect(storage.downloads).toBe(1);
    expect(converter.started).toBe(1);
    const refused = await Promise.all(calls.slice(10));
    expect(refused).toEqual(Array.from({ length: 20 }, () => "ExtractionBusyError"));

    // The places come back when the displays end.
    controller.abort();
    await Promise.all(calls.slice(1, 10));
    // The first conversion never ends here and keeps the claim: the new display takes a place and waits.
    const next = new AbortController();
    const waiting = loadDocumentDisplay({ ...word, signal: next.signal }).then(() => "done", (e: unknown) => (e as Error).name);
    expect(await Promise.race([waiting, tick().then(() => "waiting")])).toBe("waiting");
    next.abort();
    await waiting;
  });

  it("keeps the place of a converted display until its response ends", async () => {
    storage.size = LARGE_FILE_BYTES;
    converter.finishes = true;
    // Ten displays are converted and wait for clients that have not read them yet.
    const responses = Array.from({ length: 10 }, () => new AbortController());
    const converted = await Promise.all(
      responses.map((response) => loadDocumentDisplay({ ...word, signal: response.signal })),
    );
    expect(converted.every((payload) => payload?.contentType === "application/pdf")).toBe(true);
    expect(storage.downloads).toBe(10);

    await expect(loadDocumentDisplay({ ...word, signal: new AbortController().signal })).rejects.toMatchObject({
      name: "ExtractionBusyError",
    });
    expect(storage.downloads).toBe(10);

    // One response ends: one place comes back.
    responses[0].abort();
    const next = new AbortController();
    expect((await loadDocumentDisplay({ ...word, signal: next.signal }))?.contentType).toBe("application/pdf");
    expect(storage.downloads).toBe(11);
    await expect(loadDocumentDisplay({ ...word, signal: new AbortController().signal })).rejects.toMatchObject({
      name: "ExtractionBusyError",
    });
  });

  it("gives the place back at once when there is no response to wait for, or it has already ended", async () => {
    storage.size = LARGE_FILE_BYTES;
    converter.finishes = true;
    const gone = new AbortController();
    gone.abort();
    for (let display = 0; display < 12; display++) {
      await loadDocumentDisplay(word).catch(() => undefined);
      await loadDocumentDisplay({ ...word, signal: gone.signal }).catch(() => undefined);
    }
    expect((await loadDocumentDisplay(word))?.contentType).toBe("application/pdf");
  });

  it("reads nothing and converts nothing for a response that has already ended", async () => {
    storage.size = LARGE_FILE_BYTES;
    converter.finishes = true;
    const gone = new AbortController();
    gone.abort();
    expect(await loadDocumentDisplay({ ...word, signal: gone.signal })).toBeNull();
    expect(storage.downloads).toBe(0);
    expect(converter.started).toBe(0);
  });

  it("gives the place back when the response ends while its source is being read", async () => {
    storage.size = LARGE_FILE_BYTES;
    converter.finishes = true;
    for (let display = 0; display < 12; display++) {
      const response = new AbortController();
      storage.onDownload = () => response.abort();
      await loadDocumentDisplay({ ...word, signal: response.signal }).catch(() => undefined);
    }
    storage.onDownload = null;
    expect((await loadDocumentDisplay(word))?.contentType).toBe("application/pdf");
  });
});
