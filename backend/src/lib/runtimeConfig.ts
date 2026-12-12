import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import { extractionIsolated, extractionLauncher, extractionReaderUser } from "./extraction/limits";
import { readerSwitchProblem } from "./extraction/readerUser";
import { trimChars } from "./modelJsonFence";
import { OCR_PAGE_MAX_BYTES, OCR_READING_MAX_BYTES, OCR_READING_MAX_PAGES } from "./ocr/pages";

function required(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return "";
}

/**
 * The one reader of a number written in a setting: a whole number in plain
 * digits (spaces around it are ignored; no sign, separator, exponent, decimal
 * point or leading zero; at most 15 digits), or null. `10,000` and `10k` are
 * not numbers here, never 10.
 */
export function wholeNumber(raw: string | undefined): number | null {
  const text = raw?.trim();
  if (!text || !/^(?:0|[1-9][0-9]{0,14})$/.test(text)) return null;
  return Number(text);
}

const reportedSettings = new Set<string>();

// One line per setting name for the life of the process, with the name and
// never the value (it may be a pasted secret).
function reportSetting(name: string, consequence: string): void {
  if (reportedSettings.has(name)) return;
  reportedSettings.add(name);
  console.warn(`[config] ${name} ${consequence}`, { setting: name });
}

/**
 * A whole-number setting read from `env[name]`: a plain whole number from
 * `min` (1 unless said) up is taken; a larger one than `max` is `max`; unset or
 * empty is `fallback`; anything else is `fallback` and one warning line.
 */
export function settingInt(
  name: string,
  fallback: number,
  env: NodeJS.ProcessEnv = process.env,
  range: { min?: number; max?: number } = {},
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = wholeNumber(raw);
  if (value === null || value < (range.min ?? 1)) {
    reportSetting(name, "is not a whole number in range: its default is used");
    return fallback;
  }
  if (range.max !== undefined && value > range.max) {
    reportSetting(name, "is above its ceiling: the ceiling is used");
    return range.max;
  }
  return value;
}

export function envInt(
  name: string,
  fallback: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  return settingInt(name, fallback, env);
}

/**
 * What a scan reading may store: bytes of UTF-8 text in one page and in the whole reading,
 * and the number of pages. Plain whole numbers inside a fixed range (page bytes 1,000 to
 * 2,000,000; reading bytes 100,000 to 32,000,000; pages 1 to 100,000); anything else uses
 * the default, so a setting cannot switch a bound off.
 */
