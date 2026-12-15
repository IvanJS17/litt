import * as Sentry from "@sentry/nextjs";
import {
    BACKEND_REPORTING_OWNER,
    DEFAULT_EVENTS_PER_DAY,
    DEFAULT_REPEAT_EVENTS_PER_DAY,
    commonSentryOptions,
    diagnosticErrorTags,
    diagnosticRoute,
    diagnosticTags,
    eventBudget,
    parseLimit,
    privacyBoundaryIntegration,
    restoreDomExceptionType,
    retainExceptionTypes,
    sentryDsn,
    sentryEnvironment,
} from "@mike/client";
/**
 * Failure reporting for the web app: a thin, testable layer over the Sentry
 * SDK. Application code calls these helpers instead of `@sentry/nextjs`
 * directly, so the privacy policy lives in one place.
 *
 * Reports go to LiTT's own Sentry project and ONLY when the deployment has
 * one: with no DSN the SDK is never started, `Sentry.isEnabled()` is false and
 * every helper below just marks the failure as handled (so a screen does not
 * treat it twice) and returns null. When it is on, a report carries labels the
 * call site wrote (operation, stage, component), fixed technical codes and
 * ids, through the allowlist in `@mike/client` (diagnostics, sentryPrivacy):
 * never a message, a document name or text, a request body, a cookie or a
 * person. User-facing text still comes from `userFacingError`.
 */

/** Static, source-authored label of the user-level flow that failed. */
export type Operation = string;

export type ReportLevel = "fatal" | "error" | "warning";

export type ReportContext = {
    tags?: Record<string, string | number | boolean | null | undefined>;
    extra?: Record<string, unknown>;
    level?: ReportLevel;
    fingerprint?: string[];
};

