import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
    init: vi.fn(),
    enabled: false,
    isEnabled: vi.fn(() => sdk.enabled),
    withScope: vi.fn(),
    captureException: vi.fn(() => "event-id"),
    captureMessage: vi.fn(() => "event-id"),
    captureRouterTransitionStart: vi.fn(),
    captureRequestError: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => sdk);

import {
    API_UNREACHABLE_WINDOW_MS,
    browserSentryOptions,
    isReported,
    prepareEvent,
    reportApiFailure,
    reportError,
    reportGatewayLimit,
    reportNetworkFailure,
    resetApiUnreachableWindow,
    serverSentryOptions,
    setReportingUser,
    trackPendingRequest,
} from "./errorReporting";

const DSN = "https://publickey@o1.ingest.example.test/42";
const SHA = "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4";

function scopeStub() {
    const scope = { setLevel: vi.fn(), setTag: vi.fn() };
    sdk.withScope.mockImplementation((callback: (s: typeof scope) => unknown) => callback(scope));
    return scope;
}

beforeEach(() => {
    sdk.enabled = false;
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetApiUnreachableWindow();
});
afterEach(() => vi.useRealTimers());

describe("the web app sends nothing without a DSN", () => {
    it("builds no options for the browser, the server or the edge", () => {
        expect(browserSentryOptions({})).toBeNull();
        expect(browserSentryOptions({ dsn: "  " })).toBeNull();
        expect(browserSentryOptions({ dsn: "not a dsn" })).toBeNull();
        expect(serverSentryOptions("server", {})).toBeNull();
        expect(serverSentryOptions("edge", { SENTRY_DSN: "" })).toBeNull();
        expect(serverSentryOptions("server", { SENTRY_DSN: "junk" })).toBeNull();
    });

    it("never calls the SDK to start: the Node, edge and browser entry files are inert", async () => {
        vi.stubEnv("SENTRY_DSN", "");
        vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
        for (const entry of ["../../../sentry.server.config", "../../../sentry.edge.config", "../../instrumentation-client"]) {
            vi.resetModules();
            await import(/* @vite-ignore */ entry);
        }
        expect(sdk.init).not.toHaveBeenCalled();
    });

    it("starts the Node and edge SDKs only when SENTRY_DSN is set, and the browser SDK only when the build has a DSN", async () => {
        vi.stubEnv("SENTRY_DSN", DSN);
        vi.resetModules();
        await import("../../../sentry.server.config");
        await import("../../../sentry.edge.config");
        expect(sdk.init).toHaveBeenCalledTimes(2);
        expect(sdk.init.mock.calls.map(([options]) => (options as { initialScope: { tags: { runtime: string } } }).initialScope.tags.runtime)).toEqual(["server", "edge"]);

        sdk.init.mockClear();
        vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
        vi.resetModules();
        const client = await import("../../instrumentation-client");
        expect(sdk.init).toHaveBeenCalledTimes(1);
        expect(client.onRouterTransitionStart).toBe(sdk.captureRouterTransitionStart);
    });

    it("marks failures as handled and sends nothing while the SDK is off", () => {
        const failure = new Error("clause 4 of the Acme contract");
        const api = new Error("b");
        expect(reportError(failure, { tags: { operation: "x.y" } })).toBeNull();
        expect(reportApiFailure({ path: "/chat", status: 500, error: api })).toBeNull();
        expect(reportNetworkFailure(new TypeError("Failed to fetch"), { method: "GET", url: "/x" })).toBeNull();
        expect(reportGatewayLimit("stream-incomplete")).toBeNull();
        expect(isReported(failure)).toBe(true);
        expect(isReported(api)).toBe(true);
        expect(sdk.withScope).not.toHaveBeenCalled();
        expect(sdk.captureException).not.toHaveBeenCalled();
    });
});

