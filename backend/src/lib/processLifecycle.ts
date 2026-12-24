// Boot-failure and graceful-shutdown mechanics for the API entrypoint
// (src/index.ts). They live here, with their side effects injected, because
// index.ts starts a server and registers signal handlers at import time and
// so cannot be exercised by a unit test.

import type { Server } from "node:http";
import { httpServerLimits, type HttpServerLimits } from "./runtimeConfig";
import { flushReports, reportError } from "./observability/report";
import { redactedError } from "./safeError";

export interface LifecycleEffects {
  /** Operator-facing log line. */
  logError: (...args: unknown[]) => void;
  logInfo: (...args: unknown[]) => void;
  exit: (code: number) => void;
}

export const processEffects: LifecycleEffects = {
  logError: (...args) => console.error(...args),
  logInfo: (...args) => console.log(...args),
  exit: (code) => process.exit(code),
};

/**
 * Tell the operator why the boot failed and exit 1.
 *
 * The Error OBJECT goes to console.error, not just its message: the log line
 * keeps the stack and the structured `code` (EADDRINUSE, configuration_invalid)
 * an operator greps for.
 */
export async function failBoot(
  err: unknown,
  stage: string,
  effects: LifecycleEffects = processEffects,
): Promise<void> {
  effects.logError("Mike backend failed to start:", { stage, err });
  effects.exit(1);
}

interface Listenable {
  listen(port: number | string, callback: (error?: Error) => void): Server;
  listen(
    port: number | string,
    host: string,
    callback: (error?: Error) => void,
  ): Server;
}

/**
 * Bind the HTTP port, failing the boot when binding fails.
 *
 * Express 5 hands a listen error (EADDRINUSE, EACCES) to the listen callback
 * instead of throwing. Treating that callback as "listening" left a process
 * that bound nothing yet logged "running", started its workers and stayed up
 * until someone stopped it — at which point closing the never-opened server
 * failed with ERR_SERVER_NOT_RUNNING and was filed as a shutdown error.
 */
export function listenOrFail(
  app: Listenable,
  port: number | string,
  onListening: () => void,
  effects: LifecycleEffects = processEffects,
  host?: string,
  limits: HttpServerLimits = httpServerLimits(),
): Server {
  const onListen = (error?: Error) => {
    if (error) {
      void failBoot(error, "listen", effects);
      return;
    }
    onListening();
  };
  const server = host
    ? app.listen(port, host, onListen)
    : app.listen(port, onListen);
  applyHttpServerLimits(server, limits);
  return server;
}

/**
 * Stop accepting connections and wait for in-flight requests to drain.
 * A server that is not running (never bound, or already closed) is already
 * in the state shutdown wants, so that is success rather than an error.
 */
export function closeHttpServer(
  server: Pick<Server, "close"> | null,
): Promise<void> {
  if (!server) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close((err) => {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (!err || code === "ERR_SERVER_NOT_RUNNING") {
        resolve();
      } else {
        reject(err);
      }
    });
  });
}

// Effects whose process has met an unexpected error: that outcome decides the
// exit code, whatever else (a termination signal) runs during the wind-down.
const crashed = new WeakSet<LifecycleEffects>();

/** True once an unexpected error has started the wind-down of this process. */
export function unexpectedErrorSeen(
  effects: LifecycleEffects = processEffects,
): boolean {
  return crashed.has(effects);
}

export interface ShutdownOptions {
  closeServer: () => Promise<void>;
  stopBackgroundWork: () => Promise<void>;
  /** Called once, before anything is stopped (e.g. to silence respawns). */
  onStart?: () => void;
  timeoutMs?: number;
  effects?: LifecycleEffects;
}

/**
 * Graceful shutdown: stop accepting connections, let in-flight requests
 * drain, stop background work, exit 0. Idempotent: a second
 * signal (Ctrl-C twice, SIGINT then SIGTERM from a supervisor) while the
 * first shutdown is running is ignored rather than racing it. A genuine
 * failure is still logged with the step that failed.
 */
