import { spawn } from "node:child_process";
import type { Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { AppError } from "./appError";
import { childProcessEnv } from "./childEnv";
import { MAX_CONCURRENT_CONVERSIONS, MAX_QUEUED_CONVERSIONS } from "./conversionLimits";
import { admission } from "./extraction/admission";
import { claimLargeFile, holdsLargeClaim, isLargeFile, withLargeClaim, withLargeFileOrBusy } from "./extraction/largeFile";
import { LIFELINE_ENV } from "./extraction/lifeline";
import { activeReaderUser, createReaderScratch, launchChild, REAPER_WAIT_MS, reapGroup, removeReaderScratchLater, trackReaderGroup } from "./extraction/readerUser";
import { uploadConversionTimeoutMs } from "./runtimeConfig";

let _sofficeBinaryPaths: string[] | null = null;

// Server-log text for the operator (never sent to a client). The backend
// Docker image and backend/nixpacks.toml both install LibreOffice; any other
// host has to install it or point at its soffice binary.
const CONVERTER_UNAVAILABLE_MESSAGE =
  "LibreOffice (soffice) was not found, so Office documents cannot be " +
  "converted to PDF (uploads are kept without a PDF rendition; previews " +
  "and text extraction of legacy Office files fail). Install LibreOffice " +
  "(the backend Docker image and backend/nixpacks.toml include it) or set " +
  "SOFFICE_BINARY_PATH or LIBREOFFICE_BINARY_PATH to the soffice " +
  "executable, then restart the backend and worker.";

/** Keep legacy consumer codes derived from the more precise diagnostic kind. */
const CONVERSION_CODES = {
  "conversion.unavailable": "conversion_unavailable",
  "conversion.timeout": "conversion_timeout",
  "conversion.failed": "conversion_failed",
  "conversion.no_output": "conversion_failed",
} as const;
type ConversionKind = keyof typeof CONVERSION_CODES;

export class ConversionError extends AppError {
  readonly code: (typeof CONVERSION_CODES)[ConversionKind];

  constructor(kind: ConversionKind, message: string, options?: { cause?: unknown }) {
    super(kind, message, options);
    this.code = CONVERSION_CODES[kind];
  }
}

/**
 * No usable LibreOffice. Discovered up front (no binary passed the access
 * check) it carries the `conversion_unavailable` code; discovered by a spawn
 * that failed it carries no code of its own, so the attempt's errno (ENOENT,
 * EACCES) on the cause is what reaches `failure_code`, as it did when the
 * raw spawn error was thrown. Both name the kind.
 */
function converterUnavailable(cause?: unknown): AppError {
  if (cause !== undefined) {
    return new AppError(
      "conversion.unavailable",
      CONVERTER_UNAVAILABLE_MESSAGE,
      { cause },
    );
  }
  return new ConversionError(
    "conversion.unavailable",
    CONVERTER_UNAVAILABLE_MESSAGE,
  );
}

function executablePath(filePath: string) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveSofficeBinaryPaths(): string[] {
  if (_sofficeBinaryPaths) return _sofficeBinaryPaths;

  const candidates = new Set<string>();
  for (const envName of [
    "SOFFICE_BINARY_PATH",
    "LIBREOFFICE_BINARY_PATH",
    "LIBRE_OFFICE_EXE",
  ]) {
    const value = process.env[envName]?.trim();
    if (value) candidates.add(value);
  }

  const pathDirs = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean);
  for (const dir of pathDirs) {
    candidates.add(path.join(dir, "soffice"));
    candidates.add(path.join(dir, "libreoffice"));
  }

  for (const filePath of [
    "/usr/bin/libreoffice",
    "/usr/bin/soffice",
    "/snap/bin/libreoffice",
    "/opt/libreoffice/program/soffice",
    "/opt/libreoffice7.6/program/soffice",
    // The official macOS installer keeps soffice inside the app bundle and
    // puts nothing on PATH, so a backend run outside Docker on a Mac would
    // otherwise report LibreOffice as missing while it is installed.
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
  ]) {
    candidates.add(filePath);
  }

  _sofficeBinaryPaths = [...candidates].filter(executablePath);
  return _sofficeBinaryPaths;
}

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_ENTRY_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_HEADER_SIGNATURE = 0x04034b50;
const ZIP_EOCD_SIZE = 22;
const ZIP_MAX_COMMENT_SIZE = 0xffff;
const BACKSLASH = 0x5c;
const SLASH = 0x2f;

