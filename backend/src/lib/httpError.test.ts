import { afterEach, describe, expect, it, vi } from "vitest";

const reportError = vi.hoisted(() => vi.fn());
vi.mock("./observability/report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./observability/report")>()),
  reportError,
}));

import express from "express";
import request from "supertest";
import { SCHEMA_OUT_OF_DATE_MESSAGE, sendInternalError, sendUpstreamUnavailable } from "./httpError";
import { PersonalWorkspaceDisabledError } from "./managedAccounts";
import { resetUpstreamOutagesForTests } from "./upstreamOutage";
import { resetSchemaOutOfDateReportsForTests } from "./schemaOutOfDate";

function appThatFails(error: unknown, status?: number) {
  const app = express();
  app.use((_req, res, next) => {
    res.locals.requestId = "req-abc";
    next();
  });
  // Mounted the way app.ts mounts every feature router.
  const projects = express.Router();
  projects.get("/:projectId", (_req, res) => {
    sendInternalError(res, error, status);
  });
  app.use("/projects", projects);
  return app;
}

describe("sendInternalError", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    resetSchemaOutOfDateReportsForTests();
  });

  it("answers a managed account's refused personal access with 403, not a reported 500", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const wrapped = new Error("could not list runs", {
      cause: new PersonalWorkspaceDisabledError(),
    });

    const res = await request(appThatFails(wrapped)).get("/projects/p-1");

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: "personal_workspace_disabled",
      detail: "Your firm manages this account: it has no personal workspace.",
      request_id: "req-abc",
    });
    expect(reportError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("answers 500 with the fixed body and logs the request id, never the query", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const failure = new Error("relation private_table does not exist");

    const res = await request(appThatFails(failure)).get("/projects/p-123?code=private-oauth-code&state=private-oauth-state");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      reporting_owner: "backend",
      code: "internal_error",
      detail: "Something went wrong. Please try again.",
      request_id: "req-abc",
    });
    expect(reportError).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledWith(failure, {
      tags: {
        component: "http",
        http_status: 500,
        request_id: "req-abc",
        http_method: "GET",
        // Grouping key: the MOUNTED Express route pattern, not the concrete
        // URL and not the router-relative "/:projectId".
        http_route: "/projects/:projectId",
      },
      // The concrete path (ids, filenames) is not offered to the report; the
      // route pattern above is what identifies the endpoint.
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("private-oauth");
    const logged = consoleError.mock.calls[0]?.[1] as {
      requestId: string;
      error: unknown;
    };
    expect(logged.requestId).toBe("req-abc");
    expect(logged.error).toMatchObject({ category: "operation_failed", name: "Error" });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("private_table");
  });

  it("wraps a raw PostgREST object: stack from the caller, code kept, text dropped", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const pg = {
      code: "22P02",
      message: 'invalid input syntax for type uuid: "private-value"',
      details: null,
      hint: null,
    };

    const res = await request(appThatFails(pg)).get("/projects/p-1");

    expect(res.status).toBe(500);
    const logged = (consoleError.mock.calls[0]?.[1] as { error: { at: string[] } }).error;
    expect(logged).toMatchObject({ code: "22P02", failure_code: "22P02" });
    // The helper frames are dropped: the top frame is the route handler.
    expect(logged.at[0]).toContain("httpError.test");
    // The dependency's own text is in neither the answer nor the log.
    expect(JSON.stringify(res.body)).not.toContain("private-value");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("private-value");
  });

  it("passes a non-default status through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(appThatFails(new Error("upstream"), 503)).get(
      "/projects/p-1",
    );

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      code: "internal_error",
      detail: "Something went wrong. Please try again.",
      reporting_owner: "backend",
      request_id: "req-abc",
    });
  });

  // GET /chat on an install whose migrations were never applied (the list
  // RPC does not exist, PGRST202) answered an opaque 500 internal_error, and
  // the operator log said nothing about migrations.
  it.each(["PGRST202", "PGRST203", "PGRST204", "PGRST205", "42P01", "42703"])(
    "answers a schema-behind-code failure (%s) with an intentional 503, one log line, and an operator hint",
    async (code) => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const pg = {
        code,
        message: "Could not find the function public.private_rpc(p_user_id) in the schema cache",
        details: "private detail",
        hint: "Perhaps you meant public.private_other",
      };

      const res = await request(appThatFails(pg)).get("/projects/p-1");

      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        reporting_owner: "backend",
        code: "schema_out_of_date",
        detail: SCHEMA_OUT_OF_DATE_MESSAGE,
        request_id: "req-abc",
      });
      expect(JSON.stringify(res.body)).not.toMatch(/private|schema cache/);
      // The log line keeps the code, and none of the dependency's text.
      expect((consoleError.mock.calls[0]?.[1] as { error: unknown }).error).toMatchObject({ code, failure_code: code });
      expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(/private_|private detail|schema cache/);
      // Operator-facing, and on console.warn so the error line stays the
      // request's own failure.
      expect(consoleWarn).toHaveBeenCalledOnce();
      expect(String(consoleWarn.mock.calls[0]?.[0])).toContain("backend/scripts/migrate.sh status");
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain("private");
      expect(consoleError).toHaveBeenCalledOnce();
    },
  );

  it("reads options.report as !== false: omitted or undefined reports, false only logs", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = { code: "custom_failure", detail: "Custom." };
    const app = express();
    app.get("/omitted", (_req, res) => void sendInternalError(res, new Error("a"), 502, { answer }));
    app.get("/undefined", (_req, res) =>
      void sendInternalError(res, new Error("b"), 502, { answer, report: undefined }),
    );
    app.get("/false", (_req, res) =>
      void sendInternalError(res, new Error("c"), 502, { answer, report: false }),
    );

    for (const path of ["/omitted", "/undefined", "/false"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ ...answer, reporting_owner: "backend" });
    }
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it("reports schema drift once per route per process, and logs every repeat at warn", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pg = { code: "PGRST202", message: "private" };
    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-abc";
      next();
    });
    app.get("/chat", (_req, res) => void sendInternalError(res, pg));
    app.get("/projects", (_req, res) => void sendInternalError(res, pg));

    for (let i = 0; i < 5; i++) {
      expect((await request(app).get("/chat")).status).toBe(503);
    }
    // One report for the route, however many requests hit the missing RPC.
    expect(reportError).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalledOnce();
    // The gate's first line, then one line per repeat.
    expect(consoleWarn).toHaveBeenCalledTimes(5);
    expect(String(consoleWarn.mock.calls[4]?.[0])).toContain(
      "[http/schema-out-of-date] GET /chat answered 503 (PGRST202)",
    );

    // Another route is its own drift: one more report.
    expect((await request(app).get("/projects")).status).toBe(503);
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it("finds the schema code on a wrapped Error's cause and leaves look-alike code bugs as 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const wrapped = new Error("list failed", { cause: { code: "PGRST202" } });
    expect((await request(appThatFails(wrapped)).get("/projects/p-1")).status).toBe(503);

    for (const code of ["42883", "23505"]) {
      const res = await request(appThatFails({ code })).get("/projects/p-1");
      expect(res.status).toBe(500);
      expect(res.body.code).toBe("internal_error");
    }
  });

  // /download/:token carries an HMAC-signed download token as a PATH segment,
  // so dropping the query is not enough: the operator log must not contain a
  // working credential.
  it("keeps a download grant token out of the log", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-dl";
      next();
    });
    const downloads = express.Router();
    downloads.get("/:token", (_req, res) => {
      sendInternalError(res, new Error("storage unavailable"));
    });
    app.use("/download", downloads);

    const res = await request(app).get("/download/signed-token-abc?expires=99");

    expect(res.status).toBe(500);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("signed-token-abc");
    expect(JSON.stringify(consoleError.mock.calls)).toContain("/download/[redacted]");
  });
});