export function scanReadingStoreLimits(env: NodeJS.ProcessEnv = process.env): { pageBytes: number; readingBytes: number; readingPages: number } {
  const whole = (name: string, fallback: number, min: number, max: number) => {
    const raw = env[name];
    const value = raw !== undefined && /^[1-9][0-9]*$/.test(raw) ? Number(raw) : NaN;
    return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
  };
  return {
    pageBytes: whole("OCR_PAGE_MAX_BYTES", OCR_PAGE_MAX_BYTES, 1_000, 2_000_000),
    readingBytes: whole("OCR_READING_MAX_BYTES", OCR_READING_MAX_BYTES, 100_000, 32_000_000),
    readingPages: whole("OCR_READING_MAX_PAGES", OCR_READING_MAX_PAGES, 1, 100_000),
  };
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

// The hourly session ceiling is passed straight into a PostgreSQL integer
// argument, so an oversized override would turn every session create into a
// numeric-overflow failure rather than a looser limit.
const MAX_UPLOAD_SESSIONS_PER_HOUR = 1_000_000;

export function uploadSessionRateLimitConfiguration(
  env: NodeJS.ProcessEnv = process.env,
) {
  return {
    mutationWindowMinutes: envInt(
      "RATE_LIMIT_UPLOAD_SESSION_MUTATION_WINDOW_MINUTES",
      15,
      env,
    ),
    mutationMax: envInt("RATE_LIMIT_UPLOAD_SESSION_MUTATION_MAX", 300, env),
    pollingWindowMinutes: envInt(
      "RATE_LIMIT_UPLOAD_SESSION_POLL_WINDOW_MINUTES",
      15,
      env,
    ),
    pollingMax: envInt("RATE_LIMIT_UPLOAD_SESSION_POLL_MAX", 3_000, env),
    sessionCreationMaxPerHour: clamp(
      envInt("RATE_LIMIT_UPLOAD_SESSION_CREATE_MAX_PER_HOUR", 50, env),
      1,
      MAX_UPLOAD_SESSIONS_PER_HOUR,
    ),
  };
}

const GIBIBYTE = 1024 ** 3;

/**
 * The storage quota: bytes a firm may keep for each member who has accepted
 * (shared by the whole firm), bytes of one person's personal space, and the
 * margin (a percentage of the limit, 0-100) a new version of an existing
 * document may go over it. A value that is not a whole positive number (the
 * margin: a whole number from 0 to 100) uses the default, never "no limit".
 */
export function storageQuotaConfiguration(
  env: NodeJS.ProcessEnv = process.env,
) {
  const bytes = (name: string, fallback: number) => {
    const value = wholeNumber(env[name]);
    return value !== null && value > 0 ? value : fallback;
  };
  const margin = wholeNumber(env.STORAGE_QUOTA_VERSION_MARGIN_PERCENT);
  return {
    bytesPerMember: bytes("STORAGE_QUOTA_BYTES_PER_MEMBER", 10 * GIBIBYTE),
    personalBytes: bytes("STORAGE_QUOTA_PERSONAL_BYTES", 2 * GIBIBYTE),
    versionMarginPercent: margin !== null && margin <= 100 ? margin : 10,
  };
}

export function uploadProcessingConfiguration(
  env: NodeJS.ProcessEnv = process.env,
) {
  const concurrency = Math.min(
    envInt("UPLOAD_PROCESSING_CONCURRENCY", 8, env),
    64,
  );
  return {
    concurrency,
    maxRunningPerUser: Math.min(
      envInt("UPLOAD_PROCESSING_MAX_RUNNING_PER_USER", 2, env),
      concurrency,
    ),
  };
}

/**
 * Hard deadline for one LibreOffice conversion. A wedged `soffice` child would
 * otherwise hold its worker slot for the life of the process.
 */
export function uploadConversionTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return clamp(
    envInt("UPLOAD_CONVERT_TIMEOUT_MS", 120_000, env),
    10_000,
    600_000,
  );
}

/**
 * Wall-clock budget for one upload job. Past this point the worker stops
 * renewing its lease so another worker can steal and retry the job.
 */
export function uploadJobWallClockMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return clamp(
    envInt("UPLOAD_JOB_WALL_CLOCK_MS", 15 * 60_000, env),
    60_000,
    60 * 60_000,
  );
}

/**
 * Deadlines for one server-owned SSE run (chat, project chat, Word chat,
 * tabular generation). `idleMs` aborts a run that has produced no output for
 * that long (a hung provider or tool). Model progress and data frames re-arm
 * it, but transport keep-alives do not. `maxMs` is a wall-clock
 * backstop for a run that never stops emitting.
 */
export function streamRunDeadlines(env: NodeJS.ProcessEnv = process.env): {
  idleMs: number;
  maxMs: number;
} {
  return {
    idleMs: clamp(
      envInt("STREAM_IDLE_TIMEOUT_MS", 5 * 60_000, env),
      30_000,
      60 * 60_000,
    ),
    maxMs: clamp(
      envInt("STREAM_MAX_LIFETIME_MS", 4 * 60 * 60_000, env),
      60_000,
      24 * 60 * 60_000,
    ),
  };
}

/**
 * Silence limits applied to each raw provider response by providerDeadlines.
 * `firstChunkMs` includes waiting for headers and the first output of a step.
 * `chunkMs` bounds gaps after text, reasoning, tool input or a tool call.
 * Provider clocks end with the provider step, excluding local tool execution;
 * `streamRunDeadlines` stays as the run-level backstop.
 */
export function streamChunkTimeouts(env: NodeJS.ProcessEnv = process.env): {
  firstChunkMs: number;
  chunkMs: number;
} {
  return {
    firstChunkMs: clamp(
      envInt("STREAM_FIRST_CHUNK_TIMEOUT_MS", 2 * 60_000, env),
      10_000,
      30 * 60_000,
    ),
    chunkMs: clamp(
      envInt("STREAM_CHUNK_TIMEOUT_MS", 60_000, env),
      5_000,
      30 * 60_000,
    ),
  };
}

const PROVIDER_DATA_RETENTION_VALUES = ["deny", "allow"] as const;