type ZipNameLocation = { central: number; local: number; length: number };

/**
 * Where each entry's name sits in the central directory and in its local
 * header, or null when the archive is not one this scan can read safely
 * (including ZIP64, which a DOCX within the upload limit has no need for).
 * Only headers are read; no entry's data is touched.
 */
function zipEntryNameLocations(buffer: Buffer): ZipNameLocation[] | null {
  let eocd = -1;
  const lowest = Math.max(0, buffer.length - ZIP_EOCD_SIZE - ZIP_MAX_COMMENT_SIZE);
  for (let at = buffer.length - ZIP_EOCD_SIZE; at >= lowest; at--) {
    if (buffer.readUInt32LE(at) === ZIP_EOCD_SIGNATURE) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) return null;

  const count = buffer.readUInt16LE(eocd + 10);
  const directoryStart = buffer.readUInt32LE(eocd + 16);
  if (count === 0xffff || directoryStart === 0xffffffff) return null;

  const locations: ZipNameLocation[] = [];
  let at = directoryStart;
  for (let index = 0; index < count; index++) {
    if (at + 46 > buffer.length) return null;
    if (buffer.readUInt32LE(at) !== ZIP_CENTRAL_ENTRY_SIGNATURE) return null;
    const nameLength = buffer.readUInt16LE(at + 28);
    const name = at + 46;
    const next =
      name + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    if (next > buffer.length) return null;

    const local = buffer.readUInt32LE(at + 42);
    if (local === 0xffffffff || local + 30 + nameLength > buffer.length) return null;
    if (buffer.readUInt32LE(local) !== ZIP_LOCAL_HEADER_SIGNATURE) return null;
    // A local header that names the entry differently from the directory is
    // not something to patch blindly; leave the whole archive alone.
    if (buffer.readUInt16LE(local + 26) !== nameLength) return null;
    const localName = buffer.subarray(local + 30, local + 30 + nameLength);
    if (!localName.equals(buffer.subarray(name, name + nameLength))) return null;

    locations.push({ central: name, local: local + 30, length: nameLength });
    at = next;
  }
  return locations;
}

/**
 * Some older Windows/Word archives store .docx entries with backslash
 * separators (e.g. `word\\document.xml`). Mammoth and LibreOffice both look
 * up entries by exact string and miss those files, producing empty output
 * or conversion failures. Rename any such entries to the canonical
 * forward-slash form before handing the buffer off.
 *
 * The rename edits the name bytes in the central directory and local
 * headers of a copy of the archive. `\` and `/` are one byte each, so no
 * offset moves, and no entry is decompressed or re-encoded: the work and the
 * memory are bounded by the upload's own size whatever the entries would
 * inflate to and whatever sizes their headers claim. (Inflating the entries
 * to rewrite them, as this used to, let a small upload expand to gigabytes
 * in the worker's heap.) An archive this scan cannot read, or whose
 * backslash name would collide with an existing entry, is left as it is,
 * exactly as an archive that needs no renaming.
 */
export async function normalizeDocxZipPaths(buffer: Buffer): Promise<Buffer> {
  if (buffer.length < ZIP_EOCD_SIZE) return buffer;
  const locations = zipEntryNameLocations(buffer);
  if (!locations) return buffer;

  const names = new Set(
    locations.map(({ central, length }) =>
      buffer.toString("latin1", central, central + length),
    ),
  );
  const renames = locations.filter(({ central, length }) => {
    const name = buffer.toString("latin1", central, central + length);
    if (!name.includes("\\")) return false;
    const renamed = name.replace(/\\/g, "/");
    if (names.has(renamed)) return false;
    names.add(renamed);
    return true;
  });
  if (renames.length === 0) return buffer;

  const patched = Buffer.from(buffer);
  for (const { central, local, length } of renames) {
    for (let offset = 0; offset < length; offset++) {
      if (patched[central + offset] === BACKSLASH) patched[central + offset] = SLASH;
      if (patched[local + offset] === BACKSLASH) patched[local + offset] = SLASH;
    }
  }
  return patched;
}

