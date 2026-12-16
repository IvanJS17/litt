import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { crc32, deflateRawSync } from "node:zlib";
import { Document, Packer, Paragraph } from "docx";
import * as XLSX from "xlsx";
import {
  EXTRACTION_MAX_BYTES,
  ExtractionLimitError,
  runIsolatedExtraction,
  stopExtractionProcess,
} from "../isolated";
import { ExtractionParseError } from "../failure";
import { ANSWER_IDENTITY_COMMAND, beAnotherUserThanTheReaders } from "./readerStandIn";
import { diagnosticErrorTags } from "../../observability/diagnostics";
import { RTF } from "../../__tests__/officeFixtures";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

beforeEach(() => {
  vi.mocked(spawn).mockClear();
  vi.stubEnv("EXTRACTION_ISOLATION", "on");
});
afterEach(async () => { await stopExtractionProcess(); vi.unstubAllEnvs(); });

function workbook(): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([["Item", "Amount"], ["Rent", 1200]]),
    "Budget",
  );
  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return Uint8Array.from(buffer).buffer;
}

/** A zip archive holding one deflated file. */
function deflatedZip(name: string, content: Buffer): Buffer {
  const fileName = Buffer.from(name);
  const data = deflateRawSync(content, { level: 9 });
  const crc = crc32(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(local.length + fileName.length + data.length, 16);
  return Buffer.concat([local, fileName, data, central, fileName, end]);
}

function onePagePdf(): ArrayBuffer {
  const content = "BT /F1 12 Tf 72 720 Td (Case No. 24CV-1234) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.7\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(pdf, "binary")).buffer;
}

describe("runIsolatedExtraction", () => {
  it("parses on the parser process and returns the parser's result", async () => {
    const text = await runIsolatedExtraction("spreadsheet", async () => workbook());
    expect(text).toContain("## Sheet: Budget");
    expect(text).toContain("| 2 | Rent | 1200 |");
  });

  it("reuses a warm process and recycles it after 200 files", async () => {
    const source = workbook();
    for (let index = 0; index < 200; index++) {
      await expect(runIsolatedExtraction("spreadsheet", async () => source)).resolves.toContain("Rent");
    }
    expect(spawn).toHaveBeenCalledTimes(1);
    await expect(runIsolatedExtraction("spreadsheet", async () => source)).resolves.toContain("Rent");
    expect(spawn).toHaveBeenCalledTimes(2);
    // 201 real round trips to a parser child process, plus starting two children (a cold
    // start loads the parser libraries): longer than the global 20 s on a busy machine.
  }, 60_000);

  // pdfjs must load successfully inside the parser subprocess.
  it("reads a PDF on the parser process", async () => {
    await expect(runIsolatedExtraction("pdfForModel", async () => onePagePdf())).resolves.toContain("Case No. 24CV-1234");
    await expect(
      runIsolatedExtraction("documentText", async () => onePagePdf(), { fileType: "pdf" }),
    ).resolves.toMatchObject({ text: expect.stringContaining("24CV-1234"), textlessPageCount: 0 });
    // Two PDF parses in a child process that must first start and load pdfjs.
  }, 60_000);

  // A thrown Error crosses IPC as data. The parent used to rebuild it as a
  // bare Error(message), so every unreadable PDF was reported kindless
  // and its job could not tell a corrupt file from a transient fault.
  it("rebuilds a parser's typed failure, with its kind, on the parent side", async () => {
    const corrupt = Uint8Array.from(Buffer.from("%PDF-1.7\nnot really a pdf")).buffer;
    const error = await runIsolatedExtraction("documentText", async () => corrupt, { fileType: "pdf" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ExtractionParseError);
    expect(diagnosticErrorTags(error)).toMatchObject({ error_kind: "extraction.pdf_parse_failed" });
    // Starts a child process and loads pdfjs inside it before the parse can fail.
  }, 60_000);

  // A converter that cannot be started says nothing about the bytes: the
  // child sees spawn's ENOENT, and the parent must not call it a parse
  // failure, or the job fails a valid .doc on its first attempt.
  it.skipIf(process.platform === "win32")("keeps a converter that could not start retryable, with its errno", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mike-soffice-"));
    try {
      // Executable, so the access check passes; its interpreter is missing,
      // so the exec itself fails with ENOENT, as a deleted binary would.
      const soffice = path.join(dir, "soffice");
      writeFileSync(soffice, "#!/nonexistent/interpreter\n");
      chmodSync(soffice, 0o755);
      vi.stubEnv("SOFFICE_BINARY_PATH", soffice);
      const error = await runIsolatedExtraction("documentText", async () => Uint8Array.from(Buffer.from(RTF)).buffer, { fileType: "doc" })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(ExtractionParseError);
      expect(diagnosticErrorTags(error)).toMatchObject({ error_kind: "conversion.unavailable", failure_code: "ENOENT" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // On Linux the parser is launched through prlimit; a host without it got a
  // bare spawn ENOENT that named neither the parser nor the missing launcher.
  it("names a parser that could not be started, keeping it retryable with its errno", async () => {
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    vi.mocked(spawn).mockImplementationOnce(((_command: string, args: string[], options: object) =>
      actual.spawn(path.join(tmpdir(), "mike-missing-launcher", "prlimit"), args, options)) as unknown as typeof spawn);
    const error = await runIsolatedExtraction("spreadsheet", async () => workbook()).catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(ExtractionParseError);
    expect(diagnosticErrorTags(error)).toMatchObject({ error_kind: "extraction.parser_unavailable", failure_code: "ENOENT" });
    await expect(runIsolatedExtraction("spreadsheet", async () => workbook())).resolves.toContain("Rent");
  });

  // An OOM-killer SIGKILL and a native crash looked identical without the signal.
  it.skipIf(process.platform === "win32")("records the signal that killed the parser mid-parse", async () => {
    const pending = runIsolatedExtraction("spreadsheet", async () => workbook()).catch((caught: unknown) => caught);
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    (vi.mocked(spawn).mock.results.at(-1)!.value as ChildProcess).kill("SIGKILL");
    const error = await pending;
    expect(error).not.toBeInstanceOf(ExtractionLimitError);
    expect(diagnosticErrorTags(error)).toMatchObject({ error_kind: "extraction.process_exited", failure_code: "SIGKILL" });
  });

  // At its memory cap the parser can die of a SIGSEGV (the stack cannot grow)
  // rather than an abort; that is the budget being exceeded, not a crash to retry.
  it.skipIf(process.platform === "win32").each(["SIGSEGV", "SIGBUS", "SIGABRT", "SIGTRAP"] as const)("reports a parser that %s mid-parse as over its memory budget", async (signal) => {
    const pending = runIsolatedExtraction("spreadsheet", async () => workbook()).catch((caught: unknown) => caught);
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    (vi.mocked(spawn).mock.results.at(-1)!.value as ChildProcess).kill(signal);
    expect(await pending).toBeInstanceOf(ExtractionLimitError);
  });

  // Upstream #799 also forced Node mode for a packaged Electron backend; LiTT
  // has no desktop app, so only this half applies: the parser's environment
  // is an allowlist, and an ambient Electron flag is not on it.
  it("does not forward an ambient Electron flag from ordinary Node", async () => {
    vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
    await expect(runIsolatedExtraction("pdfForModel", async () => onePagePdf())).resolves.toContain("24CV-1234");
    expect(vi.mocked(spawn).mock.calls.at(-1)?.[2]?.env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
  });

  it("starts the parser with exactly the allowlisted variables, a scratch temp directory and the arena cap", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "fake-supabase-secret-not-real");
    vi.stubEnv("ANTHROPIC_API_KEY", "fake-anthropic-key-not-real");
    vi.stubEnv("NODE_OPTIONS", "--max-old-space-size=1");
    await expect(runIsolatedExtraction("pdfForModel", async () => onePagePdf())).resolves.toContain("24CV-1234");
    const env = vi.mocked(spawn).mock.calls.at(-1)?.[2]?.env ?? {};
    const allowed = new Set(["PATH", "SystemRoot", "HOME", "LANG", "SOFFICE_BINARY_PATH", "LIBREOFFICE_BINARY_PATH", "LIBRE_OFFICE_EXE", "TMPDIR", "TMP", "TEMP", "MALLOC_ARENA_MAX"]);
    expect(Object.keys(env).filter((name) => !allowed.has(name))).toEqual([]);
    expect(env.PATH).toBe(process.env.PATH);
    expect(env.MALLOC_ARENA_MAX).toBe("2");
    expect(env.TMPDIR).toMatch(/mike-extraction-/);
    expect(env.TMP).toBe(env.TMPDIR);
    expect(env.TEMP).toBe(env.TMPDIR);
  });

  // Each conversion starts LibreOffice on a fresh profile; three cold starts on a
  // busy machine take longer than the default test timeout.
  it.skipIf(!existsSync("/usr/bin/soffice"))("converts Office content using real LibreOffice inside the bounded process", async () => {
    const doc = new Document({ sections: [{ children: [new Paragraph("Synthetic lease clause 721")] }] });
    const buffer = await Packer.toBuffer(doc);
    // Repeated conversions must work inside the same bounded parser.
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(runIsolatedExtraction("legacyOfficeText", async () => Uint8Array.from(buffer).buffer)).resolves.toContain("Synthetic lease clause 721");
    }
  }, 180_000);

  it("passes a parser's own failure through as an ordinary error", async () => {
    const failure = runIsolatedExtraction("documentText", async () => workbook(), {
      fileType: "exe",
    });
    await expect(failure).rejects.toThrow("document_text_unsupported_format");
    await expect(failure).rejects.not.toBeInstanceOf(ExtractionLimitError);
  });

  // A cold process takes far longer than 1 ms just to load the parsers.
  it("stops a parse that runs past the timeout, then recovers on a fresh process", async () => {
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "1");
    await expect(
      runIsolatedExtraction("spreadsheet", async () => workbook()),
    ).rejects.toBeInstanceOf(ExtractionLimitError);
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "60000");
    await expect(
      runIsolatedExtraction("spreadsheet", async () => workbook()),
    ).resolves.toContain("Rent");
  });

  it("stops a parse that runs out of memory, then recovers on a fresh process", async () => {
    // Linux refuses startup via its OS limit. Heap-only platforms need enough
    // memory to start V8 and reach its OOM handler instead of crashing Node.
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", process.platform === "linux" ? "4" : "16");
    await expect(
      runIsolatedExtraction("spreadsheet", async () => workbook()),
    ).rejects.toBeInstanceOf(ExtractionLimitError);
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", "1024");
    await expect(
      runIsolatedExtraction("spreadsheet", async () => workbook()),
    ).resolves.toContain("Rent");
  });

  // The parser inflates and reads all 18 MiB, then a fresh one starts: on a busy
  // machine that outlasts the default test timeout.
  it("rejects excessive UTF-8 output from a small compressed file and recovers", async () => {
    // Six million characters, but eighteen MiB of UTF-8 output. Compressed with
    // native zlib: JSZip's JavaScript deflate of 18 MiB alone took seconds.
    const compressed = deflatedZip("ppt/slides/slide1.xml", Buffer.from(`<a:t>${"€".repeat(6 * 1024 * 1024)}</a:t>`));
    expect(compressed.byteLength).toBeLessThan(100_000);
    await expect(runIsolatedExtraction("presentation", async () => Uint8Array.from(compressed).buffer)).rejects.toBeInstanceOf(ExtractionLimitError);
    await expect(runIsolatedExtraction("spreadsheet", async () => workbook())).resolves.toContain("Rent");
  }, 120_000);

  it("refuses a file over the size backstop without starting a parse", async () => {
    await expect(
      runIsolatedExtraction(
        "spreadsheet",
        async () => new ArrayBuffer(EXTRACTION_MAX_BYTES + 1),
      ),
    ).rejects.toBeInstanceOf(ExtractionLimitError);
  });
});

// The reader runs as its own user in production. Here a stand-in setpriv keeps
// the same user and runs what follows "--", so the launcher's path (the
// reader's own scratch directory, closing stdin to end it) runs end to end.
describe.skipIf(process.platform !== "linux")("runIsolatedExtraction with a reader user", () => {
  const bin = mkdtempSync(path.join(tmpdir(), "mike-setpriv-bin-"));
  writeFileSync(path.join(bin, "setpriv"), `#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\n${ANSWER_IDENTITY_COMMAND}\nexec "$@"\n`);
  chmodSync(path.join(bin, "setpriv"), 0o755);
  let pretend: { restore: () => void };
  afterEach(() => pretend.restore());
  beforeEach(() => {
    pretend = beAnotherUserThanTheReaders();
    vi.stubEnv("EXTRACTION_READER_USER", "litt-reader");
    // The host's own user already holds more processes than the production limit.
    vi.stubEnv("EXTRACTION_READER_PROCESS_LIMIT", "0");
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  });
  afterAll(() => rmSync(bin, { recursive: true, force: true }));

  it("starts the parser through setpriv, with the reader's own scratch directory as its home and temp directory", async () => {
    await expect(runIsolatedExtraction("spreadsheet", async () => workbook())).resolves.toContain("Rent");
    const [command, args, options] = vi.mocked(spawn).mock.calls.at(-1)!;
    expect(command).toBe("prlimit");
    expect(args).toContain("setpriv");
    const env = options?.env ?? {};
    expect(env.TMPDIR).toMatch(/mike-extraction-/);
    expect(env.HOME).toBe(env.TMPDIR);
  });

  it("removes the scratch directory when the parser ends", async () => {
    await runIsolatedExtraction("spreadsheet", async () => workbook());
    const scratch = vi.mocked(spawn).mock.calls.at(-1)![2]!.env!.TMPDIR!;
    expect(existsSync(scratch)).toBe(true);
    await stopExtractionProcess();
    expect(existsSync(scratch)).toBe(false);
  });

  it("ends a parse that runs past the timeout without signalling it, then recovers", async () => {
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "1");
    await expect(runIsolatedExtraction("spreadsheet", async () => workbook())).rejects.toBeInstanceOf(ExtractionLimitError);
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "60000");
    await expect(runIsolatedExtraction("spreadsheet", async () => workbook())).resolves.toContain("Rent");
    await stopExtractionProcess();
    // The parsers (the short helpers that make and remove directories start through spawn too).
    const scratch = vi.mocked(spawn).mock.calls.map((call) => call[2]?.env?.TMPDIR).filter((dir) => /mike-extraction-/.test(dir ?? ""));
    expect(scratch).toHaveLength(2);
    expect(scratch.filter((dir) => dir && existsSync(dir))).toEqual([]);
  });
});

