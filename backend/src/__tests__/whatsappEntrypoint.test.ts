import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import path from "node:path";

// `node dist/whatsapp.js` is the WhatsApp worker: the same image as the API, another command
// (docs/whatsapp.md). With WHATSAPP_ENABLED off it must start nothing and end cleanly, so a
// supervisor that restarts only failures leaves it stopped; with it on it must stay up and end
// cleanly on SIGTERM. Neither case reaches WhatsApp: the database answers nothing, so no firm is linked.
const backendRoot = path.resolve(__dirname, "../..");
const TEST_CEILING_MS = 120_000;

function run(env: Record<string, string>) {
  const child = spawn(process.execPath, ["--import", path.join(backendRoot, "node_modules/tsx/dist/loader.mjs"), path.join(backendRoot, "src/whatsapp.ts")], {
    cwd: backendRoot,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SECRET_KEY: "not-a-real-key", WHATSAPP_ENABLED: "", ...env },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, exited, output: () => output };
}

describe("WhatsApp worker entrypoint", () => {
  it("with the flag off, starts nothing and exits with code 0", async () => {
    const worker = run({});
    expect(await worker.exited).toBe(0);
    expect(worker.output()).toMatch(/WHATSAPP_ENABLED is not true/);
    expect(worker.output()).not.toMatch(/worker running/);
  }, TEST_CEILING_MS);

  it.each(["false", "1", "TRUE"])("treats %s as off", async (value) => {
    const worker = run({ WHATSAPP_ENABLED: value });
    expect(await worker.exited).toBe(0);
  }, TEST_CEILING_MS);

  it("with the flag on, stays up and stops cleanly on SIGTERM", async () => {
    const worker = run({ WHATSAPP_ENABLED: "true" });
    // Loading TypeScript takes a while: it is up once it says so, and it must still be there a moment later.
    const started = Date.now();
    while (!/WhatsApp worker running/.test(worker.output()) && Date.now() - started < 90_000) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(worker.output()).toMatch(/WhatsApp worker running/);
    const stillRunning = Symbol("alive");
    const outcome = await Promise.race([worker.exited, new Promise<symbol>((resolve) => setTimeout(() => resolve(stillRunning), 1_500))]);
    expect(outcome, "the worker exited instead of staying up").toBe(stillRunning);
    worker.child.kill("SIGTERM");
    expect(await worker.exited).toBe(0);
    expect(worker.output()).toMatch(/WhatsApp worker running/);
  }, TEST_CEILING_MS);
});
