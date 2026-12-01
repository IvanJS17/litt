import http from "node:http";
import { describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { applyHttpServerLimits, listenOrFail } from "../processLifecycle";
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
  it("defaults keep Node's header and request timeouts and set a keep-alive above two minutes", () => {
    const limits = httpServerLimits({});
    expect(limits.headersTimeoutMs).toBe(60_000);
    expect(limits.requestTimeoutMs).toBe(300_000);
    // The same default as the add-in host, whose proxy keeps an idle connection for 2 minutes.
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

  it.each([
    "HTTP_HEADERS_TIMEOUT_MS",
    "HTTP_REQUEST_TIMEOUT_MS",
    "HTTP_KEEP_ALIVE_TIMEOUT_MS",
    "HTTP_MAX_CONNECTIONS",
  ])("%s above what a Node timer holds (2147483647) is refused at start", (name) => {
    expect(() =>
      validateRuntimeConfiguration({ ...validEnv, [name]: "2147483648" }),
    ).toThrow(name);
    expect(() =>
      validateRuntimeConfiguration({ ...validEnv, [name]: "3000000000" }),
    ).toThrow(name);
    expect(() =>
      validateRuntimeConfiguration({
        ...validEnv,
        HTTP_REQUEST_TIMEOUT_MS: "2147483647",
        [name]: "2147483647",
      }),
    ).not.toThrow();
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

describe("listenOrFail", () => {
  it("applies the limits to the server it returns", async () => {
    const onListening = vi.fn();
    const effects = { logError: vi.fn(), logInfo: vi.fn(), exit: vi.fn() };
    const server = listenOrFail(
      express(),
      0,
      onListening,
      effects,
      "127.0.0.1",
      {
        headersTimeoutMs: 31_000,
        requestTimeoutMs: 301_000,
        keepAliveTimeoutMs: 126_000,
        maxConnections: 778,
      },
    );
    try {
      await vi.waitFor(() => expect(onListening).toHaveBeenCalledOnce());
      expect((server.address() as AddressInfo).port).toBeGreaterThan(0);
      expect(server.headersTimeout).toBe(31_000);
      expect(server.requestTimeout).toBe(301_000);
      expect(server.keepAliveTimeout).toBe(126_000);
      expect(server.maxConnections).toBe(778);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
