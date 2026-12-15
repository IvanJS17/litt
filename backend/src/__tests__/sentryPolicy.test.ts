import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// What LiTT's error reporting may never become, enforced over the source of
// every runtime: the backend, the web app, the Word add-in and the shared
// packages. The behaviour itself is tested next to each module; this is the
// guard against someone adding a feature the owner did not accept.
const repoRoot = path.resolve(__dirname, "../../..");

const SOURCE_ROOTS = [
  "backend/src",
  "frontend/src",
  "frontend/sentry.server.config.ts",
  "frontend/sentry.edge.config.ts",
  "frontend/next.config.ts",
  "word-addin/src",
  "word-addin/webpack.config.js",
  "word-addin/server.mjs",
  "packages/client/src",
  "packages/ui/src",
  "packages/i18n/src",
];
// Documents and configuration that must not carry a project address either.
const TEXT_ROOTS = [
  "deploy/prod",
  "docs",
  "AGENTS.md",
  "README.md",
  "SECURITY.md",
  "backend/.env.example",
  "frontend/.env.local.example",
  "word-addin/.env.example",
  ".env.example",
  "compose.staging.yml",
  "backend/Dockerfile",
  "frontend/Dockerfile",
  "word-addin/Dockerfile",
];

const isTest = (file: string) =>
  /(^|\/)(__tests__|node_modules|\.next|dist)(\/|$)/.test(file) ||
  /\.test\.[mc]?[jt]sx?$/.test(file);

function files(relative: string, includeTests: boolean): string[] {
  const full = path.join(repoRoot, relative);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return [];
  }
  if (/(^|\/)(node_modules|\.next|dist)(\/|$)/.test(relative)) return [];
  if (!includeTests && isTest(relative)) return [];
  if (!stat.isDirectory()) return /\.(ts|tsx|js|mjs|cjs|json|md|yaml|yml|example|html)$|Dockerfile$|\.env/.test(relative) ? [relative] : [];
  return readdirSync(full).flatMap((entry) => files(path.join(relative, entry), includeTests));
}

const sources = SOURCE_ROOTS.flatMap((root) => files(root, false));
const read = (file: string) => readFileSync(path.join(repoRoot, file), "utf8");
const THIS_FILE = path.relative(repoRoot, __filename);

describe("error reporting policy", () => {
  it("scans the source of every runtime (the scan is not empty)", () => {
    expect(sources.length).toBeGreaterThan(200);
    for (const file of [
      "backend/src/lib/observability/sentry.ts",
      "frontend/src/app/lib/errorReporting.ts",
      "word-addin/src/taskpane/lib/errorReporting.ts",
      "packages/client/src/sentryPrivacy.ts",
    ]) {
      expect(sources, file).toContain(file);
    }
  });

  it("never records the screen, profiles the code or sends structured logs", () => {
    const forbidden =
      /replayIntegration|replayCanvasIntegration|@sentry\/replay|replaysSessionSampleRate|replaysOnErrorSampleRate|nodeProfilingIntegration|browserProfilingIntegration|profilesSampleRate|profileSessionSampleRate|enableLogs\s*:\s*true|consoleLoggingIntegration|feedbackIntegration|captureConsoleIntegration|sendDefaultPii\s*:\s*true/;
    const offenders = sources.filter((file) => forbidden.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("starts the SDK only from the files that guard it with a DSN", () => {
    const initCalls = sources.filter((file) => /\bSentry\.init\(/.test(read(file)));
    expect(initCalls.sort()).toEqual([
      "backend/src/lib/observability/sentry.ts",
      "frontend/sentry.edge.config.ts",
      "frontend/sentry.server.config.ts",
      "frontend/src/instrumentation-client.ts",
      "word-addin/src/taskpane/lib/errorReporting.ts",
    ]);
  });

  it("imports the SDK only where the privacy boundary is installed", () => {
    const importers = sources.filter((file) => /from\s+["']@sentry\//.test(read(file)));
    expect(importers.sort()).toEqual([
      "backend/src/lib/observability/sentry.ts",
      "frontend/next.config.ts",
      "frontend/sentry.edge.config.ts",
      "frontend/sentry.server.config.ts",
      "frontend/src/app/lib/errorReporting.ts",
      "frontend/src/instrumentation-client.ts",
      "frontend/src/instrumentation.ts",
      "word-addin/src/taskpane/lib/errorReporting.ts",
    ]);
  });

  it("keeps every project address out of the repository: a DSN lives in the secret store", () => {
    const dsn = /https?:\/\/[0-9a-f]{16,}(?::[^@\s]*)?@[A-Za-z0-9.-]*sentry\.io/i;
    const everything = [...SOURCE_ROOTS, ...TEXT_ROOTS].flatMap((root) => files(root, true));
    expect(everything.length).toBeGreaterThan(300);
    const offenders = everything.filter((file) => file !== THIS_FILE && dsn.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it("pins the same exact version of every Sentry package, in the three workspaces that use one", () => {
    const versions = new Map<string, string>();
    for (const workspace of ["backend", "frontend", "word-addin"]) {
      const manifest = JSON.parse(read(`${workspace}/package.json`)) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const all = { ...manifest.dependencies, ...manifest.devDependencies };
      const sentry = Object.entries(all).filter(([name]) => name.startsWith("@sentry/"));
      expect(sentry.length, workspace).toBeGreaterThan(0);
      for (const [name, version] of sentry) {
        expect(version, `${workspace} ${name}`).toMatch(/^\d+\.\d+\.\d+$/);
        versions.set(`${workspace}:${name}`, version);
      }
    }
    expect(new Set(versions.values()).size).toBe(1);
  });
});
