import * as Sentry from "@sentry/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  diagnosticEnvelope,
  diagnosticEvent,
  diagnosticTransaction,
  privacyBoundaryIntegration,
} from "./sentryPrivacy";
import { resetSentryForTests, captureReport } from "./sentry";
import { eventBudget } from "./sentryVolume";

// Everything below is content a legal platform must never send out.
const SECRETS = [
  "Acme SA de CV",
  "jane.doe@acme.example",
  "Contrato de arrendamiento",
  "cláusula quinta",
  "session=abc123",
  "Bearer eyJhbGciOiJIUzI1NiJ9",
  "sk-live-0123456789abcdef",
  "/home/ivan/clientes/Acme",
  "token=s3cr3t",
  "Jane Doe",
  "203.0.113.9",
];

function hostileEvent(): Record<string, unknown> {
  return {
    event_id: "0123456789abcdef0123456789abcdef",
    timestamp: 1_700_000_000.5,
    level: "error",
    platform: "node",
    release: "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4",
    environment: "production",
    server_name: "laptop-de-Jane-Doe",
    message: "Failed to parse Contrato de arrendamiento de Acme SA de CV",
    user: { id: "u1", email: "jane.doe@acme.example", username: "Jane Doe", ip_address: "203.0.113.9" },
    request: {
      url: "https://litt.example.test/api/projects/8f1c/documents?token=s3cr3t",
      method: "POST",
      data: { text: "cláusula quinta" },
      cookies: { session: "abc123" },
      headers: { cookie: "session=abc123", authorization: "Bearer eyJhbGciOiJIUzI1NiJ9" },
      query_string: "token=s3cr3t",
    },
    tags: {
      operation: "chat.turn",
      component: "chat",
      http_status: 500,
      http_route: "/api/projects/8f1c/documents/Contrato de arrendamiento",
      document_name: "Contrato de arrendamiento",
      client_email: "jane.doe@acme.example",
      error_code: "Acme SA de CV",
      request_id: "not-a-uuid with Acme SA de CV",
    },
    extra: {
      note: "cláusula quinta",
      document_id: "c1b2a3d4-1111-2222-3333-444455556666",
      file_name: "Contrato de arrendamiento.docx",
    },
    contexts: {
      device: { name: "Jane's MacBook" },
      os: { name: "Mac OS", version: "14" },
      runtime: { name: "node", version: "v22.23.4" },
      browser: { name: "Chrome", version: "126.0.1" },
      culture: { locale: "es-MX", timezone: "America/Mexico_City" },
    },
    breadcrumbs: [
      { category: "console", message: "loaded Contrato de arrendamiento", data: { arguments: ["Acme SA de CV"] } },
      { category: "http", data: { url: "https://x.example.test/?token=s3cr3t", method: "GET" } },
      { category: "litt.stage", message: "seal-recover", timestamp: 1_700_000_000 },
      { category: "litt.stage", message: "Acme SA de CV" },
    ],
    exception: {
      values: [
        {
          type: "ValidationError: Acme SA de CV",
          value: "jane.doe@acme.example sent Bearer eyJhbGciOiJIUzI1NiJ9 sk-live-0123456789abcdef",
          mechanism: { type: "generic", handled: true },
          stacktrace: {
            frames: [
              {
                filename: "/home/ivan/clientes/Acme/Contrato de arrendamiento.docx",
                abs_path: "/home/ivan/clientes/Acme/Contrato de arrendamiento.docx",
                function: "parse",
                lineno: 4,
              },
              {
                filename: "/app/dist/modules/chat/turn.js",
                abs_path: "file:///app/dist/modules/chat/turn.js",
                function: "runTurn",
                lineno: 120,
                colno: 7,
                in_app: true,
                vars: { text: "cláusula quinta" },
                pre_context: ["const secret = 'token=s3cr3t';"],
                context_line: "throw new Error('cláusula quinta');",
                post_context: ["next"],
              },
              {
                filename: "/app/node_modules/express/lib/router/layer.js",
                function: "handle",
                lineno: 3,
                in_app: false,
              },
            ],
          },
        },
      ],
    },
  };
}

