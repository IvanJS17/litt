import * as Sentry from "@sentry/react";
import {
  BACKEND_REPORTING_OWNER,
  DEFAULT_EVENTS_PER_DAY,
  DEFAULT_REPEAT_EVENTS_PER_DAY,
  commonSentryOptions,
  diagnosticErrorTags,
  diagnosticRoute,
  diagnosticTags,
  eventBudget,
  privacyBoundaryIntegration,
  restoreDomExceptionType,
  retainExceptionTypes,
  sentryDsn,
  sentryEnvironment,
} from "@mike/client";
/**
 * Failure reporting for the Word add-in, with the same policy as the web app
 * (frontend/src/app/lib/errorReporting.ts): reports go to LiTT's own Sentry
 * project and ONLY when the bundle was built with a DSN
 * (REACT_APP_SENTRY_DSN). Without one the SDK is never started, and every
 * helper below just marks the failure as handled (so `notify` does not treat
 * it twice) and returns null. A report carries labels the call site wrote
 * (operation, Office step), fixed Office and technical codes and ids, through
 * the allowlist in `@mike/client`: never a message, a document name or text, a
 * request body, a cookie or a person. The pane's content-security policy
 * (word-addin/server.mjs) lets it reach only the DSN's own origin.
 *
 * The add-in adds one thing the web app does not have: the Office host. A bug
 * that only reproduces in Word on Mac or Word on the web is invisible without
 * those tags, so they are attached as soon as Office.js reports them.
 */

export type ReportLevel = "fatal" | "error" | "warning";

/** Static operation label authored at the call site; no registration required. */
export type AddinOperation = string;

export type ReportContext = {
  tags?: Record<string, string | number | boolean | null | undefined>;
  extra?: Record<string, unknown>;
  level?: ReportLevel;
  fingerprint?: string[];
};

// Reporting callers and the SDK's automatic capture share one registry.
const reported = new WeakSet<object>();

function markReported(error: unknown): void {
  if (error && typeof error === "object") reported.add(error);
}

/** True when `error` already went through one of the report helpers. */
export function isReported(error: unknown): boolean {
  return !!error && typeof error === "object" && reported.has(error);
}

function applyContext(scope: Sentry.Scope, context: ReportContext): void {
  if (context.level) scope.setLevel(context.level);
  for (const [key, value] of Object.entries(diagnosticTags(context.tags))) {
    if (value !== undefined && value !== null) {
      scope.setTag(key, value as string | number | boolean);
    }
  }
}

/** Report a failure. Call it BEFORE any accompanying console.error. */
export function reportError(
  error: unknown,
  context: ReportContext = {},
): string | null {
  markReported(error);
  if (!Sentry.isEnabled()) return null;
  return Sentry.withScope((scope) => {
    applyContext(scope, context);
    return Sentry.captureException(error);
  });
}

/** An Office.js failure while reading, anchoring, resolving or revealing an edit. */
export function reportWordFailure(
  error: unknown,
  context: {
    stage?: string;
    operation?: AddinOperation;
    level?: ReportLevel;
    extra?: Record<string, unknown>;
  },
): string | null {
  return reportError(error, {
    level: context.level ?? "warning",
    tags: {
      component: "word-addin",
      operation: context.operation,
      stage: context.stage,
      // Office.js errors carry a fixed code (ItemNotFound, InvalidArgument…).
      office_code: (error as { code?: unknown } | null)?.code as string | undefined,
    },
  });
}

/**
 * A backend 5xx seen from the pane. A failure the backend marks as its own is
 * not reported a second time.
 */
export function reportApiFailure(failure: {
  path: string;
  status: number;
  code?: string | null;
  requestId?: string | null;
  method?: string;
  operation?: AddinOperation;
  error?: unknown;
  reportingOwner?: typeof BACKEND_REPORTING_OWNER;
}): string | null {
  if (isReported(failure.error)) return null;
  markReported(failure.error);
  if (failure.reportingOwner === BACKEND_REPORTING_OWNER) return null;
  if (!Sentry.isEnabled()) return null;
  return Sentry.withScope((scope) => {
    applyContext(scope, {
      level: "error",
      tags: {
        component: "litt-api",
        operation: failure.operation,
        http_status: failure.status,
        http_method: failure.method ?? "GET",
        http_route: diagnosticRoute(failure.path),
        request_id: failure.requestId,
        error_code: failure.code,
      },
    });
    return failure.error instanceof Error
      ? Sentry.captureException(failure.error)
      : Sentry.captureMessage(`API ${failure.status}`, "error");
  });
}

