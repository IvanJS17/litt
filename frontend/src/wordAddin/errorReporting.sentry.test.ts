/**
 * The add-in's error reporting, exercised here as the rest of its pure
 * functions are (it has no test runner of its own). The SDK is replaced by a
 * stub: what is checked is when it starts and with which options.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
    init: vi.fn(),
    enabled: false,
    isEnabled: vi.fn(() => sdk.enabled),
    withScope: vi.fn(),
    captureException: vi.fn(() => "event-id"),
    captureMessage: vi.fn(() => "event-id"),
    getIsolationScope: vi.fn(),
}));
vi.mock("@sentry/react", () => sdk);

import {
    addinSentryOptions,
    initErrorReporting,
    isReported,
    prepareEvent,
    reportApiFailure,
    reportError,
    reportNetworkFailure,
    reportWordFailure,
    tagOfficeHost,
} from "../../../word-addin/src/taskpane/lib/errorReporting";

const DSN = "https://publickey@o1.ingest.example.test/42";
const SHA = "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4";

function scopeStub() {
    const scope = { setLevel: vi.fn(), setTag: vi.fn() };
    sdk.withScope.mockImplementation((callback: (s: typeof scope) => unknown) => callback(scope));
    sdk.getIsolationScope.mockReturnValue(scope);
    return scope;
}

beforeEach(() => {
    sdk.enabled = false;
    vi.clearAllMocks();
    vi.unstubAllEnvs();
});

describe("the add-in sends nothing without a DSN", () => {
    it("builds no options and starts no SDK", () => {
        expect(addinSentryOptions("taskpane", {})).toBeNull();
        expect(addinSentryOptions("taskpane", { dsn: " " })).toBeNull();
        expect(addinSentryOptions("taskpane", { dsn: "junk" })).toBeNull();
        vi.stubEnv("REACT_APP_SENTRY_DSN", "");
        expect(initErrorReporting()).toBe(false);
        expect(sdk.init).not.toHaveBeenCalled();
    });

    it("marks failures as handled and calls the SDK for nothing", () => {
        const failure = new Error("clause 4 of the Acme contract");
        expect(reportError(failure, { tags: { operation: "word.x" } })).toBeNull();
        expect(reportWordFailure(new Error("b"), { stage: "locate", operation: "word.edit_apply" })).toBeNull();
        expect(reportApiFailure({ path: "/chat", status: 500, error: new Error("c") })).toBeNull();
        expect(reportNetworkFailure(new TypeError("Failed to fetch"), { method: "GET", url: "/x" })).toBeNull();
        tagOfficeHost("Word", "PC", "16.0.1");
        expect(isReported(failure)).toBe(true);
        expect(sdk.withScope).not.toHaveBeenCalled();
        expect(sdk.getIsolationScope).not.toHaveBeenCalled();
    });
});

describe("the add-in's SDK options", () => {
    it("start the SDK once from the build's own values", () => {
        vi.stubEnv("REACT_APP_SENTRY_DSN", DSN);
        vi.stubEnv("REACT_APP_GIT_SHA", SHA);
        expect(initErrorReporting("taskpane")).toBe(true);
        expect(sdk.init).toHaveBeenCalledTimes(1);
        const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
        expect(options).toMatchObject({ dsn: DSN, release: SHA, attachStacktrace: true, tracePropagationTargets: [] });
    });

    it("collect nothing about people or content, no replay, no profiling", () => {
        const options = addinSentryOptions("taskpane", { dsn: DSN, commit: SHA, nodeEnv: "production" })! as unknown as {
            dataCollection: unknown;
            integrations: (defaults: { name: string }[]) => { name: string }[];
            initialScope: { tags: unknown };
        };
        expect(options.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpHeaders: { request: false, response: false }, httpBodies: [], urlQueryParams: false, stackFrameVariables: false, frameContextLines: 0 });
        for (const key of ["replaysSessionSampleRate", "replaysOnErrorSampleRate", "profilesSampleRate", "enableLogs", "tunnel"]) {
            expect(options).not.toHaveProperty(key);
        }
        expect(options).not.toHaveProperty("sendDefaultPii", true);
        const names = options
            .integrations(["Replay", "BrowserProfiling", "ContextLines", "GlobalHandlers"].map((name) => ({ name })))
            .map(({ name }) => name);
        expect(names).toEqual(["GlobalHandlers", "LittPrivacyBoundary"]);
        expect(options.initialScope.tags).toMatchObject({ service: "litt-word-addin", surface: "taskpane" });
    });

    it("trace a tenth in production, everything in development", () => {
        expect(addinSentryOptions("taskpane", { dsn: DSN, nodeEnv: "production" })!.tracesSampleRate).toBe(0.1);
        expect(addinSentryOptions("taskpane", { dsn: DSN, nodeEnv: "development" })!.tracesSampleRate).toBe(1);
        expect(addinSentryOptions("taskpane", { dsn: DSN, nodeEnv: "production", tracesSampleRate: "0" })!.tracesSampleRate).toBe(0);
    });
});

describe("reports with the SDK on", () => {
    beforeEach(() => {
        sdk.enabled = true;
    });

    it("an Office failure carries the operation, the step and a fixed Office code, never the text", () => {
        const scope = scopeStub();
        const error = Object.assign(new Error("Acme SA clause"), { code: "ItemNotFound" });
        reportWordFailure(error, { stage: "locate", operation: "word.edit_apply" });
        expect(Object.fromEntries(scope.setTag.mock.calls)).toEqual({
            component: "word-addin",
            operation: "word.edit_apply",
            stage: "locate",
            office_code: "ItemNotFound",
        });
        expect(JSON.stringify(scope.setTag.mock.calls)).not.toMatch(/Acme/);
        const unknown = scopeStub();
        reportWordFailure(Object.assign(new Error("x"), { code: "Acme" }), { stage: "locate" });
        expect(Object.fromEntries(unknown.setTag.mock.calls)).toEqual({ component: "word-addin", stage: "locate" });
    });

    it("an API failure the backend owns is not reported again", () => {
        scopeStub();
        expect(reportApiFailure({ path: "/chat", status: 500, error: new Error("x"), reportingOwner: "backend" })).toBeNull();
        expect(sdk.withScope).not.toHaveBeenCalled();
    });

    it("tags the Office host with fixed words only", () => {
        const scope = scopeStub();
        tagOfficeHost("Word", "Mac", "16.89");
        tagOfficeHost("Excel", "<script>", 3);
        const tags = Object.fromEntries(scope.setTag.mock.calls);
        expect(tags).toEqual({ office_host: "Word", office_platform: "Mac", office_version: "16.89" });
    });
});

describe("prepareEvent", () => {
    it("drops the automatic copy of a failure that was already reported", () => {
        const error = new Error("x");
        reportError(error);
        const event = (handled: boolean) => ({ exception: { values: [{ type: "Error", mechanism: { type: "generic", handled } }] }, tags: {} }) as never;
        expect(prepareEvent(event(false), { originalException: error })).toBeNull();
        expect(prepareEvent(event(true), { originalException: error })).not.toBeNull();
    });
});