describe("the SDK options the web app starts with", () => {
    const common = (options: Record<string, unknown>) => {
        expect(options.dsn).toBe(DSN);
        expect(options.dataCollection).toMatchObject({
            userInfo: false,
            cookies: false,
            httpHeaders: { request: false, response: false },
            httpBodies: [],
            urlQueryParams: false,
            stackFrameVariables: false,
            frameContextLines: 0,
        });
        expect(options).not.toHaveProperty("sendDefaultPii", true);
        for (const key of ["replaysSessionSampleRate", "replaysOnErrorSampleRate", "profilesSampleRate", "profileSessionSampleRate", "enableLogs", "tunnel"]) {
            expect(options).not.toHaveProperty(key);
        }
    };
    const names = (options: { integrations?: unknown }) =>
        (options.integrations as (defaults: { name: string }[]) => { name: string }[])(
            ["BrowserTracing", "Replay", "ContextLines", "Modules", "Console", "GlobalHandlers"].map((name) => ({ name })),
        ).map(({ name }) => name);

    it("browser: collects nothing about people or content, no replay, no trace headers", () => {
        const options = browserSentryOptions({ dsn: DSN, commit: SHA, nodeEnv: "production" })!;
        common(options as Record<string, unknown>);
        expect(options.release).toBe(SHA);
        expect(options.environment).toBe("production");
        expect(options.tracesSampleRate).toBe(0.1);
        expect(options.tracePropagationTargets).toEqual([]);
        // A replay integration among the defaults would be dropped too.
        expect(names(options)).toEqual(["BrowserTracing", "GlobalHandlers", "LittPrivacyBoundary"]);
    });

    it("browser: traces everything in development, and honours an explicit rate and environment", () => {
        expect(browserSentryOptions({ dsn: DSN, nodeEnv: "development" })!.tracesSampleRate).toBe(1);
        expect(browserSentryOptions({ dsn: DSN, nodeEnv: "development" })!.environment).toBe("development");
        const custom = browserSentryOptions({ dsn: DSN, nodeEnv: "production", tracesSampleRate: "0.5", environment: "staging" })!;
        expect(custom.tracesSampleRate).toBe(0.5);
        expect(custom.environment).toBe("staging");
    });

    it("server and edge: read everything from the runtime environment", () => {
        const options = serverSentryOptions("server", {
            SENTRY_DSN: DSN,
            NODE_ENV: "production",
            LITT_SOURCE_COMMIT: SHA,
            SENTRY_ENVIRONMENT: "production",
        })!;
        common(options as Record<string, unknown>);
        expect(options.release).toBe(SHA);
        expect(options.tracesSampleRate).toBe(0.1);
        expect(options.initialScope).toMatchObject({ tags: { service: "litt-frontend", runtime: "server" } });
        expect(serverSentryOptions("edge", { SENTRY_DSN: DSN, NODE_ENV: "development" })!.tracesSampleRate).toBe(1);
        expect(names(options)).toEqual(["BrowserTracing", "GlobalHandlers", "LittPrivacyBoundary"]);
    });
});

describe("reports with the SDK on", () => {
    beforeEach(() => {
        sdk.enabled = true;
    });

    it("sends only allowlisted labels and codes, never the message", () => {
        const scope = scopeStub();
        const error = new Error("clause 4 of the Acme contract");
        expect(reportError(error, { level: "warning", tags: { operation: "chat.turn", client: "Acme SA", http_status: 502 } })).toBe("event-id");
        expect(scope.setLevel).toHaveBeenCalledWith("warning");
        expect(Object.fromEntries(scope.setTag.mock.calls)).toEqual({ operation: "chat.turn", http_status: 502 });
        expect(sdk.captureException).toHaveBeenCalledWith(error);
    });

    it("an API failure carries the route pattern, status and the backend's request id; the backend's own are not repeated", () => {
        const scope = scopeStub();
        const error = new Error("x");
        reportApiFailure({ path: "/projects/8f1c/documents/Contrato", status: 502, method: "POST", requestId: "0b5e2c1a-1111-2222-3333-444455556666", code: "internal_error", error });
        expect(Object.fromEntries(scope.setTag.mock.calls)).toEqual({
            component: "litt-api",
            http_status: 502,
            http_method: "POST",
            http_route: "/projects/:id/documents/:id",
            request_id: "0b5e2c1a-1111-2222-3333-444455556666",
            error_code: "internal_error",
        });
        sdk.withScope.mockClear();
        expect(reportApiFailure({ path: "/x", status: 500, error: new Error("y"), reportingOwner: "backend" })).toBeNull();
        expect(reportApiFailure({ path: "/x", status: 500, error })).toBeNull();
        expect(sdk.withScope).not.toHaveBeenCalled();
    });

    it("an outage is one report per window, and the folded ones are counted", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
        const scope = scopeStub();
        const unreachable = () => reportNetworkFailure(new TypeError("Failed to fetch"), { method: "GET", url: "/api/models" });
        expect(unreachable()).toBe("event-id");
        expect(unreachable()).toBeNull();
        expect(unreachable()).toBeNull();
        vi.setSystemTime(Date.now() + API_UNREACHABLE_WINDOW_MS + 1);
        expect(unreachable()).toBe("event-id");
        const counts = scope.setTag.mock.calls.filter(([key]) => key === "network_failure_count").map(([, value]) => value);
        expect(counts).toEqual([1, 3]);
    });

    it("a gateway limit is a warning with its stage and route", () => {
        const scope = scopeStub();
        reportGatewayLimit("payload-too-large", { path: "/projects/8f1c/chat", method: "POST", status: 413 });
        expect(scope.setLevel).toHaveBeenCalledWith("warning");
        expect(Object.fromEntries(scope.setTag.mock.calls)).toMatchObject({ component: "gateway-limit", stage: "payload-too-large", http_status: 413, http_route: "/projects/:id/chat" });
    });
});