// Each conversion is a LibreOffice process inside the container every user
// shares. One runs at a time in the whole process, and not beside a large
// file (the claim of lib/extraction/largeFile.ts); a few more wait their turn
// for a fixed time, and the rest are refused with ExtractionBusyError (retry
// later, not a failed conversion). Like the extraction slots, the queue belongs
// to one thread: the API, the jobs and the conversion worker each hold their own.
const CONVERSION_WAIT_MS = 30_000;
const conversionAdmission = admission(MAX_CONCURRENT_CONVERSIONS, MAX_QUEUED_CONVERSIONS);

/**
 * Runs one conversion as the holder of the claim. A caller that already holds it
 * runs at once, outside the queue: the queued ones are waiting for its claim (so
 * one holder must not run two conversions in parallel; none does). A
 * large source is not kept while another holds the claim (busy at once); a
 * smaller one waits for it, for a fixed time.
 */
async function inConversionTurn<T>(
  signal: AbortSignal | undefined,
  size: () => number | Promise<number>,
  work: () => Promise<T>,
): Promise<T> {
  if (holdsLargeClaim()) return work();
  return conversionAdmission({ waitMs: CONVERSION_WAIT_MS, signal }, async () => {
    const bytes = await size();
    if (isLargeFile(bytes)) return withLargeFileOrBusy(bytes, work);
    return withLargeClaim(await claimLargeFile(CONVERSION_WAIT_MS, signal), work);
  });
}

/**
 * Convert a DOCX/DOC buffer to PDF using LibreOffice.
 * Throws if LibreOffice is not installed or conversion fails. Throws
 * ExtractionBusyError when no turn comes in time, and at once for a large source
 * while another large file is being read or converted (LibreOffice's memory:
 * docs/document-conversion.md); `signal` aborting ends the wait.
 * The conversion runs as officeFileToPdf's does, so at its deadline every
 * process of LibreOffice's tree is killed before this settles, and the
 * temporary files are removed after that.
 */