// Reporting callers and the SDK's automatic capture share one registry: a
// failure a screen already handled is not filed again by the global handlers.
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
    // The same allowlist the privacy boundary applies: unknown keys never reach the scope.
    for (const [key, value] of Object.entries(diagnosticTags(context.tags))) {
        if (value !== undefined && value !== null) scope.setTag(key, value as string | number | boolean);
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

/** A failure another runtime already handled; screens must not report it again. */
export function markErrorHandled(error: unknown): void {
    markReported(error);
}

/**
 * A backend 5xx seen from the browser. The request id is the one the backend
 * attached to its own report, so the two sides of one failure can be matched.
 * A failure the backend marks as its own is not reported a second time.
 */
export function reportApiFailure(failure: {
    path: string;
    status: number;
    code?: string | null;
    requestId?: string | null;
    method?: string;
    operation?: Operation;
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

class GatewayPayloadTooLargeError extends Error {
    override name = "GatewayPayloadTooLargeError";
    constructor() {
        super("A request was refused as too large before it reached the API.");
    }
}

class AssistantStreamIncompleteError extends Error {
    override name = "AssistantStreamIncompleteError";
    constructor() {
        super("An assistant stream ended before the turn finished.");
    }
}

/**
 * A limit of whatever sits in front of the API (a reverse proxy or the host's
 * /api gateway) seen from the browser: a request refused as too large before
 * it reached the backend, or an assistant stream that ended without its
 * `[DONE]` marker. Reported at warning level, because the cause is the
 * deployment's configuration rather than a fault in the code. Not marked as
 * handled: the caller still shows its own message.
 */
export function reportGatewayLimit(
    kind: "payload-too-large" | "stream-incomplete",
    details: { path?: string; method?: string; status?: number; requestId?: string | null } = {},
): string | null {
    if (!Sentry.isEnabled()) return null;
    const error =
        kind === "payload-too-large"
            ? new GatewayPayloadTooLargeError()
            : new AssistantStreamIncompleteError();
    return reportError(error, {
        level: "warning",
        tags: {
            component: "gateway-limit",
            stage: kind,
            http_status: details.status,
            http_method: details.method,
            http_route: details.path ? diagnosticRoute(details.path) : undefined,
            request_id: details.requestId,
        },
    });
}

/**
 * When the page started to go away (reload, link to another document, tab
 * close), or null while it is live. A browser rejects every fetch still in
 * flight at that moment with the same bare "Failed to fetch" TypeError an
 * unreachable server produces, and no AbortSignal is involved.
 */
let pageLeavingSince: number | null = null;
/**
 * `beforeunload` fires when a navigation starts but can be cancelled by a
 * "leave site?" prompt; after this long the page is treated as live again.
 * `pagehide` is final until `pageshow`.
 */
const BEFOREUNLOAD_GRACE_MS = 3_000;
const hasWindow = () =>
    typeof window !== "undefined" && typeof window.addEventListener === "function";
if (hasWindow()) {
    window.addEventListener("pagehide", () => {
        pageLeavingSince = Number.POSITIVE_INFINITY;
    });
    window.addEventListener("pageshow", () => {
        pageLeavingSince = null;
    });
}

const onBeforeUnload = () => {
    pageLeavingSince = Date.now();
};
let pendingRequests = 0;
/**
 * Count a request as in flight until the returned release is called. The
 * `beforeunload` listener exists only while something is pending: Firefox
 * refuses to put a page with a `beforeunload` listener into its back/forward
 * cache, so keeping one installed on every page would make every back and
 * forward navigation rebuild the app.
 */
export function trackPendingRequest(): () => void {
    let released = false;
    if (pendingRequests === 0 && hasWindow()) {
        window.addEventListener("beforeunload", onBeforeUnload);
    }
    pendingRequests += 1;
    return () => {
        if (released) return;
        released = true;
        pendingRequests -= 1;
        if (pendingRequests === 0 && hasWindow()) {
            window.removeEventListener("beforeunload", onBeforeUnload);
        }
    };
}

function pageIsBeingLeft(): boolean {
    if (pageLeavingSince === null) return false;
    if (pageLeavingSince === Number.POSITIVE_INFINITY) return true;
    return Date.now() - pageLeavingSince < BEFOREUNLOAD_GRACE_MS;
}

/**
 * How long one "API unreachable" report stands for further unreachable
 * failures on the same page. When the backend is down, every screen fires
 * several requests at mount and each one fails with the same bare TypeError in
 * the same second: one outage is one report, and the count of the ones folded
 * into it rides on the next (tag `network_failure_count`).
 */
export const API_UNREACHABLE_WINDOW_MS = 60_000;
let unreachableReportedAt: number | null = null;
let unreachableSuppressed = 0;

/** Test seam: forget the current outage window. */
export function resetApiUnreachableWindow(): void {
    unreachableReportedAt = null;
    unreachableSuppressed = 0;
}

/**
 * Fetch failed without an HTTP response. The fetch spec rejects every
 * network-level failure with a TypeError, so those are ONE "API unreachable"
 * report per outage window per page, not one per endpoint. Not reported while
 * the page is being left, or while the browser says it is offline (the user's
 * connection, not the server). The error is still marked so a screen's later
 * console.error of it is not filed again.
 */
export function reportNetworkFailure(
    error: unknown,
    request: { method: string; url: string; operation?: Operation },
): string | null {
    markReported(error);
    if (!Sentry.isEnabled() || pageIsBeingLeft()) return null;
    let networkState = "unknown";
    let requestOrigin = "unknown";
    try {
        if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
            networkState = navigator.onLine ? "online" : "offline";
        }
        if (typeof window !== "undefined") {
            requestOrigin =
                new URL(request.url, window.location.href).origin === window.location.origin
                    ? "same-origin"
                    : "cross-origin";
        }
    } catch {
        // Missing browser state or malformed URLs must not break reporting.
    }
    if (networkState === "offline") return null;
    const route = diagnosticRoute(request.url);
    if (error instanceof TypeError) {
        const now = Date.now();
        if (
            unreachableReportedAt !== null &&
            now - unreachableReportedAt < API_UNREACHABLE_WINDOW_MS
        ) {
            unreachableSuppressed += 1;
            return null;
        }
        const failureCount = unreachableSuppressed + 1;
        unreachableReportedAt = now;
        unreachableSuppressed = 0;
        return Sentry.withScope((scope) => {
            applyContext(scope, {
                level: "warning",
                tags: {
                    component: "litt-api",
                    operation: request.operation,
                    stage: "api-unreachable",
                    network: true,
                    network_state: networkState,
                    request_origin: requestOrigin,
                    network_failure_count: failureCount,
                },
            });
            return Sentry.captureException(error);
        });
    }
    return Sentry.withScope((scope) => {
        applyContext(scope, {
            level: "warning",
            tags: {
                component: "litt-api",
                network: true,
                network_state: networkState,
                request_origin: requestOrigin,
                http_method: request.method,
                http_route: route,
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
 * Before an event is built: drop the SDK's automatic copy of a failure a
 * screen already reported, and read the original error's fixed class names and
 * technical codes while the Error object is still there. Exported for tests.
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

type Env = Record<string, string | undefined>;

/**
 * Default integrations that gather what the privacy boundary would drop
 * anyway, and anything that records the screen or profiles the code: a
 * replay or profiling integration is never started, whatever enables it.
 */
const LEFT_OUT_INTEGRATIONS = new Set([
    "ContextLines",
    "LocalVariablesAsync",
    "LocalVariables",
    "Modules",
    "ProcessSession",
    "Console",
]);

function withBoundary<T extends { name: string }>(
    boundary: ReturnType<typeof privacyBoundaryIntegration>,
): (defaults: T[]) => T[] {
    return (defaults) => [
        ...defaults.filter(
            ({ name }) => !LEFT_OUT_INTEGRATIONS.has(name) && !/replay|profil/i.test(name),
        ),
        boundary as unknown as T,
    ];
}

/**
 * Browser SDK options, or null when the build has no DSN. `NEXT_PUBLIC_*`
 * values are inlined at build time, so the caller (instrumentation-client.ts)
 * reads them literally and passes them in. The page's Content-Security-Policy
 * lets the browser reach only the DSN's own origin (lib/securityHeaders.ts).
 */
export function browserSentryOptions(env: {
    dsn?: string;
    environment?: string;
    commit?: string;
    tracesSampleRate?: string;
    nodeEnv?: string;
}): Sentry.BrowserOptions | null {
    const dsn = sentryDsn(env.dsn);
    if (!dsn) return null;
    const development = env.nodeEnv === "development";
    return {
        ...commonSentryOptions({
            dsn,
            environment: sentryEnvironment(env.environment, development),
            commit: env.commit,
            tracesSampleRate: env.tracesSampleRate,
            development,
        }),
        // Session Replay is deliberately NOT enabled: it would record
        // privileged document text on screen. No replay integration is
        // imported anywhere (src/__tests__/sentryPolicy.test.ts).
        // No trace headers on requests to the API: the two sides of a failure
        // are matched by the request id, not by a distributed trace.
        tracePropagationTargets: [],
        integrations: withBoundary(
            privacyBoundaryIntegration({
                acceptEvent: eventBudget({
                    repeatEventsPerDay: DEFAULT_REPEAT_EVENTS_PER_DAY,
                    eventsPerDay: DEFAULT_EVENTS_PER_DAY,
                }),
            }),
        ),
        initialScope: {
            tags: {
                service: "litt-frontend",
                runtime: "browser",
                build_mode: development ? "development" : "production",
                diagnostics_version: "2",
            },
        },
        beforeSend: prepareEvent,
    };
}

/**
 * Server / edge SDK options, or null when SENTRY_DSN is not set. The
 * environment is read at runtime on the Next server.
 */
export function serverSentryOptions(
    runtime: "server" | "edge",
    env: Env,
): Sentry.NodeOptions | null {
    const dsn = sentryDsn(env.SENTRY_DSN);
    if (!dsn) return null;
    const development = env.NODE_ENV === "development";
    return {
        ...commonSentryOptions({
            dsn,
            environment: sentryEnvironment(env.SENTRY_ENVIRONMENT, development),
            commit: env.LITT_SOURCE_COMMIT ?? env.GIT_SHA,
            tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
            development,
        }),
        integrations: withBoundary(
            privacyBoundaryIntegration({
                acceptEvent: eventBudget({
                    repeatEventsPerDay: parseLimit(
                        env.SENTRY_MAX_REPEAT_EVENTS_PER_DAY,
                        DEFAULT_REPEAT_EVENTS_PER_DAY,
                    ),
                    eventsPerDay: parseLimit(
                        env.SENTRY_MAX_EVENTS_PER_DAY,
                        DEFAULT_EVENTS_PER_DAY,
                    ),
                }),
            }),
        ),
        initialScope: {
            tags: {
                service: "litt-frontend",
                runtime,
                build_mode: development ? "development" : "production",
                diagnostics_version: "2",
            },
        },
        beforeSend: prepareEvent,
    };
}