describe("sendUpstreamUnavailable", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    resetUpstreamOutagesForTests();
  });

  it("answers 503 upstream_unavailable with retry-after: 5, like the Next gateway", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    resetUpstreamOutagesForTests();
    const app = express();
    app.get("/session", (_req, res) => {
      const unreachable = Object.assign(new Error("fetch failed"), {
        __isAuthError: true,
        status: 0,
      });
      sendUpstreamUnavailable(res, unreachable, { operation: "auth.session" });
    });

    const res = await request(app).get("/session");

    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("5");
    expect(res.body).toMatchObject({ code: "upstream_unavailable" });
  });
});

describe("withResponseStatus", () => {
  it("names the status of a failure whose PostgREST body is blank", async () => {
    const { asReportableError, withResponseStatus } = await import("./httpError.js");
    const { diagnosticErrorTags } = await import("./observability/diagnostics.js");
    // The gateway's answer while its upstream restarts (seen live): every
    // field blank, so the status is the only thing left to report.
    const blank = { code: "", details: null, hint: null, message: "" };
    expect(diagnosticErrorTags(asReportableError(blank))).toEqual({});
    expect(
      diagnosticErrorTags(asReportableError(withResponseStatus(blank, 503))),
    ).toEqual({ dependency_status: 503 });
  });

  it("leaves a coded error alone, so its issues keep their grouping", async () => {
    const { withResponseStatus } = await import("./httpError.js");
    const coded = { code: "PGRST202", details: null, hint: null, message: "x" };
    expect(withResponseStatus(coded, 404)).toBe(coded);
  });
});
