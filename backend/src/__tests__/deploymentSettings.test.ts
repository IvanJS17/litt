import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

// deploy/prod/compose.yaml has no `env_file`: a setting reaches a container
// only when the file names it. A setting the operator writes in the server's
// `.env` but compose does not pass runs on the code's default without a word.
// This test finds the settings of these families in the source of each service
// and requires compose to pass each one to that service:
//   request limits (RATE_LIMIT_*), HTTP server limits (HTTP_*_TIMEOUT_MS,
//   HTTP_MAX_CONNECTIONS), connected applications (LITT_MCP_*), storage
//   (STORAGE_QUOTA_*), per-person caps (DONNA_*, LITT_CITATION_*),
//   TRUST_PROXY_HOPS and error reporting (SENTRY_*).
//
// A name is taken from the non-test source as a quoted string ("NAME"), a read
// of `env.NAME` / `process.env.NAME` / `process.env?.NAME`, or a destructuring
// `const { NAME } = process.env`. Only names of the families above are looked
// at: a setting of a family not listed here is not checked (add the family to
// FAMILY when a new one is introduced). It cannot see: a name assembled at
// run time from pieces; a setting read in a file outside the folders below (the
// worker and the isolated parsers run from the backend image and are covered by
// the backend folder); a name that appears quoted in the source without being a
// setting (it would show up here as a missing one: list it in IGNORED with its
// reason); what compose passes by a form other than the `environment` map
// (`env_file`, a list of `NAME=value`) or by an interpolated key; and whether a
// value passed makes sense. It does not read the server's real `.env`.
const repoRoot = path.resolve(__dirname, "../../..");

const FAMILY =
  /^(RATE_LIMIT_|HTTP_(HEADERS_TIMEOUT|REQUEST_TIMEOUT|KEEP_ALIVE_TIMEOUT)_MS$|HTTP_MAX_CONNECTIONS$|LITT_MCP_|STORAGE_QUOTA_|R2_(ENDPOINT_URL|ACCESS_KEY_ID|SECRET_ACCESS_KEY|BUCKET_NAME)$|TYPESAFE_API_KEY$|DONNA_|LITT_CITATION|TRUST_PROXY_HOPS$|SENTRY_)[A-Z0-9_]*$/;
const NAME = "[A-Z][A-Z0-9_]{3,}";

// service in compose.yaml -> where its source lives.
const SERVICES: Record<string, { roots: string[]; extensions: RegExp }> = {
  backend: { roots: ["backend/src"], extensions: /\.ts$/ },
  "litt-web": { roots: ["frontend/src"], extensions: /\.(ts|tsx)$/ },
  "litt-word": { roots: ["word-addin/server.mjs"], extensions: /\.mjs$/ },
};

// service -> setting -> why compose does not pass it.
const IGNORED: Record<string, Record<string, string>> = {
  backend: {
    SENTRY_ALLOW_IN_TESTS: "switch for the test suites only; a deployment never sets it",
    SENTRY_ROLE: "the role is derived from the entry point; the override is for a local run",
  },
  "litt-web": {},
  "litt-word": {},
};

// The WhatsApp worker runs `dist/whatsapp.js` from the backend image with its own environment: it needs exactly the
// settings read by the files that entry point reaches, so its scan follows the imports from `backend/src/whatsapp.ts`.
function importClosure(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    for (const match of text.matchAll(/(?:from\s*|import\s*\(\s*|require\(\s*)["'](\.{1,2}\/[^"']*)["']/g)) {
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
        try {
          if (statSync(path.join(repoRoot, candidate)).isFile() && !isTestFile(candidate)) queue.push(candidate);
        } catch {
          /* not this one */
        }
      }
    }
  }
  return [...seen];
}

// Settings the worker's import closure names but whose code it never runs (it serves no HTTP and no upload route).
const WORKER_IGNORED: Record<string, string> = {
  HTTP_HEADERS_TIMEOUT_MS: "limits of the API's HTTP server; the worker opens none",
  HTTP_KEEP_ALIVE_TIMEOUT_MS: "limits of the API's HTTP server; the worker opens none",
  HTTP_MAX_CONNECTIONS: "limits of the API's HTTP server; the worker opens none",
  HTTP_REQUEST_TIMEOUT_MS: "limits of the API's HTTP server; the worker opens none",
  LITT_CITATION_CHECK: "the citation check runs on a chat turn in the API; the worker never reaches it",
  LITT_CITATION_CHECK_DAILY_MAX_PER_PERSON: "the citation check runs on a chat turn in the API; the worker never reaches it",
  RATE_LIMIT_UPLOAD_SESSION_CREATE_MAX_PER_HOUR: "limiter of the upload routes; the worker serves no route",
  RATE_LIMIT_UPLOAD_SESSION_MUTATION_MAX: "limiter of the upload routes; the worker serves no route",
  RATE_LIMIT_UPLOAD_SESSION_MUTATION_WINDOW_MINUTES: "limiter of the upload routes; the worker serves no route",
  RATE_LIMIT_UPLOAD_SESSION_POLL_MAX: "limiter of the upload routes; the worker serves no route",
  RATE_LIMIT_UPLOAD_SESSION_POLL_WINDOW_MINUTES: "limiter of the upload routes; the worker serves no route",
  RATE_LIMIT_CLIENT_MCP_SEND_MAX: "limit of the client's «send draft» tool at /client-mcp, in the API; the worker sends no draft",
  RATE_LIMIT_CLIENT_MCP_SEND_MATTER_MAX: "limit of the client's «send draft» tool at /client-mcp, in the API; the worker sends no draft",
  SENTRY_ALLOW_IN_TESTS: "switch for the test suites only; a deployment never sets it",
  SENTRY_ROLE: "the role is derived from the entry point; the override is for a local run",
};