/**
 * LLM_PROVIDER_DATA_RETENTION. "deny" (the default) asks every model provider
 * that takes a per-request setting not to keep or train on prompts; "allow"
 * sends none of those settings. Anything but "allow" denies, so a typo can
 * only err on the private side (and validateRuntimeConfiguration rejects it).
 */
export function providerDataRetentionAllowed(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.LLM_PROVIDER_DATA_RETENTION?.trim().toLowerCase() === "allow";
}

function parsedUrl(value: string, name: string, errors: string[]): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      errors.push(`${name} must use http or https`);
      return null;
    }
    return url;
  } catch {
    errors.push(`${name} must be an absolute URL`);
    return null;
  }
}

function requireHttps(url: URL | null, name: string, errors: string[]) {
  if (url && url.protocol !== "https:") {
    errors.push(`${name} must use https in production`);
  }
}

export function supabaseSessionConfiguration(
  env: NodeJS.ProcessEnv = process.env,
) {
  return {
    url: required(env, ["SUPABASE_URL"]),
    key: required(env, ["SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY"]),
  };
}

export function configuredApiPublicUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return trimChars(required(env, ["API_PUBLIC_URL"]), "", "/", Infinity);
}

export function authHandoffEncryptionSecret(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const secret = env.AUTH_HANDOFF_ENCRYPTION_SECRET?.trim() ?? "";
  if (secret.length < 32) {
    throw new Error(
      "AUTH_HANDOFF_ENCRYPTION_SECRET must contain at least 32 characters",
    );
  }
  return secret;
}

const FULL_COMMIT = /^[0-9a-f]{40}$/;

/**
 * The full commit SHA this build was made from (`GIT_SHA`, baked into the
 * image by backend/Dockerfile), or null. AGPL-3.0 §13: /health reports it so
 * the source a deployment offers can be checked against the running server.
 */
export function sourceCommit(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const value = env.GIT_SHA?.trim() ?? "";
  return FULL_COMMIT.test(value) ? value : null;
}

const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/**
 * Why browsers on the deployment's public origin cannot PUT to the storage
 * URLs this backend signs, or [] when nothing is visibly wrong. Uploads go
 * straight from the browser to `R2_PUBLIC_ENDPOINT_URL` (falling back to
 * `R2_ENDPOINT_URL`), so a value only this server can reach fails every
 * upload with a bare "Failed to fetch" and nothing at boot says why
 * (MIKE-FRONTEND-28, 3D, 2Z). A warning, not a boot failure: a reverse
 * proxy may legitimately make an unusual value work.
 *
 * Checked only when FRONTEND_URL is a real host; a loopback front end
 * (local development) has no such problem.
 */
export function storagePublicEndpointWarnings(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const frontendRaw = env.FRONTEND_URL?.trim();
  const endpointRaw =
    env.R2_PUBLIC_ENDPOINT_URL?.trim() || env.R2_ENDPOINT_URL?.trim();
  if (!frontendRaw || !endpointRaw) return [];
  let frontend: URL;
  let endpoint: URL;
  try {
    frontend = new URL(frontendRaw);
    endpoint = new URL(endpointRaw);
  } catch {
    return [];
  }
  if (LOOPBACK_HOST.test(frontend.hostname)) return [];
  const name = env.R2_PUBLIC_ENDPOINT_URL?.trim()
    ? "R2_PUBLIC_ENDPOINT_URL"
    : "R2_ENDPOINT_URL";
  if (LOOPBACK_HOST.test(endpoint.hostname)) {
    return [
      `${name} points at loopback while FRONTEND_URL does not: browsers will try to upload to their own machine. Set R2_PUBLIC_ENDPOINT_URL to the storage URL browsers can reach (docs/deployment.md).`,
    ];
  }
  // A bare single-label host (`storage`, `minio`) is a container/service
  // name that resolves only inside the server's network.
  if (!endpoint.hostname.includes(".") && !endpoint.hostname.startsWith("[")) {
    return [
      `${name} is an internal service name that browsers cannot resolve. Set R2_PUBLIC_ENDPOINT_URL to the storage URL browsers can reach (docs/deployment.md).`,
    ];
  }
  if (frontend.protocol === "https:" && endpoint.protocol === "http:") {
    return [
      `${name} uses http under an https FRONTEND_URL: browsers block the upload as mixed content. Serve storage over https (docs/deployment.md).`,
    ];
  }
  return [];
}