describe("diagnosticEvent: an allowlist, not a scrubber", () => {
  const rebuilt = diagnosticEvent(hostileEvent());
  const text = JSON.stringify(rebuilt);

  it("leaves none of the content, credentials or people of the original", () => {
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/laptop-de|MacBook|America\/Mexico_City|es-MX/);
  });

  it("drops the request, the user, the server name, the extra payload and every free-form context", () => {
    for (const key of ["request", "user", "server_name", "contexts.device", "contexts.os", "contexts.culture"]) {
      const [head, tail] = key.split(".");
      const value = tail ? (rebuilt[head!] as Record<string, unknown> | undefined)?.[tail] : rebuilt[head!];
      expect(value, key).toBeUndefined();
    }
    expect(rebuilt.extra).toEqual({ document_id: "c1b2a3d4-1111-2222-3333-444455556666" });
  });

  it("keeps only allowlisted tags with allowlisted values", () => {
    expect(rebuilt.tags).toEqual({
      operation: "chat.turn",
      component: "chat",
      http_status: 500,
      http_route: "/api/projects/:id/documents/:id",
    });
  });

  it("builds the title and the exception text from labels, and keeps the exception type only as a class name", () => {
    expect(rebuilt.message).toBeUndefined();
    const [exception] = (rebuilt.exception as { values: Array<Record<string, any>> }).values;
    expect(exception.value).toBe("Failure in chat.turn / chat / /api/projects/:id/documents/:id / 500");
    expect(exception.type).toBe("Error");
    expect(exception.mechanism).toEqual({ type: "generic", handled: true });
  });

  it("keeps code locations only: no local variables, no source lines, no machine paths", () => {
    const [exception] = (rebuilt.exception as { values: Array<Record<string, any>> }).values;
    expect(exception.stacktrace.frames).toEqual([
      {
        filename: "dist/modules/chat/turn.js",
        abs_path: "dist/modules/chat/turn.js",
        function: "runTurn",
        lineno: 120,
        colno: 7,
        in_app: true,
      },
      { filename: "node_modules/express/lib/router/layer.js", lineno: 3, in_app: false },
    ]);
  });

  it("keeps only the stage trail of breadcrumbs, and only labels", () => {
    expect(rebuilt.breadcrumbs).toEqual([
      { category: "litt.stage", message: "seal-recover", timestamp: 1_700_000_000 },
    ]);
  });

  it("keeps software names and versions, release and environment", () => {
    expect(rebuilt.contexts).toEqual({
      runtime: { name: "node", version: "v22.23.4" },
      browser: { name: "Chrome", version: "126.0.1" },
    });
    expect(rebuilt).toMatchObject({
      release: "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4",
      environment: "production",
      level: "error",
      platform: "node",
    });
  });

  it("groups by controlled labels, never by message text", () => {
    expect(rebuilt.fingerprint).toEqual([
      "{{ default }}", "chat.turn", "", "", "chat", "", "/api/projects/:id/documents/:id", "500", "", "", "", "", "", "", "",
    ]);
  });
});

