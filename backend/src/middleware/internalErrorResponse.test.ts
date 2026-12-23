import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  INTERNAL_ERROR_CODE,
  INTERNAL_ERROR_MESSAGE,
  SCHEMA_OUT_OF_DATE_MESSAGE,
  sendInternalError,
} from "../lib/httpError";
import {
  handleUnhandledError,
  protectInternalErrorResponses,
} from "./internalErrorResponse";

function testApp(status: number, body: unknown) {
  const app = express();
  app.use((_req, res, next) => {
    res.locals.requestId = "req-test-123";
    next();
  });
  app.use(protectInternalErrorResponses);
  app.get("/test", (_req, res) => res.status(status).json(body));
  return app;
}

describe("protectInternalErrorResponses", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("omits callback query credentials from the log", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await request(testApp(500, { detail: "callback failed" }))
      .get("/test?code=private-oauth-code&state=private-oauth-state");
    expect(consoleError).toHaveBeenCalledOnce();
    const logged = consoleError.mock.calls[0]?.[1] as { path: string };
    expect(logged.path).toBe("/test");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("private-oauth");
  });

  it("logs a hand-written 5xx with the request that produced it", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = express();
    app.use(protectInternalErrorResponses);
    const projects = express.Router();
    projects.get("/:id", (_req, res) =>
      res.status(500).json({ detail: "projects broke" }),
    );
    const documents = express.Router();
    documents.get("/:id", (_req, res) =>
      res.status(500).json({ detail: "documents broke" }),
    );
    app.use("/projects", projects);
    app.use("/documents", documents);

    await request(app).get("/projects/p-1");
    await request(app).get("/documents/d-1");

    expect(consoleError).toHaveBeenCalledTimes(2);
    const [first, second] = consoleError.mock.calls as unknown as [
      [string, { path: string; status: number }],
      [string, { path: string; status: number }],
    ];
    expect(first[0]).toBe("[http/sanitized-internal-error]");
    expect(first[1].path).toBe("/projects/p-1");
    expect(first[1].status).toBe(500);
    expect(second[1].path).toBe("/documents/d-1");
    expect(second[1].status).toBe(500);
  });

  it("keeps a fixed code of a hand-written 5xx and none of the body's text or fields", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await request(testApp(500, {
      code: "export_failed",
      detail: "row (ana@cliente.mx, Contrato confidencial) violates a constraint",
      access_token: "private-token",
    })).get("/test");
    expect(consoleError.mock.calls[0]?.[1]).toMatchObject({ code: "export_failed", status: 500 });
    expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(/ana@cliente|confidencial|private-token/);
  });

  it.each([500, 502, 503])(
    "replaces raw %i responses with the public contract",
    async (status) => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      const res = await request(testApp(status, {
        detail: "relation private_table does not exist",
        stack: "secret stack",
      })).get("/test");

      expect(res.status).toBe(status);
      expect(res.body).toEqual({
        reporting_owner: "backend",
        code: INTERNAL_ERROR_CODE,
        detail: INTERNAL_ERROR_MESSAGE,
        request_id: "req-test-123",
      });
      expect(res.text).not.toContain("private_table");
      expect(res.text).not.toContain("secret stack");
      expect(consoleError).toHaveBeenCalledOnce();
    },
  );

  it("passes a sendInternalError 503 through with its code and does not log it again", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-schema-123";
      next();
    });
    app.use(protectInternalErrorResponses);
    app.get("/test", (_req, res) => {
      sendInternalError(res, { code: "PGRST205", message: "relation private_table" });
    });

    const res = await request(app).get("/test");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      reporting_owner: "backend",
      code: "schema_out_of_date",
      detail: SCHEMA_OUT_OF_DATE_MESSAGE,
      request_id: "req-schema-123",
    });
    expect(
      consoleError.mock.calls.filter(([label]) => label === "[http/sanitized-internal-error]"),
    ).toHaveLength(0);
  });

  it("does not rewrite intentional client errors", async () => {
    const body = { code: "invalid_filename", detail: "Filename is required" };
    const res = await request(testApp(400, body)).get("/test");
    expect(res.status).toBe(400);
    expect(res.body).toEqual(body);
  });

  it("strips extra fields from an otherwise sanitized 5xx response", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = await request(
      testApp(500, {
        code: INTERNAL_ERROR_CODE,
        detail: INTERNAL_ERROR_MESSAGE,
        request_id: "untrusted-request-id",
        stack: "secret stack",
      }),
    ).get("/test");

    expect(res.body).toEqual({
      reporting_owner: "backend",
      code: INTERNAL_ERROR_CODE,
      detail: INTERNAL_ERROR_MESSAGE,
      request_id: "req-test-123",
    });
    expect(res.text).not.toContain("secret stack");
    expect(consoleError).toHaveBeenCalledOnce();
  });

  it("sanitizes an unhandled route exception", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-thrown-123";
      next();
    });
    app.use(protectInternalErrorResponses);
    app.get("/test", () => {
      throw new Error("database password appeared in a stack");
    });
    app.use(handleUnhandledError);

    const res = await request(app).get("/test");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      reporting_owner: "backend",
      code: INTERNAL_ERROR_CODE,
      detail: INTERNAL_ERROR_MESSAGE,
      request_id: "req-thrown-123",
    });
    expect(res.text).not.toContain("database password");
    // One detailed server line plus one sanitized report line.
    expect(consoleError.mock.calls.map((call) => call[0] === "[report]").sort()).toEqual([false, true]);
    expect(JSON.stringify(consoleError.mock.calls.filter((call) => call[0] === "[report]"))).not.toContain("database password");
  });

  it("returns a safe 400 response for malformed JSON", async () => {
    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-json-123";
      next();
    });
    app.use(protectInternalErrorResponses);
    app.use(express.json());
    app.post("/test", (_req, res) => res.sendStatus(204));
    app.use(handleUnhandledError);

    const res = await request(app)
      .post("/test")
      .set("Content-Type", "application/json")
      .send('{"secret":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "invalid_json",
      detail: "Request body must contain valid JSON.",
      request_id: "req-json-123",
    });
    expect(res.text).not.toContain("secret");
  });

  it("returns a safe 413 response for oversized JSON", async () => {
    const app = express();
    app.use((_req, res, next) => {
      res.locals.requestId = "req-size-123";
      next();
    });
    app.use(protectInternalErrorResponses);
    app.use(express.json({ limit: "10b" }));
    app.post("/test", (_req, res) => res.sendStatus(204));
    app.use(handleUnhandledError);

    const res = await request(app)
      .post("/test")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ secret: "a very long internal payload" }));

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      code: "request_too_large",
      detail: "The request body is too large.",
      request_id: "req-size-123",
    });
    expect(res.text).not.toContain("secret");
  });
});
