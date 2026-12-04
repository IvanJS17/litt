// Shared logging helpers. Three modules carried a byte-identical copy of
// `devLog` (a fourth, lib/chat/types.ts, exported the copy the chat tree
// imports); this is the single definition they all use.

import { inspect } from "node:util";
import { diagnosticErrorTags } from "./observability/diagnostics";

// Registry markers also match errors from another copy of the SDK.
const AI_SDK_ERROR = Symbol.for("vercel.ai.error");
const AI_GATEWAY_ERROR = Symbol.for("vercel.ai.gateway.error");

// An SDK class name such as AI_JSONParseError; anything else is not printed.
const SDK_ERROR_NAME = /^[A-Za-z_]{1,64}$/;

// Structured clone (worker threads, postMessage) keeps an error's own fields
// and stack but not its registry marker, and turns its name into "Error". The
// copy still opens its stack with the SDK class name: AI_APICallError, ...,
// or the gateway's Gateway...Error. The class name comes first in the stack, so
// no message text can put itself there.
const COPIED_SDK_CLASS = /^(AI_[A-Za-z]{1,60}|Gateway[A-Za-z]{0,60}Error)(?=:|\s|$)/;

function copiedSdkClass(error: object): string | undefined {
  const { name, stack } = error as { name?: unknown; stack?: unknown };
  if (typeof name === "string" && COPIED_SDK_CLASS.test(name)) return name;
  if (typeof stack !== "string") return undefined;
  return COPIED_SDK_CLASS.exec(stack)?.[1];
}

/**
 * A log-safe stand-in for an AI SDK or gateway error, including a copy of one
 * that crossed a thread, or undefined for any other value. Provider errors and
 * their causes can contain prompts, model output, headers and request URLs, so
 * only the class name and allowlisted diagnostic tags survive.
 */
export function redactedProviderError(error: unknown): string | undefined {
  if (error === null || typeof error !== "object") return undefined;
  const marked = error as Record<symbol, unknown>;
  const isMarked = marked[AI_SDK_ERROR] === true || marked[AI_GATEWAY_ERROR] === true;
  const copiedClass = isMarked ? undefined : copiedSdkClass(error);
  if (!isMarked && copiedClass === undefined) return undefined;
  const name = copiedClass ?? (error as { name?: unknown }).name;
  const label =
    typeof name === "string" && SDK_ERROR_NAME.test(name)
      ? `AI provider error ${name}`
      : "AI provider error";
  // A copy's name is "Error", which the tags read the failure class from.
  return `${label} ${inspect(diagnosticErrorTags(error, copiedClass))}`;
}

/** Stack frames of an error, without the header line that repeats its message. */
function stackFrames(error: Error): string[] {
  const { stack, message } = error;
  if (typeof stack !== "string" || typeof message !== "string") return [];
  const end = stack.indexOf(message);
  // A message edited after the stack was captured cannot be cut out: print none.
  if (end < 0) return [];
  return stack
    .slice(end + message.length)
    .split("\n")
    .filter((line) => /^\s+at \S/.test(line));
}

/**
 * Redact AI SDK errors wherever the process logs one. Every console.* call
 * formats its arguments with util.inspect, so this hook is the single choke
 * point, including for a provider error nested as the cause of our own
 * error. The Error object is untouched; any other error prints as before
 * (returning `this` tells inspect to use its default formatting). Each
 * process and worker thread has its own Error.prototype and installs this
 * from its entry point (src/logRedaction.ts).
 */
export function installErrorLogRedaction(): void {
  Object.defineProperty(Error.prototype, inspect.custom, {
    value(this: Error) {
      const redacted = redactedProviderError(this);
      return redacted === undefined
        ? this
        : [redacted, ...stackFrames(this)].join("\n");
    },
    configurable: true,
    writable: true,
    enumerable: false,
  });
}

/**
 * Exported for call sites that gate WORK (extra lookups, payload assembly)
 * behind dev mode, not just the log line itself.
 */
export const isDev = process.env.NODE_ENV !== "production";

/**
 * Verbose tracing that is only useful while developing. Silent in production,
 * so call sites can log request/response shapes without a runtime cost or a
 * noisy production log.
 */
export const devLog = (...args: Parameters<typeof console.log>) => {
  if (isDev) console.log(...args);
};

/**
 * Always-on error log, tagged with the subsystem that produced it, so a
 * failure can be traced to the subsystem that raised it without every call
 * site inventing its own prefix format.
 */
export function logError(
  scope: string,
  err: unknown,
  ctx?: Record<string, unknown>,
) {
  const tag = `[${scope}]`;
  if (ctx) console.error(tag, err, ctx);
  else console.error(tag, err);
}

/**
 * The backend's logger for lines that are not errors: `log.warn("dbq", "poll
 * failed", error)` prints exactly what `console.warn("[dbq] poll failed",
 * error)` does, and nothing leaves the process. `detail` goes through the same
 * error redaction as every other console call. An error that needs attention
 * goes to reportError (lib/observability/report.ts) instead.
 */
function write(
  print: (...args: unknown[]) => void,
  scope: string,
  message: string,
  detail: unknown[],
): void {
  print(`[${scope}] ${message}`, ...detail);
}

export const log = {
  info: (scope: string, message: string, ...detail: unknown[]) =>
    write(console.log, scope, message, detail),
  warn: (scope: string, message: string, ...detail: unknown[]) =>
    write(console.warn, scope, message, detail),
};

/**
 * Resolves once what has been printed so far is written, or after
 * `timeoutMs`. For shutdown only: on a pipe stdout is asynchronous and
 * process.exit() discards what is still queued.
 */
export function drainStdout(timeoutMs = 1_000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    timer.unref?.();
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    try {
      process.stdout.write("", done);
    } catch {
      done();
    }
  });
}
