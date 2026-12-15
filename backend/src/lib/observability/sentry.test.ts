import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  withScope: vi.fn(),
  captureException: vi.fn(() => "event-id"),
  captureMessage: vi.fn(() => "event-id"),
  flush: vi.fn(async () => true),
}));
vi.mock("@sentry/node", () => ({
  init: sdk.init,
  withScope: sdk.withScope,
  captureException: sdk.captureException,
  captureMessage: sdk.captureMessage,
  flush: sdk.flush,
}));

import {
  initSentry,
  isSentryEnabled,
  prepareEvent,
  releaseFromEnv,
  resetSentryForTests,
  sentryConfiguration,
} from "./sentry";
import { markErrorHandled } from "./reported";
import { markStage, reportError, reportMessage, withDiagnosticScope } from "./report";

const DSN = "https://publickey@o1.ingest.example.test/42";
const SHA = "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4";

function scopeStub() {
  const scope = {
    setLevel: vi.fn(),
    setTag: vi.fn(),
    addBreadcrumb: vi.fn(),
    getScopeData: () => ({ level: "error" }),
  };
  sdk.withScope.mockImplementation((callback: (s: typeof scope) => unknown) => callback(scope));
  return scope;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetSentryForTests();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("Sentry is off without a DSN", () => {
  it.each([
    ["no variable", {}],
    ["a blank variable", { SENTRY_DSN: "   " }],
    ["a variable that is not a DSN", { SENTRY_DSN: "not a dsn" }],
    ["a DSN without a project", { SENTRY_DSN: "https://publickey@o1.ingest.example.test/" }],
    ["a DSN without a key", { SENTRY_DSN: "https://o1.ingest.example.test/42" }],
    ["a DSN in a test process", { SENTRY_DSN: DSN, NODE_ENV: "test" }],
    ["a DSN under vitest", { SENTRY_DSN: DSN, VITEST: "true" }],
  ])("%s: nothing is initialised", (_name, env) => {
    expect(initSentry("api", env as NodeJS.ProcessEnv)).toBe(false);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(isSentryEnabled()).toBe(false);
  });

  it("reports nothing to the SDK while off, and the log line is still written", () => {
    const error = vi.spyOn(console, "error");
    expect(reportError(new Error("private clause"), { tags: { operation: "x.y" } })).toBeNull();
    expect(reportMessage("never_happens")).toBeNull();
    expect(sdk.withScope).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("[report]", expect.stringContaining('"operation":"x.y"'));
  });

  it("has no default destination: the project address is never in the source", () => {
    expect(sentryConfiguration({}).dsn).toBe("");
    expect(sentryConfiguration({}).enabled).toBe(false);
  });
});

describe("initSentry with a DSN", () => {
  const production = { SENTRY_DSN: DSN, NODE_ENV: "production", SENTRY_ALLOW_IN_TESTS: "true", GIT_SHA: SHA };

  it("starts the SDK once, with collection of personal data and content switched off", () => {
    expect(initSentry("api", production)).toBe(true);
    expect(initSentry("api", production)).toBe(true);
    expect(sdk.init).toHaveBeenCalledTimes(1);
    const options = sdk.init.mock.calls[0]![0] as Record<string, any>;
    expect(options.dsn).toBe(DSN);
    expect(options.release).toBe(SHA);
    expect(options.environment).toBe("production");
    expect(options.tracesSampleRate).toBe(0.1);
    expect(options.dataCollection).toEqual({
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
    });
    expect(options.sendDefaultPii).not.toBe(true);
    expect(options.includeLocalVariables).toBe(false);
    expect(options.initialScope.tags).toMatchObject({ service: "litt-backend", role: "api" });
  });

  it("has no replay, no profiling and no structured logs", () => {
    initSentry("api", production);
    const options = sdk.init.mock.calls[0]![0] as Record<string, any>;
    for (const key of [
      "replaysSessionSampleRate",
      "replaysOnErrorSampleRate",
      "profilesSampleRate",
      "profileSessionSampleRate",
      "enableLogs",
      "_experiments",
    ]) {
      expect(options).not.toHaveProperty(key);
    }
    const defaults = ["Http", "OnUncaughtException", "OnUnhandledRejection", "VercelAI", "ContextLines", "LocalVariablesAsync", "Modules", "ProcessSession", "Console", "Replay", "ProfilingIntegration"].map((name) => ({ name }));
    const names = options.integrations(defaults).map((integration: { name: string }) => integration.name);
    expect(names).toEqual(["Http", "LittPrivacyBoundary"]);
    expect(names.join(" ")).not.toMatch(/replay|profil|console/i);
  });

  it("samples every trace in development and a tenth in production, unless configured", () => {
    expect(sentryConfiguration({ SENTRY_DSN: DSN }).tracesSampleRate).toBe(1);
    expect(sentryConfiguration({ SENTRY_DSN: DSN, NODE_ENV: "development" }).tracesSampleRate).toBe(1);
    expect(sentryConfiguration({ SENTRY_DSN: DSN, NODE_ENV: "production" }).tracesSampleRate).toBe(0.1);
    expect(sentryConfiguration({ NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: "0" }).tracesSampleRate).toBe(0);
    expect(sentryConfiguration({ NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: "9" }).tracesSampleRate).toBe(1);
    expect(sentryConfiguration({ NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: "x" }).tracesSampleRate).toBe(0.1);
  });

  it("names the environment and the release from the build's commit", () => {
    expect(sentryConfiguration({ NODE_ENV: "production", SENTRY_ENVIRONMENT: " staging " }).environment).toBe("staging");
    expect(sentryConfiguration({ NODE_ENV: "development" }).environment).toBe("development");
    expect(releaseFromEnv({ GIT_SHA: SHA.toUpperCase() })).toBe(SHA);
    expect(releaseFromEnv({ GIT_SHA: "not-a-commit" })).toBe("");
    expect(releaseFromEnv({})).toBe("");
  });
});

describe("reportError with Sentry on", () => {
  beforeEach(() => {
    sdk.init.mockClear();
    resetSentryForTests({ initialized: true });
  });

  it("sends the allowlisted fields of the log line, never the message or the extra payload", () => {
    const scope = scopeStub();
    const error = new TypeError("clause 4 of the Acme contract");
    const id = reportError(error, {
      level: "warning",
      tags: { operation: "chat.turn", component: "chat", client_name: "Acme SA", http_status: 502 },
      extra: { note: "privileged text" },
    });
    expect(id).toBe("event-id");
    expect(scope.setLevel).toHaveBeenCalledWith("warning");
    const tags = Object.fromEntries(scope.setTag.mock.calls);
    expect(tags).toEqual({ operation: "chat.turn", component: "chat", http_status: 502 });
    expect(JSON.stringify(scope.setTag.mock.calls)).not.toMatch(/Acme|clause|privileged/);
    expect(sdk.captureException).toHaveBeenCalledWith(error);
  });

  it("carries the stage trail as breadcrumbs of labels", () => {
    const scope = scopeStub();
    withDiagnosticScope(() => {
      markStage("seal-recover");
      markStage("Not A Label With Content");
      reportError(new Error("x"), { tags: { operation: "a.b" } });
    });
    expect(scope.addBreadcrumb.mock.calls).toEqual([
      [{ category: "litt.stage", message: "seal-recover", level: "info" }],
    ]);
  });

  it("wraps a value that is not an Error, keeping the value out of the message", () => {
    scopeStub();
    reportError("document text", { tags: { operation: "a.b" } });
    const sent = (sdk.captureException.mock.calls as unknown as unknown[][])[0]![0] as Error;
    expect(sent).toBeInstanceOf(Error);
    expect(sent.message).not.toContain("document text");
  });

  it("sends a message report only with a source-authored label", () => {
    scopeStub();
    reportMessage("never_happens", { tags: { operation: "a.b" } });
    expect(sdk.captureMessage).toHaveBeenCalledWith("never_happens", "error");
    reportMessage("Some Sentence With Content", { tags: { operation: "a.b" } });
    expect(sdk.captureMessage).toHaveBeenLastCalledWith("report", "error");
  });

  it("never lets a failing SDK break the caller", () => {
    sdk.withScope.mockImplementation(() => {
      throw new Error("sdk down");
    });
    expect(reportError(new Error("x"))).toBeNull();
  });
});

describe("prepareEvent", () => {
  const exceptionEvent = (handled: boolean) =>
    ({ exception: { values: [{ type: "Error", mechanism: { type: "generic", handled } }] }, tags: {} }) as never;

  it("drops the automatic copy of a failure that was already reported", () => {
    const error = new Error("x");
    markErrorHandled(error);
    expect(prepareEvent(exceptionEvent(false), { originalException: error })).toBeNull();
    expect(prepareEvent(exceptionEvent(true), { originalException: error })).not.toBeNull();
    expect(prepareEvent(exceptionEvent(false), { originalException: new Error("other") })).not.toBeNull();
  });

  it("reads the fixed technical code of the original error", () => {
    const event = prepareEvent(exceptionEvent(true), {
      originalException: Object.assign(new Error("private"), { code: "ECONNRESET" }),
    }) as { tags: Record<string, unknown> };
    expect(event.tags).toMatchObject({ failure_code: "ECONNRESET", capture_source: "exception" });
  });
});
