// Error reporting to LiTT's own Sentry project, for every backend runtime: the
// API process, the in-process worker thread, the standalone worker process and
// one-shot jobs. Adapted from upstream's integration, with these rules:
//
//   1. OFF WITHOUT A DSN. With no SENTRY_DSN nothing is initialised and
//      nothing is sent. There is no default destination: the DSN is the
//      deployment's own project, kept in the secret store, never in the repo.
//      Test processes stay off unless SENTRY_ALLOW_IN_TESTS=true.
//   2. NO CONTENT, NO CREDENTIALS, NO PEOPLE. Request bodies, cookies,
//      headers, query strings, user data, document names and text are never
//      collected (`dataCollection` all off: in SDK v11 it replaces the old
//      `sendDefaultPii` switch, and `userInfo: false` is its `false`) and the
//      transport boundary (./sentryPrivacy.ts) rebuilds every event from the
//      same allowlist as the `[report]` log line (./diagnostics.ts), so even
//      a field the SDK adds later cannot leave. No Session Replay, no
//      profiling, no structured logs or metrics.
//   3. ONE EVENT PER FAILURE. Events come from reportError() (./report.ts) at
//      the ownership boundaries, after the same sanitization as the log line.
//      The SDK's own uncaught-exception and unhandled-rejection handlers are
//      left out: the process lifecycle (lib/processLifecycle.ts) already
//      reports those as fatal and decides the exit, and a DSN must not change
//      how the process behaves.

import * as Sentry from "@sentry/node";
import { diagnosticErrorTags } from "./diagnostics";
import { isReported } from "./reported";
import {
  privacyBoundaryIntegration,
  restoreDomExceptionType,
  retainExceptionTypes,
} from "./sentryPrivacy";
import {
  DEFAULT_EVENTS_PER_DAY,
  DEFAULT_REPEAT_EVENTS_PER_DAY,
  eventBudget,
  parseLimit,
} from "./sentryVolume";

export type SentryRole = "api" | "worker" | "worker-thread" | "job";

/**
 * Default integrations that LiTT does not use. The first two are the SDK's own
 * crash handlers, replaced by lib/processLifecycle.ts. The next group gathers
 * what the privacy boundary would drop anyway (source lines, local variables,
 * the module list, release-health sessions, console breadcrumbs): not
 * collecting it also saves the work.
 */
const LEFT_OUT_INTEGRATIONS = new Set([
  "OnUncaughtException",
  "OnUnhandledRejection",
  "ContextLines",
  "LocalVariablesAsync",
  "LocalVariables",
  "Modules",
  "ProcessSession",
  "Console",
  // Taps each model call's stream; nothing it records may leave and it has
  // locked a stream the caller still reads.
  "VercelAI",
]);

const STAGE_CATEGORY = "litt.stage";
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i;

let initialized = false;

/** The commit the build embeds (GIT_SHA), lowercase; "" when absent or malformed. */
export function releaseFromEnv(env: NodeJS.ProcessEnv): string {
  const sha = (env.GIT_SHA ?? "").trim();
  return COMMIT_PATTERN.test(sha) ? sha.toLowerCase() : "";
}

