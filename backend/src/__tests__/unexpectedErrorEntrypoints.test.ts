import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Each entry point installs the handler for an uncaught exception and an
// unhandled rejection: the real process, started for real, ends with exit
// code 1, writes the sanitized fatal report line and still prints the error
// itself (class, message, stack), with the log redaction applied. A preload
// throws as soon as something listens for the event, so the handler is
// installed whenever the throw happens and nothing else is needed to trigger it.
const backendRoot = path.resolve(__dirname, "../..");
const workDir = mkdtempSync(path.join(os.tmpdir(), "entry-unexpected-"));
const preload = path.join(workDir, "throw-when-listened-for.mjs");
writeFileSync(
  preload,
  [
    'process.on("newListener", (event) => {',
    '  if (event !== "uncaughtException") return;',
    "  setImmediate(() => {",
    '    if (process.env.PROBE_KIND === "provider") {',
    '      throw Object.assign(new Error("Request failed"), {',
    '        name: "AI_APICallError",',
    "        statusCode: 500,",
    '        responseBody: "reply-text-PLANTED",',
    "      });",
    "    }",
    // The supervisor's signal just before the error, or just after it was handled. Every exit the process asks for
    // is written down, and the first one is what ends it: a later "exit 0" would otherwise go unseen.
    '    if (process.env.PROBE_KIND?.startsWith("signal")) {',
    "      const exit = process.exit.bind(process);",
    "      let first;",
    "      process.exit = (code) => {",
    "        process.stderr.write(`[asked to exit ${code}]\\n`);",
    "        first ??= setTimeout(() => exit(code), 500);",
    "      };",
    '      if (process.env.PROBE_KIND === "signal-before") process.emit("SIGTERM");',
    '      else queueMicrotask(() => process.emit("SIGTERM"));',
    "    }",
    '    throw new TypeError("probe-plain-failure");',
    "  });",
    "});",
    "",
  ].join("\n"),
);

function run(entry: string, kind: string) {
  return new Promise<{ code: number | null; stderr: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        path.join(backendRoot, "node_modules/tsx/dist/loader.mjs"),
        "--import",
        preload,
        path.join(backendRoot, entry),
      ],
      {
        cwd: workDir,
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          ...process.env,
          PROBE_KIND: kind,
          NODE_ENV: "test",
          QUEUE_DRIVER: "postgres",
          WORKERS_MODE: "none",
          DB_JOBS_POLL_MS: "60000",
          PORT: "0",
          HOST: "127.0.0.1",
          SUPABASE_URL: "http://127.0.0.1:9",
          SUPABASE_PUBLISHABLE_KEY: "not-a-real-key",
          SUPABASE_SECRET_KEY: "not-a-real-key",
        },
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const giveUp = setTimeout(() => child.kill("SIGKILL"), 40_000);
    child.on("exit", (code) => {
      clearTimeout(giveUp);
      resolve({ code, stderr });
    });
  });
}

describe.each([["src/index.ts"], ["src/worker.ts"]])("%s", (entry) => {
  it("ends with exit code 1, the fatal report line and the error in the log", async () => {
    const { code, stderr } = await run(entry, "plain");
    expect(stderr).toContain("process.unexpected_error");
    expect(stderr).toContain("TypeError");
    expect(stderr).toContain("probe-plain-failure");
    expect(stderr).toMatch(/\n\s+at /);
    expect(code).toBe(1);
  }, 60_000);

  it("keeps a provider error's reply out of that log", async () => {
    const { code, stderr } = await run(entry, "provider");
    expect(stderr).toContain("process.unexpected_error");
    expect(stderr).toContain("AI_APICallError");
    expect(stderr).not.toContain("reply-text-PLANTED");
    expect(code).toBe(1);
  }, 60_000);
});

// Each entry point has its own shutdown on a signal: the error decides the exit code there too.
it.each([
  ["src/index.ts", "signal-before"],
  ["src/index.ts", "signal-after"],
  ["src/worker.ts", "signal-before"],
  ["src/worker.ts", "signal-after"],
])("%s never asks for exit code 0 when a termination signal meets the error (%s)", async (entry, kind) => {
  const { code, stderr } = await run(entry, kind);
  expect(stderr).toContain("process.unexpected_error");
  expect(stderr).toContain("[asked to exit 1]");
  expect(stderr).not.toContain("[asked to exit 0]");
  expect(code).toBe(1);
}, 60_000);

afterAll(() => rmSync(workDir, { recursive: true, force: true }));
