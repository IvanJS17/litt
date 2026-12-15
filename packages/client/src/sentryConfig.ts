/**
 * What the web app and the Word add-in share about configuring LiTT's own
 * Sentry project, as plain functions: no SDK is imported here, so the
 * policy can be tested without one and the SDK only ever starts from the
 * application's own entry file.
 *
 * Reporting is OFF without a DSN: `sentryDsn` returns "" for a missing or
 * malformed value, and each entry file then never starts the SDK. No
 * destination is built in: the DSN of the deployment's project is supplied
 * by the build (browser, add-in) or the environment (Next server), from the
 * secret store, never from the repository.
 */

const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i;

/** A DSN as given, or "" when there is none or it is not an http(s) DSN with a key and a project id. */
export function sentryDsn(raw: string | undefined): string {
  const dsn = raw?.trim() ?? "";
  if (!dsn) return "";
  try {
    const url = new URL(dsn);
    const valid =
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username.length > 0 &&
      /\/\d+$/.test(url.pathname);
    return valid ? dsn : "";
  } catch {
    return "";
  }
}

/** An explicit name wins; otherwise a development build is "development" and the rest "production". */
export function sentryEnvironment(
  explicit: string | undefined,
  development: boolean,
): string {
  return explicit?.trim() || (development ? "development" : "production");
}

/** A number from 0 to 1; anything else is the fallback. */
export function parseSampleRate(
  raw: string | undefined,
  fallback: number,
): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : fallback;
}

/** Tracing: every trace in development, a tenth in production, unless configured. */
export function tracesSampleRate(
  raw: string | undefined,
  development: boolean,
): number {
  return parseSampleRate(raw, development ? 1 : 0.1);
}

/** The release is the commit the build embeds: lowercase hex, or none. */
export function sentryRelease(commit: string | undefined): string | undefined {
  const sha = commit?.trim() ?? "";
  return COMMIT_PATTERN.test(sha) ? sha.toLowerCase() : undefined;
}

/**
 * What the SDK may collect on its own: nothing about people, requests or
 * content. In SDK v11 this object replaces the old `sendDefaultPii` switch;
 * `userInfo: false` is its `false`. The transport boundary (./sentryPrivacy)
 * rebuilds every event regardless, so this is the first of two locks.
 */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [] as never[],
  urlQueryParams: false,
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
  stackFrameVariables: false,
  frameContextLines: 0,
};

/** The options every LiTT runtime starts the SDK with; the caller adds its integrations and scope tags. */
export function commonSentryOptions(input: {
  dsn: string;
  environment: string;
  commit: string | undefined;
  tracesSampleRate: string | undefined;
  development: boolean;
}) {
  const release = sentryRelease(input.commit);
  return {
    dsn: input.dsn,
    environment: input.environment,
    ...(release ? { release } : {}),
    tracesSampleRate: tracesSampleRate(input.tracesSampleRate, input.development),
    attachStacktrace: true,
    dataCollection: SENTRY_DATA_COLLECTION,
  };
}