export function createShutdown({
  closeServer,
  stopBackgroundWork,
  onStart,
  timeoutMs = 15_000,
  effects = processEffects,
}: ShutdownOptions): (signal: string) => Promise<void> {
  let started = false;
  return async (signal) => {
    // After an unexpected error the exit is the error's: exit code 1.
    if (started || unexpectedErrorSeen(effects)) return;
    started = true;
    onStart?.();
    effects.logInfo(`Shutting down gracefully (${signal})`);
    const forceExit = setTimeout(() => {
      effects.logError("Graceful shutdown timed out — forcing exit");
      effects.exit(1);
    }, timeoutMs);
    forceExit.unref();
    let stage = "shutdown-http";
    try {
      await closeServer();
      stage = "shutdown-workers";
      await stopBackgroundWork();
      // Events still queued for Sentry leave before the process does.
      await flushReports();
      clearTimeout(forceExit);
      effects.logInfo("Shutdown complete");
      effects.exit(unexpectedErrorSeen(effects) ? 1 : 0);
    } catch (err) {
      clearTimeout(forceExit);
      effects.logError("Error during graceful shutdown", { stage, err });
      effects.exit(1);
    }
  };
}

export interface UnexpectedErrorOptions {
  /**
   * Best-effort wind-down (close the server, stop background work). It must
   * not exit the process: the exit code is decided here.
   */
  stop?: () => Promise<void>;
  effects?: LifecycleEffects;
  /** Where the two events are listened for: the process, or an emitter in a test. */
  target?: {
    on(
      event: "uncaughtException" | "unhandledRejection",
      listener: (error: unknown) => void,
    ): unknown;
  };
  /** How long the wind-down may take before the process exits regardless. */
  deadlineMs?: number;
}

// A rejection can carry anything. A value that is not an Error would be written
// with all of its fields, so only its redacted form is.
function loggable(value: unknown): unknown {
  return value instanceof Error ? value : redactedError(value);
}

/**
 * The one handler for an uncaught exception or an unhandled promise rejection,
 * for the API process and the worker process alike. The state after such an
 * error is unknown, so the process does not carry on: the error goes through
 * the sanitized report and, for the local log, to console.error (which the
 * entry points' log redaction covers), the wind-down gets a short deadline, and the process
 * exits non-zero so its supervisor starts a fresh one.
 */
export function installUnexpectedErrorHandlers({
  stop,
  effects = processEffects,
  target = process,
  deadlineMs = 5_000,
}: UnexpectedErrorOptions = {}): void {
  let first: unknown;
  let furtherLogged = false;
  const handle = (error: unknown) => {
    if (unexpectedErrorSeen(effects)) {
      // The wind-down is already running and is not restarted; a later error
      // is still written to the log, once. The first error arriving again (an
      // exception that is also a rejection) is not a further one.
      if (!furtherLogged && error !== first) {
        furtherLogged = true;
        try {
          effects.logError("[process] further unexpected error", loggable(error));
        } catch {
          // Logging must not stop the exit.
        }
      }
      return;
    }
    crashed.add(effects);
    first = error;
    try {
      reportError(error, {
        level: "fatal",
        tags: { component: "process", operation: "process.unexpected_error" },
      });
      // The report line is sanitized; an Error keeps its local detail in the
      // log (the error log redaction applies to it).
      effects.logError("[process] unexpected error", loggable(error));
    } catch {
      // Reporting must not stop the exit.
    }
    const deadline = setTimeout(() => effects.exit(1), deadlineMs);
    void Promise.resolve()
      .then(() => stop?.())
      .catch(() => {})
      .then(() => flushReports())
      .finally(() => {
        clearTimeout(deadline);
        effects.exit(1);
      });
  };
  target.on("uncaughtException", handle);
  target.on("unhandledRejection", handle);
}

/** How often the server looks for connections past their timeouts. */
export function connectionsCheckingIntervalMs(headersTimeoutMs: number): number {
  return Math.min(5_000, Math.ceil(headersTimeoutMs / 4));
}

/** Set the server's own limits instead of relying on the runtime's defaults. */
export function applyHttpServerLimits(
  server: Server,
  limits: HttpServerLimits,
): void {
  server.headersTimeout = limits.headersTimeoutMs;
  // Node closes a late connection only when it next checks (every 30 s unless
  // told otherwise), so the check follows the header timeout: a connection that
  // sends no headers gives its place back soon after it. Read by Node when the
  // server starts listening.
  (server as Server & { connectionsCheckingInterval: number }).connectionsCheckingInterval =
    connectionsCheckingIntervalMs(limits.headersTimeoutMs);
  server.requestTimeout = limits.requestTimeoutMs;
  server.keepAliveTimeout = limits.keepAliveTimeoutMs;
  server.maxConnections = limits.maxConnections;
}