describe("diagnosticTransaction: timings and a route, nothing else", () => {
  const transaction = {
    type: "transaction",
    transaction: "POST /api/projects/8f1c/documents/Contrato de arrendamiento",
    event_id: "0123456789abcdef0123456789abcdef",
    start_timestamp: 1_700_000_000,
    timestamp: 1_700_000_001.5,
    release: "3206b9179e0d21d3f7b5a6c4f1e8d9a0b1c2d3e4",
    environment: "production",
    tags: { operation: "http.request", client_email: "jane.doe@acme.example" },
    user: { email: "jane.doe@acme.example" },
    request: { url: "https://litt.example.test/api?token=s3cr3t", headers: { cookie: "session=abc123" } },
    measurements: { ttfb: { value: 1 } },
    contexts: {
      trace: {
        trace_id: "0123456789abcdef0123456789abcdef",
        span_id: "0123456789abcdef",
        op: "http.server",
        status: "ok",
        origin: "auto.http.otel.http",
        data: { "url.full": "https://x.example.test/?token=s3cr3t", user: "Jane Doe" },
      },
      app: { app_name: "Jane's laptop" },
    },
    spans: [
      {
        span_id: "fedcba9876543210",
        trace_id: "0123456789abcdef0123456789abcdef",
        parent_span_id: "0123456789abcdef",
        start_timestamp: 1_700_000_000.1,
        timestamp: 1_700_000_000.2,
        op: "db",
        description: "select * from documents where title = 'Contrato de arrendamiento'",
        data: { "db.statement": "select 'Acme SA de CV'" },
        status: "ok",
      },
      { span_id: "nothex", trace_id: "0123456789abcdef0123456789abcdef", start_timestamp: 1, timestamp: 2 },
    ],
  };
  const out = diagnosticTransaction(transaction);
  const text = JSON.stringify(out);

  it("sends the route pattern, ids, operation names and timings", () => {
    expect(out.transaction).toBe("POST /api/projects/:id/documents/:id");
    expect(out.contexts).toEqual({
      trace: {
        trace_id: "0123456789abcdef0123456789abcdef",
        span_id: "0123456789abcdef",
        op: "http.server",
        status: "ok",
        origin: "auto.http.otel.http",
      },
    });
    expect(out.spans).toEqual([
      {
        span_id: "fedcba9876543210",
        trace_id: "0123456789abcdef0123456789abcdef",
        parent_span_id: "0123456789abcdef",
        start_timestamp: 1_700_000_000.1,
        timestamp: 1_700_000_000.2,
        op: "db",
        status: "ok",
      },
    ]);
    expect(out.tags).toEqual({ operation: "http.request" });
  });

  it("sends no span description, span data, request, user or measurement", () => {
    for (const secret of [...SECRETS, "select", "documents where", "Jane"]) {
      expect(text).not.toContain(secret);
    }
    for (const key of ["user", "request", "measurements"]) expect(out).not.toHaveProperty(key);
  });
});

describe("diagnosticEnvelope: only events and transactions leave", () => {
  const header = { event_id: "0123456789abcdef0123456789abcdef", dsn: "https://k@o1.example.test/1" };
  const item = (type: string, payload: unknown): [{ type: string }, unknown] => [{ type }, payload];

  it.each(["session", "sessions", "replay_event", "replay_recording", "profile", "profile_chunk", "log", "trace_metric", "attachment", "client_report", "user_report", "feedback", "span", "check_in"])(
    "drops an item of type %s",
    (type) => {
      expect(diagnosticEnvelope([header, [item(type, { anything: "Acme SA de CV" })]])).toBeNull();
    },
  );

  it("rebuilds events and transactions, and writes the destination from client configuration", () => {
    const out = diagnosticEnvelope(
      [
        { ...header, sdk: { name: "x" }, trace: { public_key: "k", sample_rand: 0.2, org_id: "1" } },
        [item("replay_event", {}), item("event", hostileEvent()), item("attachment", "Acme SA de CV"), item("transaction", { type: "transaction", transaction: "GET /health" })],
      ],
      "https://pub@o1.example.test/1",
    )!;
    expect(out[0]).toEqual({ event_id: header.event_id, dsn: "https://pub@o1.example.test/1" });
    expect(out[1].map(([h]) => h.type)).toEqual(["event", "transaction"]);
    expect(JSON.stringify(out)).not.toContain("Acme");
  });

  it("uses no destination the envelope names itself", () => {
    const out = diagnosticEnvelope([{ dsn: "https://evil@elsewhere.example.test/9" }, [item("event", {})]])!;
    expect(out[0]).not.toHaveProperty("dsn");
  });
});

