import { diagnosticErrorTags } from "./observability/diagnostics";

/** Diagnostics for credential-bearing integrations: never serialize provider
 * messages, response bodies, database details, URLs, or exception stacks. */
export function safeError(error: unknown): { category: string } {
    if (error instanceof TypeError) return { category: "type_error" };
    if (error instanceof SyntaxError) return { category: "invalid_response" };
    if (error instanceof Error) return { category: "operation_failed" };
    return { category: "unknown_failure" };
}

/** Stack frames of an error, without the header line that repeats its message. */
export function stackFrames(error: Error): string[] {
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

// SQLSTATE, PostgREST and errno-style codes are short fixed vocabulary; anything else called `code` may be free text.
const SHORT_CODE = /^[A-Za-z0-9_]{2,40}$/;
const CLASS_NAME = /^[A-Za-z_]{1,64}$/;
const FRAMES_LOGGED = 10;

/**
 * What a server log line may say about an error: its category and class name,
 * the allowlisted diagnostic codes, the dependency's short code and the places
 * it passed through. Never a message, `details`, `hint` or any other field of
 * the value or of its causes: those can quote a document, a row or a credential.
 */
export function redactedError(error: unknown): Record<string, unknown> {
    const out: Record<string, unknown> = {
        ...safeError(error),
        ...diagnosticErrorTags(error),
    };
    try {
        let current = error;
        for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
            const { code, cause } = current as { code?: unknown; cause?: unknown };
            if (out.code === undefined && typeof code === "string" && SHORT_CODE.test(code)) out.code = code;
            current = cause;
        }
        if (error instanceof Error) {
            const name = error.constructor?.name;
            if (name && CLASS_NAME.test(name)) out.name = name;
            const at = stackFrames(error).slice(0, FRAMES_LOGGED).map((frame) => frame.trim());
            if (at.length) out.at = at;
        }
    } catch {
        // A throwing accessor must not stop the log line.
    }
    return out;
}