/**
 * Why the isolated document parser cannot be launched, or [] when it can. On
 * Linux it runs through prlimit; an image without util-linux otherwise boots
 * cleanly and then fails every extraction and DOCX upload with a bare ENOENT
 * (MIKE-BACKEND-EC, EE). A warning, not a boot failure: a deployment that
 * never processes documents still works.
 */
export function extractionLauncherWarnings(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (!extractionIsolated(env)) return [];
  const warnings: string[] = [];
  const launcher = extractionLauncher(platform);
  if (launcher && !onPath(launcher, env.PATH)) {
    warnings.push(
      `${launcher} was not found on PATH: text extraction and DOCX uploads will fail. Install util-linux (the official backend image includes it; docs/deployment.md). Extraction recovers without a restart once it is on PATH.`,
    );
  }
  const problem = readerUserProblem(env, platform);
  if (problem) {
    warnings.push(
      `The document parser runs as the same user as the API (${problem}). Production refuses to start this way; the official backend image sets it up (docs/deployment.md).`,
    );
  }
  return warnings;
}

/**
 * The one start-up check of the document readers' user, shared by the API and
 * the stand-alone worker: in production (and only there) the readers must be
 * able to run as an unprivileged user that is not the process's own, as the
 * switched process itself reports it (user and group ids and supplementary
 * groups: readerIdentity in extraction/readerUser.ts). Returns
 * the refusal, or null. Only Linux has the launcher for it; elsewhere
 * production is not a target.
 */
export function readerUserProductionProblem(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  // Switching the parser's isolation off runs uploaded-file parsing inside
  // this process: production never does (AGENTS.md, safety rule 5). Checked on
  // every platform; development and tests may still turn it off.
  if (env.NODE_ENV === "production" && !extractionIsolated(env)) {
    return "EXTRACTION_ISOLATION=off is not allowed in production: uploaded files must be parsed outside this process, with limits. Remove EXTRACTION_ISOLATION (or set it to on); for a local run set NODE_ENV=development.";
  }
  if (env.NODE_ENV !== "production" || platform !== "linux") return null;
  const problem = readerUserProblem(env, platform);
  if (problem) return `The document parser must run as its own unprivileged user in production: ${problem}`;
  return null;
}

/** The stand-alone worker's start-up form of the same check: throws what the API's start-up would refuse with. */
export function assertReaderUserForProduction(env: NodeJS.ProcessEnv = process.env): void {
  const problem = readerUserProductionProblem(env);
  if (!problem) return;
  throw Object.assign(new Error(`Backend authentication configuration is invalid:\n- ${problem}`), {
    code: "configuration_invalid",
    configurationFields: [problem.startsWith("EXTRACTION_ISOLATION") ? "EXTRACTION_ISOLATION" : "EXTRACTION_READER_USER"],
  });
}

/** Why the document parser cannot run as its own unprivileged user, or null when it can. */
function readerUserProblem(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const user = extractionReaderUser(env, platform);
  if (!user) {
    return platform === "linux"
      ? "EXTRACTION_READER_USER is not set to the name of an unprivileged user"
      : "only Linux runs the parser as another user";
  }
  return readerSwitchProblem(user, env);
}