/** The request never reached the server. */
export function reportNetworkFailure(
  error: unknown,
  request: { method: string; url: string; operation?: AddinOperation },
): string | null {
  markReported(error);
  if (!Sentry.isEnabled()) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  return Sentry.withScope((scope) => {
    applyContext(scope, {
      level: "warning",
      tags: {
        component: "litt-api",
        operation: request.operation,
        network: true,
        http_method: request.method,
        http_route: diagnosticRoute(request.url),
      },
    });
    return Sentry.captureException(error);
  });
}

/** No reporting identity is sent: a report says which flow failed, not who. */
export function setReportingUser(user: { id: string } | null): void {
  void user;
}

/**
 * Before an event is built: drop the SDK's automatic copy of a failure that was
 * already reported, and read the original error's fixed class names and codes
 * while the Error object is still there. Exported for tests.
 */
export function prepareEvent<T extends Sentry.ErrorEvent>(
  event: T,
  hint: Sentry.EventHint,
): T | null {
  const original = hint.originalException;
  if (event.exception?.values?.[0]?.mechanism?.handled === false && isReported(original)) {
    return null;
  }
  restoreDomExceptionType(event, original);
  event.tags = {
    ...event.tags,
    ...diagnosticErrorTags(original),
    capture_source: event.exception?.values?.length ? "exception" : "message",
  };
  retainExceptionTypes(event.exception?.values, [original]);
  return event;
}

/**
 * Default integrations that gather what the privacy boundary would drop
 * anyway, and anything that records the screen or profiles the code.
 */
const LEFT_OUT_INTEGRATIONS = new Set(["ContextLines", "Modules", "Console"]);

/** `service`/`surface` distinguish the pane from its ribbon and OAuth pages. */
export type AddinSurface = "taskpane" | "commands" | "dialog";

/**
 * SDK options, or null when the bundle has no DSN. The values are the
 * `REACT_APP_*` ones webpack bakes in at build time.
 */
export function addinSentryOptions(
  surface: AddinSurface,
  env: {
    dsn?: string;
    environment?: string;
    commit?: string;
    tracesSampleRate?: string;
    nodeEnv?: string;
  },
): Sentry.BrowserOptions | null {
  const dsn = sentryDsn(env.dsn);
  if (!dsn) return null;
  const development = env.nodeEnv !== "production";
  return {
    ...commonSentryOptions({
      dsn,
      environment: sentryEnvironment(env.environment, development),
      commit: env.commit,
      tracesSampleRate: env.tracesSampleRate,
      development,
    }),
    // No Session Replay: it would record privileged document text on screen.
    // No trace headers on requests to the API: the two sides of a failure are
    // matched by the request id.
    tracePropagationTargets: [],
    integrations: (defaults) => [
      ...defaults.filter(
        ({ name }) => !LEFT_OUT_INTEGRATIONS.has(name) && !/replay|profil/i.test(name),
      ),
      privacyBoundaryIntegration({
        acceptEvent: eventBudget({
          repeatEventsPerDay: DEFAULT_REPEAT_EVENTS_PER_DAY,
          eventsPerDay: DEFAULT_EVENTS_PER_DAY,
        }),
      }) as unknown as (typeof defaults)[number],
    ],
    initialScope: {
      tags: {
        service: "litt-word-addin",
        surface,
        runtime: "browser",
        build_mode: development ? "development" : "production",
        diagnostics_version: "2",
      },
    },
    beforeSend: prepareEvent,
  };
}

/**
 * Start the SDK for a surface of the add-in. The `process.env.REACT_APP_*`
 * references stay literal: webpack inlines them. A no-op without a DSN.
 */
export function initErrorReporting(surface: AddinSurface = "taskpane"): boolean {
  const options = addinSentryOptions(surface, {
    dsn: process.env.REACT_APP_SENTRY_DSN,
    environment: process.env.REACT_APP_SENTRY_ENVIRONMENT,
    commit: process.env.REACT_APP_GIT_SHA,
    tracesSampleRate: process.env.REACT_APP_SENTRY_TRACES_SAMPLE_RATE,
    nodeEnv: process.env.NODE_ENV,
  });
  if (!options) return false;
  Sentry.init(options);
  return true;
}

/**
 * Tag every report with the Office host once Office.js knows it. Only fixed
 * words reach the tags (the allowlist drops anything else).
 */
export function tagOfficeHost(host: unknown, platform: unknown, version?: unknown): void {
  if (!Sentry.isEnabled()) return;
  const scope = Sentry.getIsolationScope();
  for (const [key, value] of Object.entries(
    diagnosticTags({
      office_host: typeof host === "string" ? host : undefined,
      office_platform: typeof platform === "string" ? platform : undefined,
      office_version: typeof version === "string" ? version : undefined,
    }),
  )) {
    scope.setTag(key, value as string);
  }
}