function validDsn(dsn: string): boolean {
  try {
    const url = new URL(dsn);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username.length > 0 &&
      /\/\d+$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function parseRate(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : fallback;
}

export type SentryConfiguration = {
  enabled: boolean;
  /** Why it is off, as fixed text for the boot log. */
  reason: "enabled" | "no-dsn" | "invalid-dsn" | "test-process";
  dsn: string;
  environment: string;
  release: string;
  /** 1.0 in development, 0.1 in production; SENTRY_TRACES_SAMPLE_RATE overrides. */
  tracesSampleRate: number;
  development: boolean;
  repeatEventsPerDay: number;
  eventsPerDay: number;
};

export function sentryConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): SentryConfiguration {
  const dsn = env.SENTRY_DSN?.trim() ?? "";
  const development = env.NODE_ENV !== "production";
  const isTestProcess =
    env.NODE_ENV === "test" || env.VITEST === "true" || env.VITEST === "1";
  const reason: SentryConfiguration["reason"] = !dsn
    ? "no-dsn"
    : !validDsn(dsn)
      ? "invalid-dsn"
      : isTestProcess && env.SENTRY_ALLOW_IN_TESTS !== "true"
        ? "test-process"
        : "enabled";
  return {
    enabled: reason === "enabled",
    reason,
    dsn,
    environment:
      env.SENTRY_ENVIRONMENT?.trim() ||
      (development ? "development" : "production"),
    release: releaseFromEnv(env),
    tracesSampleRate: parseRate(
      env.SENTRY_TRACES_SAMPLE_RATE,
      development ? 1 : 0.1,
    ),
    development,
    repeatEventsPerDay: parseLimit(
      env.SENTRY_MAX_REPEAT_EVENTS_PER_DAY,
      DEFAULT_REPEAT_EVENTS_PER_DAY,
    ),
    eventsPerDay: parseLimit(
      env.SENTRY_MAX_EVENTS_PER_DAY,
      DEFAULT_EVENTS_PER_DAY,
    ),
  };
}

/** True once init() ran with a DSN in this process (or thread). */
export function isSentryEnabled(): boolean {
  return initialized;
}

/**
 * Before the event is built: a duplicate of an explicit report is dropped, and
 * the original error's fixed technical codes and class names are read here,
 * where the Error object is still available. Exported for tests.
 */
export function prepareEvent(
  event: Sentry.ErrorEvent,
  hint: Sentry.EventHint,
): Sentry.ErrorEvent | null {
  const original = hint.originalException;
  const mechanism = event.exception?.values?.[0]?.mechanism;
  if (mechanism?.handled === false && isReported(original)) return null;
  restoreDomExceptionType(event, original);
  event.tags = {
    ...event.tags,
    ...diagnosticErrorTags(original),
    capture_source: event.exception?.values?.length ? "exception" : "message",
  };
  retainExceptionTypes(event.exception?.values, [original]);
  return event;
}

type IntegrationList = Extract<Sentry.NodeOptions["integrations"], unknown[]>;

/**
 * Initialise Sentry for this process. Safe to call more than once; returns
 * whether reporting is active. MUST run before Express/HTTP modules load so
 * the request instrumentation can hook them: see src/instrument.ts.
 */
export function initSentry(
  role: SentryRole,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (initialized) return true;
  const config = sentryConfiguration(env);
  if (!config.enabled) {
    if (config.reason !== "no-dsn" && env.NODE_ENV !== "test") {
      console.warn(`[sentry] disabled for ${role} (${config.reason})`);
    }
    return false;
  }

  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    ...(config.release ? { release: config.release } : {}),
    tracesSampleRate: config.tracesSampleRate,
    attachStacktrace: true,
    includeLocalVariables: false,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    integrations: (defaults: IntegrationList) => [
      ...defaults.filter(
        ({ name }) => !LEFT_OUT_INTEGRATIONS.has(name) && !/replay|profil/i.test(name),
      ),
      privacyBoundaryIntegration({
        acceptEvent: eventBudget({
          repeatEventsPerDay: config.repeatEventsPerDay,
          eventsPerDay: config.eventsPerDay,
        }),
      }),
    ],
    initialScope: {
      tags: {
        service: "litt-backend",
        role,
        build_mode: config.development ? "development" : "production",
        diagnostics_version: "2",
      },
    },
    beforeSend: prepareEvent,
  });
  initialized = true;
  console.log(
    `[sentry] enabled for ${role} (environment ${config.environment}` +
      `${config.release ? `, release ${config.release}` : ""})`,
  );
  return true;
}

/**
 * Send one report: the same sanitized fields that went to the `[report]` log
 * line (level, allowlisted tags, stage trail). The error itself is only read
 * for its class and fixed codes by the privacy boundary; its text is never
 * sent. Returns the Sentry event id, or null when reporting is off.
 */
export function captureReport(
  error: unknown | undefined,
  fields: Record<string, unknown>,
  message?: string,
): string | null {
  if (!initialized) return null;
  const { level, stages, ...tags } = fields;
  return Sentry.withScope((scope) => {
    if (level === "fatal" || level === "error" || level === "warning") {
      scope.setLevel(level);
    }
    for (const [key, value] of Object.entries(tags)) {
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        scope.setTag(key, value);
      }
    }
    if (Array.isArray(stages)) {
      for (const stage of stages) {
        if (typeof stage === "string") {
          scope.addBreadcrumb({ category: STAGE_CATEGORY, message: stage, level: "info" });
        }
      }
    }
    if (error === undefined) {
      return Sentry.captureMessage(message ?? "report", scope.getScopeData().level ?? "error");
    }
    return Sentry.captureException(
      error instanceof Error
        ? error
        : new Error("A non-Error value was reported", { cause: error }),
    );
  });
}

/** Flush queued events before a process exits (one-shot jobs, crashes). */
export async function flushSentry(timeoutMs = 2_000): Promise<void> {
  if (!initialized) return;
  try {
    await Sentry.flush(timeoutMs);
  } catch {
    // Exiting anyway; a lost event is better than a hung process.
  }
}

/**
 * Test seam: forget init state between unit tests. A test that starts the SDK
 * itself (real client, fake transport) passes `initialized: true` so that
 * captureReport treats that client as ours.
 */
export function resetSentryForTests(options: { initialized?: boolean } = {}): void {
  initialized = options.initialized ?? false;
}