// Resolved the way spawn() will (no shell); empty entries are skipped rather
// than read as the working directory.
function onPath(name: string, pathValue = ""): boolean {
  return pathValue.split(path.delimiter).some((dir) => {
    if (!dir) return false;
    try {
      const file = path.join(dir, name);
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

// Every Supabase demo key is a JWT with `iss: "supabase-demo"`, signed with
// the demo secret published in Supabase's own docs.
function isSupabaseDemoKey(value: string | undefined): boolean {
  const payload = value?.trim().split(".")[1];
  if (!payload) return false;
  try {
    return (
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))?.iss ===
      "supabase-demo"
    );
  } catch {
    return false;
  }
}

/**
 * Fail before the HTTP listener starts when the authentication boundary is not
 * usable. This deliberately lives outside app.ts so unit tests can import the
 * Express app without supplying production credentials.
 */
export function validateRuntimeConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): void {
  const errors: string[] = [];
  const session = supabaseSessionConfiguration(env);

  if (!session.url) errors.push("SUPABASE_URL is required");
  if (!session.key) {
    errors.push("SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) is required");
  }
  if (!env.SUPABASE_SECRET_KEY?.trim()) {
    errors.push("SUPABASE_SECRET_KEY is required");
  }

  if (session.url) parsedUrl(session.url, "SUPABASE_URL", errors);

  // The .env.example templates contain placeholder values that satisfy a
  // non-emptiness check. A deployment that copies the template verbatim then
  // runs with publicly known secrets: DOWNLOAD_SIGNING_SECRET signs download
  // and blob capability tokens, and USER_API_KEYS_ENCRYPTION_SECRET derives
  // the AES-256-GCM key that protects user-supplied provider API keys at
  // rest. Reject the exact placeholders and anything too short to be a real
  // secret. Production also requires a value before serving requests.
  const secretChecks: Array<[string, string]> = [
    ["DOWNLOAD_SIGNING_SECRET", "replace-with-a-random-32-byte-hex-string"],
    ["USER_API_KEYS_ENCRYPTION_SECRET", "your-long-random-secret"],
  ];
  for (const [name, placeholder] of secretChecks) {
    const rawValue = env[name];
    if (!rawValue) {
      // Unset, the consumer fails closed on first use (no fallback key, no
      // plaintext); a hosted deployment must not boot into that state.
      if (env.NODE_ENV === "production") {
        errors.push(
          `${name} is required in production; generate a unique value (openssl rand -hex 32)`,
        );
      }
      continue;
    }
    // Consumers use the raw value, so whitespace-only values are configured
    // secrets, not the absent/empty values they reject on first use.
    const value = rawValue.trim();
    if (value === placeholder) {
      errors.push(
        `${name} is still set to the .env.example placeholder; generate a unique value (openssl rand -hex 32)`,
      );
    } else if (value.length < 32) {
      errors.push(`${name} must contain at least 32 characters`);
    }
  }

  if (env.AUTH_HANDOFF_ENCRYPTION_SECRET?.trim()) {
    if (env.AUTH_HANDOFF_ENCRYPTION_SECRET.trim().length < 32) {
      errors.push(
        "AUTH_HANDOFF_ENCRYPTION_SECRET must contain at least 32 characters",
      );
    }
  } else if (env.WORD_ADDIN_URL?.trim()) {
    errors.push(
      "AUTH_HANDOFF_ENCRYPTION_SECRET is required when WORD_ADDIN_URL is set",
    );
  }

  if (env.NODE_ENV === "production") {
    // The anon and service_role JWTs shipped with `supabase start` and the
    // local compose file are signed with a published secret: a server that
    // accepts them accepts tokens anyone can mint.
    const supabaseKeyNames = [
      "SUPABASE_SECRET_KEY",
      env.SUPABASE_PUBLISHABLE_KEY?.trim()
        ? "SUPABASE_PUBLISHABLE_KEY"
        : "SUPABASE_ANON_KEY",
    ];
    for (const name of supabaseKeyNames) {
      if (isSupabaseDemoKey(env[name])) {
        errors.push(
          `${name} is a published Supabase demo key; use your Supabase project's own keys in production (for a local run, set NODE_ENV=development)`,
        );
      }
    }
  }

  const retention = env.LLM_PROVIDER_DATA_RETENTION?.trim().toLowerCase();
  if (
    retention &&
    !(PROVIDER_DATA_RETENTION_VALUES as readonly string[]).includes(retention)
  ) {
    errors.push(
      'LLM_PROVIDER_DATA_RETENTION must be "deny" (the default) or "allow"',
    );
  }

  errors.push(...httpServerSettingProblems(env));

  const errorsBeforeProductionChecks = errors.length;
  if (env.NODE_ENV === "production") {
    const frontend = env.FRONTEND_URL?.trim();
    if (!frontend) {
      errors.push("FRONTEND_URL is required in production");
    } else {
      requireHttps(
        parsedUrl(frontend, "FRONTEND_URL", errors),
        "FRONTEND_URL",
        errors,
      );
    }

    const publicApi = configuredApiPublicUrl(env);
    if (!publicApi) {
      errors.push("API_PUBLIC_URL is required in production");
    } else {
      requireHttps(
        parsedUrl(publicApi, "API_PUBLIC_URL", errors),
        "API_PUBLIC_URL",
        errors,
      );
    }

    if (!sourceCommit(env)) {
      errors.push(
        "GIT_SHA (the full commit SHA of the build) is required in production",
      );
    }

    // The readers of uploaded files run as an unprivileged user of their own,
    // so they cannot read this process's environment (docs/deployment.md).
    const readerProblem = readerUserProductionProblem(env);
    if (readerProblem) errors.push(readerProblem);

    const wordAddin = env.WORD_ADDIN_URL?.trim();
    if (wordAddin) {
      requireHttps(
        parsedUrl(wordAddin, "WORD_ADDIN_URL", errors),
        "WORD_ADDIN_URL",
        errors,
      );
    }
  }

  if (errors.length > 0) {
    // The backend image sets NODE_ENV=production so that a real deployment
    // can never boot with insecure cookies by omission. Someone who runs that
    // image outside docker compose on their own machine hits these public-URL rules
    // first, so say which switch they are actually looking for.
    const hint =
      errors.length > errorsBeforeProductionChecks
        ? "\n\nNODE_ENV=production requires the public https URLs above " +
          "(FRONTEND_URL, API_PUBLIC_URL, and WORD_ADDIN_URL when set) " +
          "and the GIT_SHA the image was built with. " +
          "For a local run over http, set NODE_ENV=development instead; " +
          "docker compose does this by default. See docs/deployment.md."
        : "";
    throw Object.assign(
      new Error(
        `Backend authentication configuration is invalid:\n- ${errors.join("\n- ")}${hint}`,
      ),
      {
        code: "configuration_invalid",
        // Field names only: never configuration values or validation prose.
        configurationFields: [
          ...new Set(
            errors.map((issue) => issue.match(/^[A-Z_]+/)?.[0]).filter(Boolean),
          ),
        ],
      },
    );
  }
}

export interface HttpServerLimits {
  headersTimeoutMs: number;
  requestTimeoutMs: number;
  keepAliveTimeoutMs: number;
  maxConnections: number;
}

/**
 * The HTTP server's own limits. The header and request timeouts are Node 22's
 * defaults, written down so a runtime change cannot move them. The request
 * timeout covers receiving the request, not the answer streamed back, so a long
 * chat stream is not cut by it. The web application reaches this server with
 * `fetch`, which follows the keep-alive hint the server sends, so it never
 * reuses a connection this server is closing; the 125 s default matches the
 * add-in host (word-addin/server.mjs), which the proxy reaches directly and
 * which must outlast the proxy's two minutes of idle upstream connection.
 * The connection cap is far
 * above what one instance serves and only stops a runaway count.
 */
export function httpServerLimits(
  env: NodeJS.ProcessEnv = process.env,
): HttpServerLimits {
  return {
    headersTimeoutMs: settingInt("HTTP_HEADERS_TIMEOUT_MS", 60_000, env),
    requestTimeoutMs: settingInt("HTTP_REQUEST_TIMEOUT_MS", 300_000, env),
    keepAliveTimeoutMs: settingInt("HTTP_KEEP_ALIVE_TIMEOUT_MS", 125_000, env),
    maxConnections: settingInt("HTTP_MAX_CONNECTIONS", 10_000, env),
  };
}

// The longest time a Node timer holds; a longer one silently becomes 1 ms.
const MAX_TIMER_MS = 2_147_483_647;

const HTTP_SERVER_SETTINGS = [
  "HTTP_HEADERS_TIMEOUT_MS",
  "HTTP_REQUEST_TIMEOUT_MS",
  "HTTP_KEEP_ALIVE_TIMEOUT_MS",
  "HTTP_MAX_CONNECTIONS",
] as const;

function httpServerSettingProblems(env: NodeJS.ProcessEnv): string[] {
  const errors: string[] = [];
  for (const name of HTTP_SERVER_SETTINGS) {
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") continue;
    const value = wholeNumber(raw);
    if (value === null || value < 1 || value > MAX_TIMER_MS) {
      errors.push(
        `${name} must be a whole number above zero and at most ${MAX_TIMER_MS}`,
      );
    }
  }
  if (errors.length === 0) {
    const limits = httpServerLimits(env);
    if (limits.requestTimeoutMs < limits.headersTimeoutMs) {
      errors.push(
        "HTTP_REQUEST_TIMEOUT_MS must not be shorter than HTTP_HEADERS_TIMEOUT_MS",
      );
    }
  }
  return errors;
}
