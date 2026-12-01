import http from "node:http";
import { describe, expect, it } from "vitest";
import { applyHttpServerLimits } from "../processLifecycle";
import {
  httpServerLimits,
  validateRuntimeConfiguration,
} from "../runtimeConfig";

const validEnv = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "publishable-key",
  SUPABASE_SECRET_KEY: "service-role-key",
} as NodeJS.ProcessEnv;

describe("httpServerLimits", () => {
  it("defaults keep Node's header and request timeouts and outlast the proxy's idle connections", () => {
    const limits = httpServerLimits({});
    expect(limits.headersTimeoutMs).toBe(60_000);
    expect(limits.requestTimeoutMs).toBe(300_000);
    // The proxy keeps an idle upstream connection for 2 minutes by default.
    expect(limits.keepAliveTimeoutMs).toBeGreaterThan(120_000);
    expect(limits.maxConnections).toBe(10_000);
  });

  it("reads each limit from its setting", () => {
    expect(
      httpServerLimits({
        HTTP_HEADERS_TIMEOUT_MS: "30000",
        HTTP_REQUEST_TIMEOUT_MS: "600000",
        HTTP_KEEP_ALIVE_TIMEOUT_MS: "200000",
        HTTP_MAX_CONNECTIONS: "500",
      }),
    ).toEqual({
      headersTimeoutMs: 30_000,
      requestTimeoutMs: 600_000,
      keepAliveTimeoutMs: 200_000,
      maxConnections: 500,
    });
  });

  it.each([
    "HTTP_HEADERS_TIMEOUT_MS",
    "HTTP_REQUEST_TIMEOUT_MS",
    "HTTP_KEEP_ALIVE_TIMEOUT_MS",
    "HTTP_MAX_CONNECTIONS",
  ])("%s is refused at start unless it is a positive whole number", (name) => {
    for (const bad of ["0", "-5", "1.5", "10k", "1e3", "abc"]) {
      expect(() =>
        validateRuntimeConfiguration({ ...validEnv, [name]: bad }),
      ).toThrow(name);
    }
    expect(() =>
      validateRuntimeConfiguration({ ...validEnv, [name]: "90000" }),
    ).not.toThrow();
    expect(() => validateRuntimeConfiguration(validEnv)).not.toThrow();
  });

  it("refuses a request timeout shorter than the header timeout", () => {
    expect(() =>
      validateRuntimeConfiguration({
        ...validEnv,
        HTTP_HEADERS_TIMEOUT_MS: "90000",
        HTTP_REQUEST_TIMEOUT_MS: "30000",
      }),
    ).toThrow("HTTP_REQUEST_TIMEOUT_MS");
  });
});

describe("applyHttpServerLimits", () => {
  it("puts the values on the server object", () => {
    const server = http.createServer();
    applyHttpServerLimits(server, {
      headersTimeoutMs: 31_000,
      requestTimeoutMs: 301_000,
      keepAliveTimeoutMs: 125_000,
      maxConnections: 777,
    });
    expect(server.headersTimeout).toBe(31_000);
    expect(server.requestTimeout).toBe(301_000);
    expect(server.keepAliveTimeout).toBe(125_000);
    expect(server.maxConnections).toBe(777);
  });
});