export async function docxToPdf(buffer: Buffer, options: { signal?: AbortSignal } = {}): Promise<Buffer> {
  if (resolveSofficeBinaryPaths().length === 0) {
    throw converterUnavailable();
  }
  const normalized = await normalizeDocxZipPaths(buffer);
  return inConversionTurn(options.signal, () => normalized.length, async () => {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "litt-docx-pdf-"));
    try {
      const inputPath = path.join(directory, "source.docx");
      await fs.promises.writeFile(inputPath, normalized);
      return await fs.promises.readFile(await convertOfficeFile(inputPath, path.join(directory, "out")));
    } finally {
      await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/**
 * Convert an Office document from disk and leave the generated PDF on disk.
 * This is the upload-worker path: it avoids loading either the source file or
 * converted PDF into the Node.js process.
 */
export function officeFileToPdf(
  inputPath: string,
  outputDirectory: string,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  return inConversionTurn(
    options.signal,
    // A file that cannot be measured is the converter's to refuse.
    () => fs.promises.stat(inputPath).then((info) => info.size, () => 0),
    () => convertOfficeFile(inputPath, outputDirectory),
  );
}

/**
 * One conversion, already admitted. LibreOffice opens the uploaded file, so it
 * runs as the reader user whenever there is one: the API streams the file to a
 * helper started as that user (convertChild.ts) and writes back the PDF it
 * returns; the helper owns the scratch directory and LibreOffice's process
 * group. Without a reader user (development, tests) it runs here, as before.
 */
async function convertOfficeFile(
  inputPath: string,
  outputDirectory: string,
): Promise<string> {
  const readerUser = process.env.LITT_PARSER_PROCESS === "1" ? null : activeReaderUser();
  if (readerUser) return convertAsReader(readerUser, inputPath, outputDirectory);
  return convertOfficeFileHere(inputPath, outputDirectory);
}

const CONVERT_CHILD_ERROR_KINDS = new Set<ConversionKind>(Object.keys(CONVERSION_CODES) as ConversionKind[]);

/** The extension of the source, as letters and digits only (empty when it has none): all the helper is told about the file's name. */
function safeExtension(inputPath: string): string {
  const extension = path.extname(inputPath).slice(1);
  return /^[A-Za-z0-9]{1,16}$/.test(extension) ? extension : "";
}

async function convertAsReader(readerUser: string, inputPath: string, outputDirectory: string): Promise<string> {
  if (resolveSofficeBinaryPaths().length === 0) throw converterUnavailable();
  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const timeoutMs = uploadConversionTimeoutMs();
  const outputPath = path.join(outputDirectory, `${path.parse(inputPath).name}.pdf`);
  const typescript = __filename.endsWith(".ts");
  const entry = path.join(__dirname, typescript ? "convertChild.ts" : "convertChild.js");
  // The helper's directory belongs to the reader (mode 0700): the API cannot
  // look into it, and removes it as the reader once the helper is gone.
  const scratch = await createReaderScratch(readerUser, "litt-convert-");
  const launch = launchChild(
    process.execPath,
    [...(typescript ? ["--require", require.resolve("tsx/cjs")] : []), entry, safeExtension(inputPath), scratch],
    { asReader: readerUser },
  );
  let stderr = "";
  let timedOut = false;
  try {
    await new Promise<void>((resolve, reject) => {
      // stdio 3 is the lifeline: the API cannot signal a process of another
      // user, so it closes this pipe and the helper ends its process group. That
      // depends on the helper, so the group is also ended through the reaper
      // (readerUser.ts), and the job does not wait for a helper that does not close.
      const child = spawn(launch.command, launch.args, {
        stdio: ["pipe", "pipe", "pipe", "pipe"],
        detached: true,
        env: childProcessEnv({
          [LIFELINE_ENV]: "3", HOME: scratch, TMPDIR: scratch, TMP: scratch, TEMP: scratch,
          UPLOAD_CONVERT_TIMEOUT_MS: String(timeoutMs), LITT_PARSER_PROCESS: "1",
        }),
      });
      const release = trackReaderGroup(child.pid, readerUser);
      const lifeline = child.stdio[3] as Duplex | null | undefined;
      lifeline?.on("error", () => {});
      lifeline?.resume();
      const endHelper = () => { lifeline?.destroy(); };
      let settled = false;
      const settle = (done: () => void) => { if (!settled) { settled = true; done(); } };
      const deadline = setTimeout(() => {
        timedOut = true;
        endHelper();
        void reapGroup(readerUser, child.pid);
        // Settles when the helper has closed, or after the bounded wait if it does not.
        setTimeout(() => settle(() => {
          child.stdout.destroy();
          reject(new ConversionError("conversion.timeout", `LibreOffice conversion timed out after ${timeoutMs}ms`));
        }), REAPER_WAIT_MS).unref();
      }, timeoutMs);
      deadline.unref();
      child.stderr.on("data", (chunk) => { stderr = `${stderr}${String(chunk)}`.slice(-4_096); });
      child.stdin.on("error", () => {});
      child.stdout.on("error", () => {});
      const written = pipeline(child.stdout, fs.createWriteStream(outputPath, { mode: 0o600 }));
      written.catch(() => {});
      // The write failure (null: it finished), waited for no longer than the job's own bound.
      const bound = Date.now() + timeoutMs + REAPER_WAIT_MS;
      const writeOutcome = (): Promise<unknown> => new Promise((resolve) => {
        const cutoff = setTimeout(() => { timedOut = true; child.stdout.destroy(); resolve(null); }, Math.max(0, bound - Date.now()));
        cutoff.unref();
        written.then(() => null, (error: unknown) => error ?? new Error("write failed")).then((error) => { clearTimeout(cutoff); resolve(error); });
      });
      void pipeline(fs.createReadStream(inputPath), child.stdin).catch(() => {});
      child.once("error", (error) => {
        clearTimeout(deadline);
        settle(() => reject(converterUnavailable(error)));
      });
      child.once("close", (code) => {
        clearTimeout(deadline);
        endHelper();
        // What the helper left in its group (LibreOffice) goes too.
        void reapGroup(readerUser, child.pid).then(() => { release(); return writeOutcome(); }).then((writeError) => {
          settle(() => {
            if (timedOut) {
              reject(new ConversionError("conversion.timeout", `LibreOffice conversion timed out after ${timeoutMs}ms`));
            } else if (code === 0 && writeError) {
              reject(new ConversionError("conversion.failed", "the converted PDF could not be fully written", { cause: writeError }));
            } else if (code === 0) {
              resolve();
            } else {
              reject(conversionFailureFromChild(code, stderr));
            }
          });
        });
      });
    });
  } catch (error) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw error;
  } finally {
    // After the group is ended, and after this job has settled and freed its slot: not waited for.
    void removeReaderScratchLater(readerUser, scratch, "convert-scratch", "a conversion scratch directory");
  }
  try {
    await fs.promises.access(outputPath, fs.constants.R_OK);
  } catch (error) {
    throw new ConversionError("conversion.no_output", "LibreOffice exited without producing a PDF", { cause: error });
  }
  return outputPath;
}

/** The helper's one-line JSON on stderr names the kind; anything else is a plain failure. */
function conversionFailureFromChild(code: number | null, stderr: string): Error {
  const line = stderr.trim().split("\n").at(-1) ?? "";
  try {
    const { kind, message } = JSON.parse(line) as { kind?: ConversionKind; message?: string };
    if (kind && CONVERT_CHILD_ERROR_KINDS.has(kind)) {
      return kind === "conversion.unavailable" ? converterUnavailable() : new ConversionError(kind, String(message ?? kind));
    }
  } catch { /* not the helper's line */ }
  return new ConversionError(
    "conversion.failed",
    `LibreOffice conversion failed with exit code ${code ?? "unknown"}${stderr ? `: ${stderr}` : ""}`,
  );
}

// LibreOffice opens files people upload. Its profile makes it a converter and
// nothing else: linked content from any location is not loaded, macros do not
// run, links are never updated, and HTTP(S) goes to a proxy that is not there,
// so the converter has no network.
const REGISTRY_SETTINGS: [path: string, name: string, value: string][] = [
  // Linked images, objects and sections of a document from an untrusted
  // location (every location: none is trusted) are not loaded.
  ["/org.openoffice.Office.Common/Security/Scripting", "BlockUntrustedRefererLinks", "true"],
  ["/org.openoffice.Office.Common/Security/Scripting", "DisableMacrosExecution", "true"],
  ["/org.openoffice.Office.Common/Security/Scripting", "MacroSecurityLevel", "3"],
  // Never update links on load (Writer: 0 is never; Calc: 2 is never).
  ["/org.openoffice.Office.Writer/Content/Update", "Link", "0"],
  ["/org.openoffice.Office.Calc/Content/Update", "Link", "2"],
  // A manual proxy (type 2; 1 would follow the system's) on the discard port:
  // an HTTP(S) fetch fails at once.
  ["/org.openoffice.Inet/Settings", "ooInetProxyType", "2"],
  ["/org.openoffice.Inet/Settings", "ooInetHTTPProxyName", "127.0.0.1"],
  ["/org.openoffice.Inet/Settings", "ooInetHTTPProxyPort", "9"],
  ["/org.openoffice.Inet/Settings", "ooInetHTTPSProxyName", "127.0.0.1"],
  ["/org.openoffice.Inet/Settings", "ooInetHTTPSProxyPort", "9"],
  ["/org.openoffice.Inet/Settings", "ooInetNoProxy", ""],
];

export function sofficeRegistryModifications(): string {
  const items = REGISTRY_SETTINGS.map(
    ([itemPath, name, value]) =>
      `<item oor:path="${itemPath}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`,
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    ...items,
    "</oor:items>",
    "",
  ].join("\n");
}

// LibreOffice import filters for each kind of file this backend converts, the
// current format's first. The kind is read from the bytes, never from the
// name, so a file is opened as the format it is and only the formats listed
// here are given to LibreOffice. Every name here must be one LibreOffice knows:
// given a name it does not know, it goes back to picking by itself.
const IMPORT_FILTERS = {
  docx: ["MS Word 2007 XML"],
  pptx: ["Impress MS PowerPoint 2007 XML"],
  // Word 97 and later, then Word 95 and Word 6, which share the container.
  doc: ["MS Word 97", "MS Word 95", "MS WinWord 6.0"],
  // PowerPoint 97 and later, then PowerPoint 95 and 4.
  ppt: ["MS PowerPoint 97", "PowerPoint 3"],
  // Word for Windows 2, from before the compound file container.
  word2: ["MS WinWord 5"],
  rtf: ["Rich Text Format"],
} as const;
type ConvertibleKind = keyof typeof IMPORT_FILTERS;

/** Every kind's current importer, then the older ones. */
function importFilters(kinds: ConvertibleKind[]): string[] {
  return [
    ...kinds.map((kind) => IMPORT_FILTERS[kind][0]),
    ...kinds.flatMap((kind) => IMPORT_FILTERS[kind].slice(1)),
  ];
}

const OLE2_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const RTF_SIGNATURE = Buffer.from("{\\rtf");
const WORD2_SIGNATURE = Buffer.from([0xdb, 0xa5]);
// Compound file stream names, lower case: the format compares them without
// regard to case, and files exist that spell them either way.
const OLE2_WORD_STREAM = Buffer.from("worddocument", "utf16le");
const OLE2_POWERPOINT_STREAM = Buffer.from("powerpoint document", "utf16le");
const OLE2_POWERPOINT4_STREAM = Buffer.from("pp40", "utf16le");

type ByteReader = {
  size: number;
  read(offset: number, length: number): Promise<Buffer>;
};

/** Names in a ZIP's central directory, or null when it cannot be read. */
async function zipDirectoryNames(file: ByteReader): Promise<Set<string> | null> {
  const tailLength = Math.min(file.size, ZIP_EOCD_SIZE + ZIP_MAX_COMMENT_SIZE);
  const tail = await file.read(file.size - tailLength, tailLength);
  let eocd = -1;
  for (let at = tail.length - ZIP_EOCD_SIZE; at >= 0; at--) {
    if (tail.readUInt32LE(at) === ZIP_EOCD_SIGNATURE) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) return null;
  const directorySize = tail.readUInt32LE(eocd + 12);
  const directoryStart = tail.readUInt32LE(eocd + 16);
  // ZIP64, or a directory far larger than any Office file has.
  if (directoryStart === 0xffffffff || directorySize > 8 * 1024 * 1024) return null;
  if (directoryStart + directorySize > file.size) return null;
  const directory = await file.read(directoryStart, directorySize);
  const names = new Set<string>();
  let at = 0;
  while (at + 46 <= directory.length && directory.readUInt32LE(at) === ZIP_CENTRAL_ENTRY_SIGNATURE) {
    const nameLength = directory.readUInt16LE(at + 28);
    const name = directory.toString("latin1", at + 46, at + 46 + nameLength);
    names.add(name.replace(/\\/g, "/"));
    at += 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
  }
  return names;
}

/** Which of the lower-case needles the file holds, in any letter case. */
async function whichOccur(file: ByteReader, needles: Buffer[]): Promise<boolean[]> {
  const chunk = 1024 * 1024;
  const overlap = Math.max(...needles.map((needle) => needle.length));
  const found = needles.map(() => false);
  for (let offset = 0; offset < file.size && found.includes(false); offset += chunk) {
    // A copy, lower-cased byte by byte to match the lower-case needles.
    const bytes = Buffer.from(await file.read(offset, Math.min(chunk + overlap, file.size - offset)));
    for (let at = 0; at < bytes.length; at++) {
      if (bytes[at] >= 0x41 && bytes[at] <= 0x5a) bytes[at] += 0x20;
    }
    needles.forEach((needle, index) => {
      if (!found[index] && bytes.includes(needle)) found[index] = true;
    });
  }
  return found;
}

/**
 * What a file is, from its bytes: a Word or PowerPoint file of any
 * generation, or RTF (which Word saves under .doc). Empty for anything else.
 * An older binary file that embeds one of the other kind names both streams,
 * so it yields both, the likelier first, for the caller to try in turn.
 * Reads the signature, then only a ZIP's directory or, for the older binary
 * formats, the file in slices: never the whole file at once.
 */
export async function convertibleKinds(file: ByteReader): Promise<ConvertibleKind[]> {
  const head = await file.read(0, Math.min(8, file.size));
  if (head.subarray(0, RTF_SIGNATURE.length).equals(RTF_SIGNATURE)) return ["rtf"];
  if (head.equals(OLE2_SIGNATURE)) {
    // The stream names sit in the compound file's directory, as UTF-16.
    const [word, powerpoint, powerpoint4] = await whichOccur(file, [
      OLE2_WORD_STREAM,
      OLE2_POWERPOINT_STREAM,
      OLE2_POWERPOINT4_STREAM,
    ]);
    return [
      ...(word ? ["doc" as const] : []),
      ...(powerpoint || powerpoint4 ? ["ppt" as const] : []),
    ];
  }
  if (head.subarray(0, WORD2_SIGNATURE.length).equals(WORD2_SIGNATURE)) return ["word2"];
  if (head.length >= 4 && head.readUInt32LE(0) === ZIP_LOCAL_HEADER_SIGNATURE) {
    const names = await zipDirectoryNames(file);
    if (names?.has("word/document.xml")) return ["docx"];
    if (names?.has("ppt/presentation.xml")) return ["pptx"];
  }
  return [];
}

export function bufferReader(bytes: Buffer): ByteReader {
  return {
    size: bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
}

async function withFileReader<T>(
  filePath: string,
  use: (file: ByteReader) => Promise<T>,
): Promise<T> {
  const handle = await fs.promises.open(filePath, "r");
  try {
    const { size } = await handle.stat();
    return await use({
      size,
      read: async (offset, length) => {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        return buffer.subarray(0, bytesRead);
      },
    });
  } finally {
    await handle.close();
  }
}

// soffice.bin asks to be started again after it first writes its profile.
const SOFFICE_RESTART_EXIT_CODE = 81;

/**
 * The conversion itself, in this process: LibreOffice in its own process
 * group, killed whole at the deadline, with a profile that refuses linked
 * content, macros, link updates and the network, and the importer named from
 * the file's bytes. A file that is not Word, PowerPoint or RTF is refused
 * before LibreOffice starts.
 */
export async function convertOfficeFileHere(
  inputPath: string,
  outputDirectory: string,
): Promise<string> {
  const binary = resolveSofficeBinaryPaths()[0];
  if (!binary) {
    throw converterUnavailable();
  }

  const kinds = await withFileReader(inputPath, convertibleKinds);
  if (kinds.length === 0) {
    throw new ConversionError(
      "conversion.failed",
      "The file is not a Word, PowerPoint or RTF document, so it was not given to LibreOffice",
    );
  }

  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const profileDirectory = path.join(outputDirectory, "libreoffice-profile");
  await fs.promises.mkdir(path.join(profileDirectory, "user"), { recursive: true });
  await fs.promises.writeFile(
    path.join(profileDirectory, "user", "registrymodifications.xcu"),
    sofficeRegistryModifications(),
  );
  const profileUrl = pathToFileURL(profileDirectory).href;

  // One deadline for the conversion, however many times LibreOffice starts.
  const timeoutMs = uploadConversionTimeoutMs();
  const deadlineAt = Date.now() + timeoutMs;
  const ownGroup = process.platform !== "win32" && process.env.LITT_PARSER_PROCESS !== "1";
  let stderr = "";
  const launch = (importFilter: string) =>
    new Promise<number | null>((resolve, reject) => {
      // Direct only where there is no reader user, or inside the helper that already is one.
      const command = launchChild(binary, [
        `-env:UserInstallation=${profileUrl}`,
        "--headless",
        `--infilter=${importFilter}`,
        "--convert-to",
        "pdf",
        "--outdir",
        outputDirectory,
        inputPath,
      ]);
      const child = spawn(
        command.command,
        command.args,
        // Its own process group, so the deadline reaches soffice.bin and any
        // other descendant, not only this direct child. Inside the parser
        // process it stays in the parser's group instead: killing the parser
        // (its deadline, its parent's exit) then reaches LibreOffice too.
        {
          stdio: ["ignore", "ignore", "pipe"],
          detached: ownGroup,
          // Only the allowlisted variables, not the backend's secrets; the
          // home is the conversion's own profile directory.
          env: childProcessEnv({ HOME: profileDirectory }),
        },
      );
      let timedOut = false;
      // LibreOffice can wedge on a malformed document and never exit, which
      // would hold this worker slot for the life of the process.
      const deadline = setTimeout(() => {
        timedOut = true;
        try {
          if (child.pid && ownGroup) process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }, Math.max(1, deadlineAt - Date.now()));
      deadline.unref();
      child.stderr.on("data", (chunk) => {
        stderr = `${stderr}${String(chunk)}`.slice(-4_096);
      });
      child.once("error", (error) => {
        clearTimeout(deadline);
        // The binary was found but could not be started (removed since
        // discovery, not executable here): the converter is unavailable, and
        // the spawn error's errno rides along as the cause.
        reject(converterUnavailable(error));
      });
      child.once("close", (code) => {
        clearTimeout(deadline);
        if (timedOut) {
          reject(
            new ConversionError(
              "conversion.timeout",
              `LibreOffice conversion timed out after ${timeoutMs}ms`,
            ),
          );
        } else if (code === 0 || code === SOFFICE_RESTART_EXIT_CODE) {
          resolve(code);
        } else {
          reject(
            new ConversionError(
              "conversion.failed",
              `LibreOffice conversion failed with exit code ${code ?? "unknown"}${stderr ? `: ${stderr}` : ""}`,
            ),
          );
        }
      });
    });

  const outputPath = path.join(
    outputDirectory,
    `${path.parse(inputPath).name}.pdf`,
  );
  const attempt = async (importFilter: string): Promise<string> => {
    stderr = "";
    if ((await launch(importFilter)) === SOFFICE_RESTART_EXIT_CODE) await launch(importFilter);
    try {
      await fs.promises.access(outputPath, fs.constants.R_OK);
    } catch (error) {
      // soffice exits 0 without writing anything when it cannot load the
      // source ("Error: source file could not be loaded" on stderr). That is a
      // rejected document, not a missing file: the code says so for callers,
      // the kind names the shape for the report, and LibreOffice's reason stays
      // in the message for the server log (the report keeps only code and kind).
      throw new ConversionError(
        "conversion.no_output",
        `LibreOffice exited without producing a PDF${stderr ? `: ${stderr}` : ""}`,
        { cause: error },
      );
    }
    return outputPath;
  };

  try {
    const filters = importFilters(kinds);
    for (const [index, importFilter] of filters.entries()) {
      try {
        return await attempt(importFilter);
      } catch (error) {
        // This importer could not load it: try the next the file could be for.
        // LibreOffice says so by exiting cleanly without a file, or, in later
        // versions, with a failure status.
        const unloadable =
          error instanceof ConversionError &&
          (error.kind === "conversion.no_output" || error.kind === "conversion.failed");
        if (!unloadable || index === filters.length - 1) throw error;
      }
    }
    throw new ConversionError("conversion.failed", "LibreOffice conversion failed");
  } finally {
    // A killed child leaves lock files behind in its user profile.
    await fs.promises
      .rm(profileDirectory, { recursive: true, force: true })
      .catch(() => {});
  }
}

/**
 * Storage key of a document's PDF rendition. With a version slug the key is
 * per version, so a rendition never overwrites another version's.
 */
export function convertedPdfKey(
  userId: string,
  docId: string,
  versionSlug?: string,
): string {
  return versionSlug
    ? `converted-pdfs/${userId}/${docId}/${versionSlug}.pdf`
    : `converted-pdfs/${userId}/${docId}.pdf`;
}