describe("a request that fails while the page is leaving, or the browser is offline, is not a report", () => {
    beforeEach(() => {
        sdk.enabled = true;
        scopeStub();
    });
    afterEach(() => {
        window.dispatchEvent(new Event("pageshow"));
        vi.restoreAllMocks();
    });
    const unreachable = () =>
        reportNetworkFailure(new TypeError("Failed to fetch"), { method: "GET", url: "/api/models" });

    it("counts a pending request and lets go of the unload listener at the last one", () => {
        const add = vi.spyOn(window, "addEventListener");
        const remove = vi.spyOn(window, "removeEventListener");
        const first = trackPendingRequest();
        const second = trackPendingRequest();
        expect(add.mock.calls.filter(([type]) => type === "beforeunload")).toHaveLength(1);
        first();
        first();
        expect(remove).not.toHaveBeenCalled();
        second();
        expect(remove.mock.calls.filter(([type]) => type === "beforeunload")).toHaveLength(1);
    });

    it("stays quiet after pagehide until pageshow", () => {
        window.dispatchEvent(new Event("pagehide"));
        expect(unreachable()).toBeNull();
        window.dispatchEvent(new Event("pageshow"));
        expect(unreachable()).toBe("event-id");
    });

    it("stays quiet for a few seconds after beforeunload, then reports again", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
        const release = trackPendingRequest();
        window.dispatchEvent(new Event("beforeunload"));
        expect(unreachable()).toBeNull();
        vi.setSystemTime(Date.now() + 3_001);
        expect(unreachable()).toBe("event-id");
        release();
    });

    it("does not report while the browser says it is offline", () => {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        expect(unreachable()).toBeNull();
    });

    it("reports a failure that is not a bare fetch error with its route and the origin relation", () => {
        const scope = scopeStub();
        expect(reportNetworkFailure(new Error("socket hang up"), { method: "POST", url: "https://elsewhere.example.test/api/projects/8f1c/chat" })).toBe("event-id");
        expect(Object.fromEntries(scope.setTag.mock.calls)).toMatchObject({
            component: "litt-api",
            network: true,
            request_origin: "cross-origin",
            http_method: "POST",
            http_route: "/api/projects/:id/chat",
        });
    });

    it("reports a stream that ended before its marker, and sends no identity", () => {
        const scope = scopeStub();
        expect(reportGatewayLimit("stream-incomplete", { path: "/projects/8f1c/chat" })).toBe("event-id");
        expect(Object.fromEntries(scope.setTag.mock.calls)).toMatchObject({ component: "gateway-limit", stage: "stream-incomplete" });
        expect(setReportingUser({ id: "11111111-1111-1111-1111-111111111111" })).toBeUndefined();
        expect(JSON.stringify(sdk.withScope.mock.calls)).not.toContain("1111");
    });

    it("reports an API failure that is not an Error as a message with the status only", () => {
        scopeStub();
        reportApiFailure({ path: "/chat", status: 503, error: "text" });
        expect(sdk.captureMessage).toHaveBeenCalledWith("API 503", "error");
    });
});

describe("outside a browser, or without its network state", () => {
    beforeEach(() => {
        sdk.enabled = true;
    });
    afterEach(() => vi.unstubAllGlobals());

    it("loads without a window and registers nothing", async () => {
        vi.stubGlobal("window", undefined);
        vi.resetModules();
        const fresh = await import("./errorReporting");
        const release = fresh.trackPendingRequest();
        release();
        scopeStub();
        expect(fresh.reportNetworkFailure(new Error("x"), { method: "GET", url: "/api/models" })).toBe("event-id");
    });

    it("reports with an unknown network state and origin when the browser says nothing", () => {
        const scope = scopeStub();
        vi.stubGlobal("navigator", {});
        vi.stubGlobal("window", undefined);
        reportNetworkFailure(new Error("x"), { method: "GET", url: "/api/models" });
        expect(Object.fromEntries(scope.setTag.mock.calls)).toMatchObject({ network_state: "unknown", request_origin: "unknown" });
    });

    it("treats a url it cannot parse as an unknown origin", () => {
        const scope = scopeStub();
        reportNetworkFailure(new Error("x"), { method: "GET", url: "http://[" });
        expect(Object.fromEntries(scope.setTag.mock.calls)).toMatchObject({ request_origin: "unknown" });
    });

    it("a report without a level or a path sends no level and no route", () => {
        const scope = scopeStub();
        reportError(new Error("x"));
        expect(scope.setLevel).not.toHaveBeenCalled();
        reportGatewayLimit("payload-too-large");
        expect(Object.fromEntries(scope.setTag.mock.calls)).not.toHaveProperty("http_route");
    });
});

describe("prepareEvent", () => {
    const event = (handled: boolean) =>
        ({ exception: { values: [{ type: "Error", mechanism: { type: "generic", handled } }] }, tags: {} }) as never;

    it("tags an event without an exception as a message", () => {
        const out = prepareEvent({ tags: {} } as never, { originalException: new Error("x") }) as unknown as { tags: Record<string, unknown> };
        expect(out.tags.capture_source).toBe("message");
    });

    it("drops the automatic copy of a failure a screen already reported", () => {
        const error = new Error("x");
        sdk.enabled = false;
        reportError(error);
        expect(prepareEvent(event(false), { originalException: error })).toBeNull();
        expect(prepareEvent(event(true), { originalException: error })).not.toBeNull();
        expect(prepareEvent(event(false), { originalException: new Error("other") })).not.toBeNull();
    });
});