const isTestFile = (file: string) =>
  /(^|\/)(__tests__|node_modules|\.next)(\/|$)/.test(file) || /\.test\.[mc]?[jt]sx?$/.test(file);

function sourceFiles(relative: string, extensions: RegExp): string[] {
  const full = path.join(repoRoot, relative);
  if (isTestFile(relative)) return [];
  if (!statSync(full).isDirectory()) return extensions.test(relative) ? [relative] : [];
  return readdirSync(full).flatMap((entry) => sourceFiles(path.join(relative, entry), extensions));
}

function settingsRead(text: string): Set<string> {
  const names = new Set<string>();
  const patterns = [
    new RegExp(`["'\`](${NAME})["'\`]`, "g"),
    new RegExp(`\\benv\\??\\.(${NAME})\\b`, "g"),
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) if (FAMILY.test(match[1])) names.add(match[1]);
  }
  for (const match of text.matchAll(/\{([^{}]*)\}\s*=\s*(?:process\.)?env\b/g)) {
    for (const part of match[1].split(",")) {
      const name = part.trim().split(/[\s:=]/)[0];
      if (new RegExp(`^${NAME}$`).test(name) && FAMILY.test(name)) names.add(name);
    }
  }
  return names;
}

const compose = parse(readFileSync(path.join(repoRoot, "deploy/prod/compose.yaml"), "utf8")) as {
  services: Record<string, { environment?: Record<string, unknown> }>;
};

describe("settings the deployment passes to each service", () => {
  it("finds settings in every service's source (the scan is not empty)", () => {
    for (const [service, { roots, extensions }] of Object.entries(SERVICES)) {
      const files = roots.flatMap((root) => sourceFiles(root, extensions));
      expect(files.length, service).toBeGreaterThan(0);
    }
    const backend = new Set(
      SERVICES.backend.roots
        .flatMap((root) => sourceFiles(root, SERVICES.backend.extensions))
        .flatMap((file) => [...settingsRead(readFileSync(path.join(repoRoot, file), "utf8"))]),
    );
    expect(backend.has("RATE_LIMIT_GENERAL_MAX")).toBe(true);
    expect(backend.has("STORAGE_QUOTA_VERSION_MARGIN_PERCENT")).toBe(true);
    expect(backend.has("LITT_MCP_SERVER")).toBe(true);
  });

  it("reads names written as quoted strings and as env reads", () => {
    const found = settingsRead(
      `envInt("RATE_LIMIT_A_MAX", 1); env.STORAGE_QUOTA_B; process.env.DONNA_C; 'HTTP_MAX_CONNECTIONS'; "OTHER_NAME"; env.LITT_MCP_D ?? 1`,
    );
    expect([...found].sort()).toEqual([
      "DONNA_C",
      "HTTP_MAX_CONNECTIONS",
      "LITT_MCP_D",
      "RATE_LIMIT_A_MAX",
      "STORAGE_QUOTA_B",
    ]);
  });

  it("reads optional-chained env reads and destructuring of the environment", () => {
    const found = settingsRead(
      `process.env?.RATE_LIMIT_E_MAX; const { DONNA_F, STORAGE_QUOTA_G: g, HTTP_MAX_CONNECTIONS = 5, other } = process.env;`,
    );
    expect([...found].sort()).toEqual(["DONNA_F", "HTTP_MAX_CONNECTIONS", "RATE_LIMIT_E_MAX", "STORAGE_QUOTA_G"]);
  });

  it("the WhatsApp worker receives every setting the files its entry point reaches read (storage, Jev key, caps)", () => {
    const files = importClosure("backend/src/whatsapp.ts");
    expect(files.length).toBeGreaterThan(20);
    const read = new Set<string>();
    for (const file of files) for (const name of settingsRead(readFileSync(path.join(repoRoot, file), "utf8"))) read.add(name);
    for (const name of ["R2_ENDPOINT_URL", "R2_BUCKET_NAME", "TYPESAFE_API_KEY", "STORAGE_QUOTA_BYTES_PER_MEMBER"]) expect(read.has(name), name).toBe(true);
    const passed = new Set(Object.keys(compose.services["litt-whatsapp"]?.environment ?? {}));
    for (const [name, reason] of Object.entries(WORKER_IGNORED)) {
      expect(reason.trim().length, `reason for ${name}`).toBeGreaterThan(0);
      expect(passed.has(name), `${name} is ignored but compose passes it`).toBe(false);
    }
    expect([...read].filter((name) => !passed.has(name) && !(name in WORKER_IGNORED)).sort()).toEqual([]);
  });

  for (const [service, { roots, extensions }] of Object.entries(SERVICES)) {
    it(`${service} receives every setting its source reads`, () => {
      const read = new Set<string>();
      for (const file of roots.flatMap((root) => sourceFiles(root, extensions))) {
        for (const name of settingsRead(readFileSync(path.join(repoRoot, file), "utf8"))) read.add(name);
      }
      const passed = new Set(Object.keys(compose.services[service]?.environment ?? {}));
      const ignored = IGNORED[service];
      for (const [name, reason] of Object.entries(ignored)) {
        expect(reason.trim().length, `${service}: reason for ${name}`).toBeGreaterThan(0);
        expect(passed.has(name), `${service}: ${name} is ignored but compose passes it`).toBe(false);
      }
      const missing = [...read].filter((name) => !passed.has(name) && !(name in ignored)).sort();
      expect(missing).toEqual([]);
    });
  }
});