describe("privacyBoundaryIntegration on a real SDK client", () => {
  afterEach(async () => {
    resetSentryForTests();
    await Sentry.close();
  });

  function start(accept?: (event: Record<string, unknown>) => boolean) {
    const envelopes: unknown[] = [];
    Sentry.init({
      dsn: "https://publickey@o1.ingest.example.test/42",
      defaultIntegrations: false,
      tracesSampleRate: 1,
      attachStacktrace: true,
      integrations: [privacyBoundaryIntegration({ acceptEvent: accept })],
      transport: () => ({
        send: async (envelope: unknown) => {
          envelopes.push(envelope);
          return {};
        },
        flush: async () => true,
      }),
      beforeSend: (event) => event,
    });
    resetSentryForTests({ initialized: true });
    return envelopes;
  }

  it("rebuilds an exception captured with request data and a message full of content", async () => {
    const envelopes = start();
    Sentry.getIsolationScope().setUser({ id: "u1", email: "jane.doe@acme.example" });
    Sentry.getIsolationScope().setExtra("note", "cláusula quinta");
    Sentry.getIsolationScope().setContext("client", { name: "Acme SA de CV" });
    Sentry.getIsolationScope().setTag("document_name", "Contrato de arrendamiento");
    Sentry.getIsolationScope().setSDKProcessingMetadata({
      normalizedRequest: { url: "https://x.example.test/?token=s3cr3t", data: "cláusula quinta", headers: { cookie: "session=abc123" } },
    });
    Sentry.addBreadcrumb({ category: "console", message: "Acme SA de CV" });
    captureReport(new Error("Contrato de arrendamiento de Acme SA de CV"), {
      level: "error",
      operation: "chat.turn",
      component: "chat",
      stages: ["seal-recover"],
    });
    await Sentry.flush(500);
    expect(envelopes).toHaveLength(1);
    const [, items] = envelopes[0] as [unknown, Array<[{ type: string }, Record<string, any>]>];
    expect(items.map(([h]) => h.type)).toEqual(["event"]);
    const event = items[0]![1];
    const text = JSON.stringify(envelopes[0]);
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/Acme|Contrato|cláusula|document_name|"user"|"request"/);
    expect(event.tags).toMatchObject({ operation: "chat.turn", component: "chat" });
    expect(event.breadcrumbs).toEqual([{ category: "litt.stage", message: "seal-recover", timestamp: expect.any(Number) }]);
    expect(event.exception.values[0].value).toBe("Failure in chat.turn / chat");
  });

  it("drops a session that the SDK sends on its own, and sends a transaction without descriptions", async () => {
    const envelopes = start();
    Sentry.captureEvent({
      type: "transaction",
      transaction: "POST /api/projects/8f1c/documents/Contrato",
      start_timestamp: 1_700_000_000,
      timestamp: 1_700_000_001,
      contexts: { trace: { trace_id: "0123456789abcdef0123456789abcdef", span_id: "0123456789abcdef", op: "http.server" } },
      spans: [
        {
          span_id: "fedcba9876543210",
          trace_id: "0123456789abcdef0123456789abcdef",
          start_timestamp: 1_700_000_000.1,
          timestamp: 1_700_000_000.2,
          description: "select title from documents where title = 'Acme SA de CV'",
          op: "db",
          data: {},
          status: "ok",
        },
      ],
    } as never);
    Sentry.getCurrentScope().getClient()!.sendSession({ status: "ok", sid: "0123456789abcdef0123456789abcdef", init: true, started: 1, timestamp: 2, duration: 1, errors: 0, attrs: {} } as never);
    await Sentry.flush(500);
    const types = envelopes.flatMap((envelope) => (envelope as [unknown, Array<[{ type: string }]>])[1].map(([h]) => h.type));
    expect(types).not.toContain("session");
    expect(types).toContain("transaction");
    const text = JSON.stringify(envelopes);
    expect(text).not.toMatch(/Acme|Contrato|select|where/);
  });

  it("applies the event budget to events only", async () => {
    const accept = vi.fn(() => false);
    const envelopes = start(accept);
    captureReport(new Error("x"), { level: "error", operation: "a.b" });
    await Sentry.flush(500);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(envelopes).toHaveLength(0);
  });
});

describe("eventBudget", () => {
  const event = (fingerprint: string) => ({ level: "error", fingerprint: [fingerprint], tags: {} }) as Record<string, unknown>;

  it("sends the first of each issue, then the 2nd, 4th and 8th, within the repeat allowance", () => {
    let clock = 0;
    const accept = eventBudget({ repeatEventsPerDay: 2, eventsPerDay: 100, now: () => clock });
    const sent = Array.from({ length: 9 }, () => accept(event("a")));
    expect(sent).toEqual([true, true, false, true, false, false, false, false, false]);
    expect(accept(event("b"))).toBe(true);
  });

  it("stops at the daily ceiling and starts again the next day", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let clock = 0;
    const accept = eventBudget({ eventsPerDay: 2, now: () => clock });
    expect([accept(event("a")), accept(event("b")), accept(event("c"))]).toEqual([true, true, false]);
    clock += 25 * 60 * 60_000;
    expect(accept(event("c"))).toBe(true);
  });
});
