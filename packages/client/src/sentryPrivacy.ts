/**
 * The last boundary before anything leaves for LiTT's own Sentry project.
 *
 * It sits on the SDK transport, after every processor and integration and
 * before serialization, and REBUILDS each outgoing item from an allowlist
 * instead of scrubbing it: a field the rebuild does not name is not sent, so
 * a new SDK feature, integration or default cannot add data to an event.
 *
 *   - error events: tags and ids through ./diagnostics (the same allowlist the
 *     `[report]` log line uses), the exception TYPE (never its message), code
 *     locations (repository-relative paths and function names, no local
 *     variables, no source lines), the stage trail, release and environment;
 *   - transactions (tracing): a route pattern, fixed operation names and
 *     timings; no span descriptions, no request data;
 *   - every other envelope item (sessions, replays, profiles, logs, metrics,
 *     attachments, client reports) is dropped, whatever enabled it.
 *
 * Never infer whether arbitrary text is PII: nothing free-form survives.
 * Mirrored byte for byte in packages/client/src/sentryPrivacy.ts (the backend
 * cannot import the packages tree); sentryMirror.test.ts fails the moment the
 * two copies differ, so edit both or neither.
 */
import {
  DIAGNOSTIC_VOCABULARY,
  ID_KEYS,
  UUID,
  diagnosticRoute,
  diagnosticTags,
  isDiagnosticLabel,
} from "./diagnostics";

type RecordValue = Record<string, unknown>;
type Envelope = [
  RecordValue,
  Array<[{ type: string; [key: string]: unknown }, unknown]>,
];
interface Transport {
  send(envelope: Envelope): PromiseLike<unknown>;
}

const HEX_ID = /^[0-9a-f]{16,32}$/i;
const LEVELS = new Set("fatal error warning info debug".split(" "));
const HTTP_METHODS = DIAGNOSTIC_VOCABULARY.http_method!;
/** Static exception identifiers are trusted under the source contract, not because of this syntax check. */
const ERROR_TYPE =
  /^[A-Z][A-Za-z0-9]{1,60}(?:Error|Warning|Exception)$|^(?:Error|Warning)$/;
// A DOMException's constructor is always DOMException; its spec-defined name is
// what tells failures apart. The caller can pass any name, so only these pass.
const DOM_EXCEPTION_NAMES = new Set(
  "AbortError NotFoundError NotAllowedError NotSupportedError InvalidStateError SecurityError NetworkError TimeoutError QuotaExceededError DataCloneError HierarchyRequestError SyntaxError".split(
    " ",
  ),
);
/** Stack-frame function names as V8 prints them; kept only for frames in our own files. */
const FUNCTION_NAME =
  /^(?:async |new )?[A-Za-z_$<][\w$<>]{0,60}(?:\.[A-Za-z_$<][\w$<>]{0,60}){0,6}(?: \[as [\w$]{1,60}\]| \(index \d{1,6}\))?$/;
const REPOSITORY_FRAME = /^(?:backend|frontend|word-addin|packages|src|dist)\//;
const OPERATION = /^[a-z][a-z0-9._-]{0,40}$/;
const STAGE_CATEGORY = "litt.stage";
const SPAN_STATUS = new Set(
  "ok cancelled unknown invalid_argument deadline_exceeded not_found already_exists permission_denied resource_exhausted failed_precondition aborted out_of_range unimplemented internal_error unavailable data_loss unauthenticated".split(
    " ",
  ),
);

function record(value: unknown): RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
}

function isRepositoryFrame(filename: string): boolean {
  return (
    REPOSITORY_FRAME.test(filename) &&
    !filename.split("/").includes("node_modules")
  );
}

function domExceptionName(error: unknown): string | undefined {
  try {
    if (
      typeof DOMException === "function" &&
      error instanceof DOMException &&
      DOM_EXCEPTION_NAMES.has(error.name)
    ) {
      return error.name;
    }
  } catch {
    /* A host object must not break reporting. */
  }
  return undefined;
}