// A reader that does not cooperate (here: a process that stops itself and
// ignores the closed pipe) must not hold the extraction slot past the deadline.
describe.skipIf(process.platform !== "linux")("runIsolatedExtraction with a reader that does not cooperate", () => {
  const work = mkdtempSync(path.join(tmpdir(), "mike-frozen-reader-"));
  const bin = path.join(work, "bin");
  const freeze = path.join(work, "freeze");
  const pidFile = path.join(work, "reader.pid");
  mkdirSync(bin);
  // Stand-in setpriv: the short helpers (mktemp, rm, find) run; the parser is replaced by a process that stops itself.
  writeFileSync(path.join(bin, "setpriv"), [
    "#!/bin/sh",
    'while [ "$1" != "--" ]; do shift; done; shift',
    ANSWER_IDENTITY_COMMAND,
    'case "$1" in true|mktemp|rm|find) exec "$@";; esac',
    `if [ -e "${freeze}" ]; then trap '' TERM HUP INT; echo $$ > "${pidFile}"; kill -STOP $$; sleep 3600; fi`,
    'exec "$@"',
  ].join("\n") + "\n");
  chmodSync(path.join(bin, "setpriv"), 0o755);
  const alive = (pid: string) => spawnSync("kill", ["-0", pid]).status === 0;
  const pending = Symbol("pending");
  const settled = (promise: Promise<unknown>, ms: number) =>
    Promise.race([promise.then((value) => value, (error) => error), new Promise((resolve) => setTimeout(() => resolve(pending), ms))]);
  let pretend: { restore: () => void };
  afterEach(() => pretend.restore());
  beforeEach(() => {
    pretend = beAnotherUserThanTheReaders();
    vi.stubEnv("EXTRACTION_READER_USER", os.userInfo().username);
    vi.stubEnv("EXTRACTION_READER_PROCESS_LIMIT", "0");
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
    writeFileSync(freeze, "");
    rmSync(pidFile, { force: true });
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it("ends the job at its deadline, kills the reader's group and runs the next job", async () => {
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "500");
    const outcome = await settled(runIsolatedExtraction("spreadsheet", async () => workbook()), 15_000);
    expect(outcome).toBeInstanceOf(ExtractionLimitError);
    expect((outcome as Error).message).toContain("parser deadline exceeded");
    const pid = readFileSync(pidFile, "utf8").trim();
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5_000 });
    rmSync(freeze);
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "60000");
    await expect(settled(runIsolatedExtraction("spreadsheet", async () => workbook()), 30_000)).resolves.toEqual(expect.stringContaining("Rent"));
  }, 60_000);

  it("settles a job and stops the process when the API stops the reader", async () => {
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "60000");
    const job = runIsolatedExtraction("spreadsheet", async () => workbook());
    job.catch(() => {}); // the job may settle while the stop is awaited; its outcome is read below
    await vi.waitFor(() => expect(existsSync(pidFile)).toBe(true), { timeout: 10_000 });
    const pid = readFileSync(pidFile, "utf8").trim();
    await stopExtractionProcess();
    expect(await settled(job, 10_000)).not.toBe(pending);
    expect(alive(pid)).toBe(false);
  }, 60_000);
});
