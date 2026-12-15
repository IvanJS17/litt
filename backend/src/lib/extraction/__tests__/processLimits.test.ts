import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { extractionCommand, ExtractionLimitError, runIsolatedExtraction, stopExtractionProcess } from "../isolated";
import { RTF } from "../../__tests__/officeFixtures";

const directories: string[] = [];
afterEach(async () => {
  await stopExtractionProcess();
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function scratch() {
  const dir = await mkdtemp(path.join(tmpdir(), "extraction-test-"));
  directories.push(dir);
  return dir;
}

describe("parser process limits", () => {
  it.each([1024, 768])("retains the configured %i MiB heap on every platform", (memoryMb) => {
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", String(memoryMb));
    expect(extractionCommand("process.js").args).toContain(`--max-old-space-size=${memoryMb}`);
  });

  it.skipIf(process.platform !== "linux")("rejects native buffer allocations beyond the OS budget", async () => {
    const file = path.join(await scratch(), "native.cjs");
    await writeFile(file, `
      let first;
      try { first = Buffer.alloc(32 * 1024 * 1024, 1); } catch { process.exit(2); }
      try { Buffer.alloc(256 * 1024 * 1024, 1); process.exit(3); }
      catch (error) { console.log(error.message); }
      if (first[0] !== 1) process.exit(4);
    `);
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", "128");
    const { command, args } = extractionCommand(file);
    const result = spawnSync(command, args, { encoding: "utf8", timeout: 10_000, env: { PATH: process.env.PATH } });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/allocation failed/i);
  });

  it.skipIf(process.platform !== "linux")("reserves no more address space for a WebAssembly memory than the budget", async () => {
    // Without a bound V8 reserves 4, 3, 2 or 1 GiB for it, whichever still fits
    // under --as, and the parser then fails at the address-space cap instead of
    // at its memory budget (a legitimate comparison failing as too large).
    const file = path.join(await scratch(), "wasm.cjs");
    await writeFile(file, `
      const { readFileSync } = require("node:fs");
      const size = () => Number(readFileSync("/proc/self/status", "utf8").match(/VmSize:\\s+(\\d+)/)[1]);
      const before = size();
      const memory = new WebAssembly.Memory({ initial: 1 });
      console.log(JSON.stringify({ reservedKb: size() - before, pages: memory.buffer.byteLength / 65536 }));
    `);
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", "256");
    const { command, args } = extractionCommand(file);
    const result = spawnSync(command, args, { encoding: "utf8", timeout: 10_000, env: { PATH: process.env.PATH } });
    expect(result.status, result.stderr).toBe(0);
    const { reservedKb, pages } = JSON.parse(result.stdout);
    expect(pages).toBe(1);
    expect(reservedKb).toBeLessThanOrEqual(256 * 1024);
  });

  it.skipIf(process.platform === "win32")("kills a timed-out LibreOffice process and its descendant", async () => {
    const dir = await scratch();
    const pidFile = path.join(dir, "pids.json");
    const binary = path.join(dir, "soffice");
    // A shell stand-in and a sleeping descendant: they start in milliseconds even on a busy machine.
    await writeFile(binary, `#!/bin/sh
sleep 3600 &
echo "[$$, $!]" > "${pidFile}.tmp" && mv "${pidFile}.tmp" "${pidFile}"
wait
`, { mode: 0o755 });
    vi.stubEnv("SOFFICE_BINARY_PATH", binary);
    vi.stubEnv("EXTRACTION_ISOLATION", "on");
    // The test is about what happens at the deadline, not before it. A first job
    // the parser refuses runs the whole path once before the deadline counts (the
    // parser process itself starts again for the timed job), and the deadline below
    // leaves room for that start on a busy machine.
    await expect(runIsolatedExtraction("documentText", async () => new ArrayBuffer(1), { fileType: "exe" })).rejects.toThrow("document_text_unsupported_format");
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "10000");
    let settled = false;
    const outcome = runIsolatedExtraction("legacyOfficeText", async () => new TextEncoder().encode(RTF).buffer)
      .catch((error: unknown) => error)
      .finally(() => { settled = true; });
    let pids: number[] = [];
    const readPids = async () => { try { pids = JSON.parse(await readFile(pidFile, "utf8")); } catch { /* not written yet */ } };
    // Read the identities as soon as the stand-in writes them, for as long as the job runs.
    while (!settled && pids.length === 0) { await readPids(); await new Promise((resolve) => setTimeout(resolve, 20)); }
    if (pids.length === 0) await readPids();
    try {
      expect(await outcome).toBeInstanceOf(ExtractionLimitError);
      expect(pids).toHaveLength(2);
      for (const pid of pids) {
        await expect.poll(async () => {
          try {
            process.kill(pid, 0);
            // Container PID 1 may retain dead descendants as zombies.
            if (process.platform === "linux") return !(await readFile(`/proc/${pid}/stat`, "utf8")).includes(") Z ");
            return true;
          } catch { return false; }
        }, { timeout: 10_000 }).toBe(false);
      }
    } finally {
      for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
    }
  }, 60_000);
});