/** The browser SDK turns a stackless DOMException into a synthetic message. */
export function restoreDomExceptionType(
  event: {
    message?: string;
    exception?: { values?: Array<{ type?: string }> };
  },
  original: unknown,
): void {
  const name = domExceptionName(original);
  if (!name) return;
  const values = event.exception?.values;
  if (values?.length) values[values.length - 1]!.type = name;
  else event.exception = { values: [{ type: name }] };
  // This is an exception, even when its only frames came from captureException.
  delete event.message;
}

/** Stack locations are code, never the document currently being processed. */
function codePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.split(/[?#]/)[0]!.replace(/\\/g, "/");
  // Node builtins (`node:internal/process/warning`) are code, not the installation.
  if (/^node:[a-z_]+(?:\/[a-z_]+)*$/.test(clean)) return clean;
  const bundle = clean.match(
    /(?:^|\/)((?:taskpane|commands|oauth-dialog|\d+)(?:\.[0-9a-f]{8})?\.js)$/,
  );
  if (bundle) return bundle[1];
  const start = clean.search(
    /(?:^|\/)(?:backend|frontend|word-addin|packages|src|dist|node_modules|_next)\//,
  );
  const path = start >= 0 ? clean.slice(start).replace(/^\//, "") : clean;
  if (
    !/^(?:(?:backend|frontend|word-addin|packages|src|dist|node_modules|_next)\/|\.\/|webpack(?:-internal)?:\/\/)/.test(
      path,
    )
  ) {
    return undefined;
  }
  return /^[\w@./()[\]~!:+ -]+\.[cm]?[jt]sx?$/.test(path) ? path : undefined;
}

/**
 * Sentry uses Error.name, which some SDKs populate from upstream responses.
 * Keep actual constructor identifiers instead of trusting that mutable text.
 * Causes are inspected locally; their messages and properties are never copied.
 */
export function retainExceptionTypes(
  values: Array<{ type?: string }> | undefined,
  originals: unknown[],
  warningName?: unknown,
): void {
  const types = new Set(["Error"]);
  const pending = [...originals];
  const seen = new Set<object>();
  for (let n = 0; pending.length && n < 20; n++) {
    const candidate = pending.shift();
    if (!candidate || typeof candidate !== "object" || seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    try {
      if (candidate instanceof Error) {
        const constructor = Object.getPrototypeOf(candidate)?.constructor;
        if (typeof constructor === "function" && ERROR_TYPE.test(constructor.name)) {
          types.add(constructor.name);
        }
      }
      const domName = domExceptionName(candidate);
      if (domName) types.add(domName);
      const item = candidate as RecordValue;
      if (item.cause) pending.push(item.cause);
      if (item.lastError) pending.push(item.lastError);
      if (item.error) pending.push(item.error);
      if (Array.isArray(item.errors)) pending.push(...item.errors.slice(0, 5));
    } catch {
      /* Host errors and proxies must not break reporting. */
    }
  }
  // Node intentionally puts its fixed warning category in Error.name.
  if (
    typeof warningName === "string" &&
    DIAGNOSTIC_VOCABULARY.warning_name!.has(warningName)
  ) {
    types.add(warningName);
  }
  for (const value of values ?? []) {
    if (!value.type || !types.has(value.type)) value.type = "Error";
  }
}

function framesFor(value: unknown): RecordValue[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-100).flatMap((raw) => {
    const frame = record(raw);
    const filename = codePath(frame.filename) ?? codePath(frame.abs_path);
    if (!filename) return [];
    const out: RecordValue = { filename };
    // abs_path/debug ids are needed to match uploaded source maps.
    if (codePath(frame.abs_path)) out.abs_path = codePath(frame.abs_path);
    for (const key of ["lineno", "colno"]) {
      if (Number.isSafeInteger(frame[key]) && Number(frame[key]) >= 0) {
        out[key] = frame[key];
      }
    }
    if (typeof frame.in_app === "boolean") out.in_app = frame.in_app;
    // The function name says which of a file's throws fired; it is an
    // identifier in our source, the same class of data as the path.
    if (
      isRepositoryFrame(filename) &&
      frame.in_app !== false &&
      typeof frame.function === "string" &&
      FUNCTION_NAME.test(frame.function) &&
      !/\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|rtf|odt|html?)$/i.test(frame.function)
    ) {
      out.function = frame.function;
    }
    // Source snippets, local variables and SDK frame extras are omitted.
    return [out];
  });
}

function sourceMapImages(value: unknown): RecordValue | undefined {
  const images = record(value).images;
  if (!Array.isArray(images)) return undefined;
  const safe = images.flatMap((raw) => {
    const image = record(raw);
    const code_file = codePath(image.code_file);
    return image.type === "sourcemap" &&
      typeof image.debug_id === "string" &&
      UUID.test(image.debug_id) &&
      code_file
      ? [{ type: "sourcemap", code_file, debug_id: image.debug_id }]
      : [];
  });
  return safe.length ? { images: safe } : undefined;
}

/** Release and environment are operator-supplied build configuration, never request data. */
function buildIdentity(event: RecordValue, out: RecordValue): void {
  for (const key of ["release", "environment"]) {
    if (typeof event[key] === "string" && /^[\w@.+/-]{1,100}$/.test(event[key])) {
      out[key] = event[key];
    }
  }
}

/** Broad software versions aid reproduction without user-agent strings or devices. */
function softwareContexts(event: RecordValue): RecordValue | undefined {
  const names: Record<string, ReadonlySet<string>> = {
    browser: new Set([
      "Chrome",
      "Chrome Mobile",
      "Edge",
      "Firefox",
      "Safari",
      "Mobile Safari",
      "Opera",
    ]),
    runtime: new Set(["node", "Node.js"]),
  };
  const contexts: RecordValue = {};
  for (const [key, allowed] of Object.entries(names)) {
    const software = record(record(event.contexts)[key]);
    if (typeof software.name !== "string" || !allowed.has(software.name)) continue;
    const version =
      typeof software.version === "string" &&
      /^v?\d+(?:\.\d+){0,3}$/.test(software.version) &&
      software.version.length < 30
        ? software.version
        : undefined;
    contexts[key] = { name: software.name, ...(version ? { version } : {}) };
  }
  return Object.keys(contexts).length ? contexts : undefined;
}

export function diagnosticEvent(value: unknown): RecordValue {
  const event = record(value);
  const tags = diagnosticTags(event.tags);
  const out: RecordValue = { tags };
  const contexts = softwareContexts(event);
  if (contexts) out.contexts = contexts;
  if (typeof event.event_id === "string" && HEX_ID.test(event.event_id)) {
    out.event_id = event.event_id;
  }
  if (typeof event.timestamp === "number" && Number.isFinite(event.timestamp)) {
    out.timestamp = event.timestamp;
  }
  if (typeof event.level === "string" && LEVELS.has(event.level)) {
    out.level = event.level;
  }
  if (event.platform === "javascript" || event.platform === "node") {
    out.platform = event.platform;
  }
  buildIdentity(event, out);
  // The text of an event is built from labels, never copied from the error.
  const description = [
    tags.operation,
    tags.component ?? "application",
    tags.stage,
    tags.error_kind,
    tags.warning_name,
    tags.warning_code,
    tags.http_method,
    tags.http_route,
    tags.http_status,
    tags.error_code,
    tags.office_code,
    tags.failure_code,
    tags.storage_operation,
    tags.provider_error,
    tags.provider_error_type,
    tags.provider_reason,
    tags.dependency_status,
  ]
    .filter((v) => v !== undefined)
    .join(" / ");
  const values = record(event.exception).values;
  const exceptionValues = Array.isArray(values) ? values : [];
  // attachStacktrace gives captureMessage() a synthetic exception whose value
  // is the message text: still a message event, with the synthetic frames.
  const syntheticMessage =
    typeof event.message === "string" &&
    exceptionValues.length > 0 &&
    exceptionValues.every(
      (raw) => record(record(raw).mechanism).synthetic === true,
    );
  if (exceptionValues.length && !syntheticMessage) {
    out.exception = {
      values: exceptionValues.slice(0, 10).map((raw) => {
        const exception = record(raw);
        const type =
          typeof exception.type === "string" && ERROR_TYPE.test(exception.type)
            ? exception.type
            : "Error";
        const safe: RecordValue = { type, value: `Failure in ${description}` };
        const frames = framesFor(record(exception.stacktrace).frames);
        if (frames.length) safe.stacktrace = { frames };
        const handled = record(exception.mechanism).handled;
        if (typeof handled === "boolean") {
          safe.mechanism = { type: "generic", handled };
        }
        return safe;
      }),
    };
  } else {
    out.message = `Failure in ${description}`;
    const frames = framesFor(record(event.stacktrace).frames);
    if (syntheticMessage) {
      for (const raw of exceptionValues.slice(0, 10)) {
        frames.push(...framesFor(record(record(raw).stacktrace).frames));
      }
    }
    if (frames.length) out.stacktrace = { frames };
  }
  // Group by code location and controlled operation, never arbitrary text.
  out.fingerprint = [
    "{{ default }}",
    ...[
      tags.operation,
      tags.error_kind,
      tags.job_kind,
      tags.component ?? "application",
      tags.stage,
      tags.http_route,
      tags.http_status,
      tags.failure_code,
      tags.provider_error,
      tags.dependency_status,
      tags.warning_name,
      tags.warning_code,
      tags.provider_error_type,
      tags.provider_reason,
    ].map((v) => String(v ?? "")),
  ];
  // The path the request took before it failed: stage names only (our labels,
  // pushed by markStage), newest last, never a message or data.
  const crumbs = Array.isArray(event.breadcrumbs) ? event.breadcrumbs : [];
  const trail = crumbs
    .flatMap((raw) => {
      const crumb = record(raw);
      if (crumb.category !== STAGE_CATEGORY || !isDiagnosticLabel(crumb.message)) {
        return [];
      }
      const kept: RecordValue = { category: STAGE_CATEGORY, message: crumb.message };
      if (typeof crumb.timestamp === "number" && Number.isFinite(crumb.timestamp)) {
        kept.timestamp = crumb.timestamp;
      }
      return [kept];
    })
    .slice(-20);
  if (trail.length) out.breadcrumbs = trail;
  const extra: RecordValue = {};
  for (const [key, entry] of Object.entries(record(event.extra))) {
    if (ID_KEYS.has(key) && typeof entry === "string" && UUID.test(entry)) {
      extra[key] = entry;
    }
  }
  if (Object.keys(extra).length) out.extra = extra;
  const debugMeta = sourceMapImages(event.debug_meta);
  if (debugMeta) out.debug_meta = debugMeta;
  return out;
}

function timestampOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function spanFor(value: unknown): RecordValue | undefined {
  const span = record(value);
  const start = timestampOf(span.start_timestamp);
  const end = timestampOf(span.timestamp);
  if (
    typeof span.span_id !== "string" ||
    !HEX_ID.test(span.span_id) ||
    typeof span.trace_id !== "string" ||
    !HEX_ID.test(span.trace_id) ||
    start === undefined ||
    end === undefined
  ) {
    return undefined;
  }
  const out: RecordValue = {
    span_id: span.span_id,
    trace_id: span.trace_id,
    start_timestamp: start,
    timestamp: end,
  };
  if (typeof span.parent_span_id === "string" && HEX_ID.test(span.parent_span_id)) {
    out.parent_span_id = span.parent_span_id;
  }
  // An operation name is a fixed word (`http.client`, `db`). The description,
  // which carries URLs and SQL, and the span data are never sent.
  if (typeof span.op === "string" && OPERATION.test(span.op)) out.op = span.op;
  if (typeof span.status === "string" && SPAN_STATUS.has(span.status)) {
    out.status = span.status;
  }
  return out;
}

/** A transaction as timings and a route pattern: no span descriptions, data or measurements. */
export function diagnosticTransaction(value: unknown): RecordValue {
  const event = record(value);
  const out: RecordValue = { type: "transaction", tags: diagnosticTags(event.tags) };
  const name = typeof event.transaction === "string" ? event.transaction : "";
  const method = /^([A-Z]+) /.exec(name)?.[1];
  out.transaction = `${method && HTTP_METHODS.has(method) ? `${method} ` : ""}${diagnosticRoute(name.replace(/^[A-Z]+ /, ""))}`;
  const contexts = softwareContexts(event);
  if (contexts) out.contexts = contexts;
  const trace = record(record(event.contexts).trace);
  const traceContext: RecordValue = {};
  for (const key of ["trace_id", "span_id", "parent_span_id"]) {
    const id = trace[key];
    if (typeof id === "string" && HEX_ID.test(id)) traceContext[key] = id;
  }
  if (typeof trace.op === "string" && OPERATION.test(trace.op)) {
    traceContext.op = trace.op;
  }
  if (typeof trace.status === "string" && SPAN_STATUS.has(trace.status)) {
    traceContext.status = trace.status;
  }
  if (typeof trace.origin === "string" && /^[a-z][a-z0-9._-]{0,60}$/.test(trace.origin)) {
    traceContext.origin = trace.origin;
  }
  out.contexts = { ...(out.contexts as RecordValue | undefined), trace: traceContext };
  if (typeof event.event_id === "string" && HEX_ID.test(event.event_id)) {
    out.event_id = event.event_id;
  }
  const start = timestampOf(event.start_timestamp);
  const end = timestampOf(event.timestamp);
  if (start !== undefined) out.start_timestamp = start;
  if (end !== undefined) out.timestamp = end;
  if (event.platform === "javascript" || event.platform === "node") {
    out.platform = event.platform;
  }
  buildIdentity(event, out);
  const spans = Array.isArray(event.spans) ? event.spans : [];
  out.spans = spans.slice(0, 100).flatMap((raw) => {
    const span = spanFor(raw);
    return span ? [span] : [];
  });
  return out;
}

/**
 * Only error events and transactions leave, each rebuilt field by field.
 * Everything else the SDK may produce (automatic sessions, replay, profiles,
 * logs, metrics, attachments, client reports) is dropped.
 */
export function diagnosticEnvelope(
  envelope: Envelope,
  destination?: string,
): Envelope | null {
  const items: Envelope[1] = envelope[1].flatMap(([header, payload]): Envelope[1] => {
    if (header.type === "event") return [[{ type: "event" }, diagnosticEvent(payload)]];
    if (header.type === "transaction") {
      return [[{ type: "transaction" }, diagnosticTransaction(payload)]];
    }
    return [];
  });
  if (!items.length) return null;
  const header: RecordValue = {};
  // A tunnel needs a DSN; use client configuration, never envelope input.
  if (destination && envelope[0].dsn !== undefined) header.dsn = destination;
  const id = envelope[0].event_id;
  if (typeof id === "string" && HEX_ID.test(id)) header.event_id = id;
  return [header, items];
}

/** Applies to browser, server, edge and add-in. */
export function privacyBoundaryIntegration(
  options: { acceptEvent?: (event: RecordValue) => boolean } = {},
) {
  return {
    name: "LittPrivacyBoundary",
    setup(client: {
      getTransport(): Transport | undefined;
      getDsn?(): {
        protocol: string;
        publicKey?: string;
        host: string;
        port?: string;
        path?: string;
        projectId: string;
      } | undefined;
    }) {
      const transport = client.getTransport();
      if (!transport) return;
      const send = transport.send.bind(transport);
      const dsn = client.getDsn?.();
      const destination = dsn?.publicKey
        ? `${dsn.protocol}://${dsn.publicKey}@${dsn.host}${dsn.port ? `:${dsn.port}` : ""}/${dsn.path ? `${dsn.path}/` : ""}${dsn.projectId}`
        : undefined;
      transport.send = (envelope) => {
        const safe = diagnosticEnvelope(envelope, destination);
        if (!safe) return Promise.resolve({});
        const items = safe[1].filter(
          ([header, payload]) =>
            header.type !== "event" ||
            (options.acceptEvent?.(record(payload)) ?? true),
        );
        if (!items.length) return Promise.resolve({});
        return send([safe[0], items]);
      };
    },
  };
}
