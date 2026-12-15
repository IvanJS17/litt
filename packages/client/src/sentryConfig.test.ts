import { describe, expect, it } from "vitest";
import {
  SENTRY_DATA_COLLECTION,
  commonSentryOptions,
  parseSampleRate,
  sentryDsn,
  sentryEnvironment,
  sentryRelease,
  tracesSampleRate,
} from "./sentryConfig";

const DSN = "https://publickey@o1.ingest.example.test/42";

describe("sentryDsn: reporting is off unless a real DSN is given", () => {
  it.each([undefined, "", "   ", "not a dsn", "ftp://k@host/1", "https://host/42", "https://k@host/", "https://k@host/project"])(
    "%j is no DSN",
    (raw) => expect(sentryDsn(raw as string | undefined)).toBe(""),
  );

  it("accepts a DSN with a key and a numeric project", () => {
    expect(sentryDsn(`  ${DSN} `)).toBe(DSN);
    expect(sentryDsn("http://k@127.0.0.1:9000/1")).toBe("http://k@127.0.0.1:9000/1");
  });
});

describe("environment, release and sampling", () => {
  it("names the environment", () => {
    expect(sentryEnvironment(" staging ", false)).toBe("staging");
    expect(sentryEnvironment(undefined, true)).toBe("development");
    expect(sentryEnvironment("", false)).toBe("production");
  });

  it("takes the release from the build's commit", () => {
    expect(sentryRelease("3206B9179E0D21D3F7B5A6C4F1E8D9A0B1C2D3E4")).toBe("3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4");
    expect(sentryRelease("")).toBeUndefined();
    expect(sentryRelease("latest")).toBeUndefined();
    expect(sentryRelease(undefined)).toBeUndefined();
  });

  it("traces everything in development and a tenth in production", () => {
    expect(tracesSampleRate(undefined, true)).toBe(1);
    expect(tracesSampleRate(undefined, false)).toBe(0.1);
    expect(tracesSampleRate("0", false)).toBe(0);
    expect(tracesSampleRate("5", false)).toBe(1);
    expect(tracesSampleRate("-1", true)).toBe(0);
    expect(parseSampleRate("abc", 0.3)).toBe(0.3);
  });
});

describe("commonSentryOptions", () => {
  const options = commonSentryOptions({
    dsn: DSN,
    environment: "production",
    commit: "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4",
    tracesSampleRate: undefined,
    development: false,
  });

  it("collects nothing about people, requests or content", () => {
    expect(options.dataCollection).toEqual(SENTRY_DATA_COLLECTION);
    expect(options.dataCollection.userInfo).toBe(false);
    expect(options.dataCollection.cookies).toBe(false);
    expect(options.dataCollection.httpHeaders).toEqual({ request: false, response: false });
    expect(options.dataCollection.httpBodies).toEqual([]);
    expect(options.dataCollection.urlQueryParams).toBe(false);
    expect(options.dataCollection.stackFrameVariables).toBe(false);
    expect(options.dataCollection.frameContextLines).toBe(0);
  });

  it("has no replay, no profiling and no personal-data switch turned on", () => {
    for (const key of ["replaysSessionSampleRate", "replaysOnErrorSampleRate", "profilesSampleRate", "profileSessionSampleRate", "enableLogs", "sendDefaultPii"]) {
      expect(options).not.toHaveProperty(key);
    }
  });

  it("carries the release and the sampling", () => {
    expect(options).toMatchObject({ release: "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4", tracesSampleRate: 0.1, attachStacktrace: true });
    expect(commonSentryOptions({ dsn: DSN, environment: "development", commit: undefined, tracesSampleRate: undefined, development: true })).not.toHaveProperty("release");
  });
});
