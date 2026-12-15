import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, parse } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_IDENTITY_COMMAND, beAnotherUserThanTheReaders } from "../extraction/__tests__/readerStandIn";
import { RTF } from "./officeFixtures";

const timing = vi.hoisted(() => ({ timeoutMs: 120_000 }));
vi.mock("../runtimeConfig", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtimeConfig")>();
  return { ...actual, uploadConversionTimeoutMs: () => timing.timeoutMs };
});

// The test host has no reader user: the current user plays it (the group-ending helper needs a real account).
const me = userInfo().username;

// Stand-ins: setpriv records its arguments and runs what follows "--" (the test
// host has no reader user); soffice writes a PDF next to --outdir, or fails.
let directory: string;
let officeFileToPdf: typeof import("../convert.js").officeFileToPdf;

async function standIn(name: string, body: string): Promise<void> {
  await writeFile(join(directory, "bin", name), `#!/bin/sh\n${body}\n`);
  await chmod(join(directory, "bin", name), 0o755);
}

const SOFFICE_WRITES_PDF = `outdir=""; prev=""; for a in "$@"; do [ "$prev" = "--outdir" ] && outdir="$a"; prev="$a"; last="$a"; done
name=$(basename "$last"); name="\${name%.*}"; cp "$last" "$outdir/$name.pdf"`;

// The tsx loader keeps its own cache in the temporary directory; only what the conversion made counts.
// The scratch directory is removed just after the job has settled, not before it does.
async function leftovers(): Promise<string[]> {
  const present = async () => (await readdir(join(directory, "scratch"))).filter((name) => name.startsWith("litt-convert-"));
  await vi.waitFor(async () => expect(await present()).toEqual([]), { timeout: 5_000 }).catch(() => {});
  return present();
}

let pretend: { restore: () => void };
beforeEach(async () => {
  pretend = beAnotherUserThanTheReaders();
  directory = await mkdtemp(join(tmpdir(), "mike-convert-reader-"));
  await mkdir(join(directory, "bin"));
  await mkdir(join(directory, "scratch"));
  await standIn("setpriv", `echo "$@" >> "${directory}/setpriv.log"\nwhile [ "$1" != "--" ]; do shift; done; shift\n${ANSWER_IDENTITY_COMMAND}\nexec "$@"`);
  await standIn("soffice", SOFFICE_WRITES_PDF);
  vi.stubEnv("EXTRACTION_READER_USER", me);
  vi.stubEnv("EXTRACTION_READER_PROCESS_LIMIT", "0");
  vi.stubEnv("PATH", `${join(directory, "bin")}:${process.env.PATH}`);
  vi.stubEnv("SOFFICE_BINARY_PATH", join(directory, "bin", "soffice"));
  vi.stubEnv("TMPDIR", join(directory, "scratch"));
  await writeFile(join(directory, "source.docx"), RTF);
  vi.resetModules();
  ({ officeFileToPdf } = await import("../convert.js"));
});

afterEach(async () => {
  // A stand-in that stopped itself must not outlive its test, whatever the outcome.
  if (existsSync(join(directory, "soffice.pid"))) {
    const pid = (await readFile(join(directory, "soffice.pid"), "utf8")).trim();
    const group = spawnSync("ps", ["-o", "pgid=", "-p", pid], { encoding: "utf8" }).stdout.trim();
    if (/^\d+$/.test(group) && Number(group) > 1) spawnSync("kill", ["-KILL", "--", `-${group}`]);
  }
  vi.unstubAllEnvs();
  pretend.restore();
  timing.timeoutMs = 120_000;
  await rm(directory, { recursive: true, force: true });
});

describe.skipIf(process.platform !== "linux")("office conversion as the reader user", () => {
  it("runs the conversion as the reader, returns the PDF to the caller's directory and leaves no scratch behind", async () => {
    const out = join(directory, "work");
    const pdf = await officeFileToPdf(join(directory, "source.docx"), out);
    expect(pdf).toBe(join(out, "source.pdf"));
    expect(await readFile(pdf, "utf8")).toBe(RTF);
    const calls = (await readFile(join(directory, "setpriv.log"), "utf8")).split("\n").filter(Boolean);
    expect(calls.some((line) => line.startsWith(`--reuid ${me} --regid ${me} --clear-groups --inh-caps -all --ambient-caps -all --no-new-privs -- `))).toBe(true);
    expect(await leftovers()).toEqual([]);
    expect(await readdir(out)).toEqual(["source.pdf"]);
  }, 60_000);

  it("converts a file whatever its name is and returns the PDF under the name callers expect", async () => {
    const names = ["Contrato de arrendamiento año 2.1.final.docx", "-.hidden file ñ.pptx", "résumé (copy) #3.doc", "no-extension"];
    for (const name of names) {
      await writeFile(join(directory, name), RTF);
      const out = join(directory, "work", String(names.indexOf(name)));
      const pdf = await officeFileToPdf(join(directory, name), out);
      expect(pdf).toBe(join(out, `${parse(name).name}.pdf`));
      expect(await readFile(pdf, "utf8")).toBe(RTF);
    }
    expect(await leftovers()).toEqual([]);
  }, 60_000);

  it("reports a document LibreOffice rejects as a conversion with no output", async () => {
    await standIn("soffice", "exit 0");
    const failure = await officeFileToPdf(join(directory, "source.docx"), join(directory, "work")).catch((error) => error);
    expect(failure).toMatchObject({ kind: "conversion.no_output", code: "conversion_failed" });
    expect(await leftovers()).toEqual([]);
  }, 60_000);

  it("refuses a file that is not Word, PowerPoint or RTF before LibreOffice starts, even under a Word name", async () => {
    await standIn("soffice", `touch "${directory}/soffice.started"\n${SOFFICE_WRITES_PDF}`);
    await writeFile(join(directory, "report.docx"), '<?xml version="1.0"?><office:document office:mimetype="application/vnd.oasis.opendocument.text"/>');
    const failure = await officeFileToPdf(join(directory, "report.docx"), join(directory, "work")).catch((error) => error);
    expect(failure).toMatchObject({ kind: "conversion.failed", code: "conversion_failed" });
    expect(existsSync(join(directory, "soffice.started"))).toBe(false);
    expect(await leftovers()).toEqual([]);
  }, 60_000);

  it("reports a failing LibreOffice as a failed conversion", async () => {
    await standIn("soffice", "echo broken >&2; exit 4");
    const failure = await officeFileToPdf(join(directory, "source.docx"), join(directory, "work")).catch((error) => error);
    expect(failure).toMatchObject({ kind: "conversion.failed", code: "conversion_failed" });
  }, 60_000);

  it("ends LibreOffice and its helper at the deadline", async () => {
    timing.timeoutMs = 6_000;
    await standIn("soffice", `echo $$ > "${directory}/soffice.pid"\nexec sleep 31`);
    const failure = await officeFileToPdf(join(directory, "source.docx"), join(directory, "work")).catch((error) => error);
    expect(failure).toMatchObject({ kind: "conversion.timeout", code: "conversion_timeout" });
    if (existsSync(join(directory, "soffice.pid"))) {
      const pid = (await readFile(join(directory, "soffice.pid"), "utf8")).trim();
      expect(spawnSync("kill", ["-0", pid]).status).not.toBe(0);
    }
    expect(await leftovers()).toEqual([]);
  }, 60_000);
  it("settles at the deadline when the helper stops and answers nothing, ends its group and lets the next conversion run", async () => {
    timing.timeoutMs = 3_000;
    await standIn("soffice", `echo $$ > "${directory}/soffice.pid"\nkill -STOP $PPID\nexec sleep 3600`);
    const pending = Symbol("pending");
    const outcome = await Promise.race([
      officeFileToPdf(join(directory, "source.docx"), join(directory, "work")).then(() => "converted", (error) => error),
      new Promise((resolve) => setTimeout(() => resolve(pending), 20_000)),
    ]);
    expect(outcome).toMatchObject({ kind: "conversion.timeout", code: "conversion_timeout" });
    const pid = (await readFile(join(directory, "soffice.pid"), "utf8")).trim();
    await vi.waitFor(() => expect(spawnSync("kill", ["-0", pid]).status).not.toBe(0), { timeout: 5_000 });
    expect(await leftovers()).toEqual([]);
    await standIn("soffice", SOFFICE_WRITES_PDF);
    timing.timeoutMs = 120_000;
    const out = join(directory, "next");
    await expect(officeFileToPdf(join(directory, "source.docx"), out)).resolves.toBe(join(out, "source.pdf"));
  }, 90_000);
});
