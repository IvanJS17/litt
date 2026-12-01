// MIKE-BACKEND-A: a supabase-js query returns its error as a PLAIN object
// ({ code, message, details, hint }); a service hands that to
// internalFailure(), and the failure must still carry a stack taken in the
// service, so the log line names the code and the query rather than the
// logging helper.
//
// These tests drive the real routers and assert the response and what the
// operator log carries.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, from } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("../../lib/supabase", () => ({
  createServerSupabase: () => ({ from, rpc }),
}));

vi.mock("../../middleware/auth", () => ({
  requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAuth: (
    _req: unknown,
    res: { locals: Record<string, unknown> },
    next: () => void,
  ) => {
    res.locals.userId = "7a0c3a52-7f1e-4a57-9b3c-1b0c6c3f9e11";
    next();
  },
}));

import { chatRouter } from "../../modules/chat/chat.routes";
import { quickActionsRouter } from "../../modules/quick-actions/quickActions.routes";
import { workflowAddonsRouter } from "../../modules/workflows/workflowAddons.routes";
import { diagnosticErrorTags } from "../../lib/observability/diagnostics";
import { SCHEMA_OUT_OF_DATE_MESSAGE } from "../../lib/httpError";
import { resetSchemaOutOfDateReportsForTests } from "../../lib/schemaOutOfDate";

// What PostgREST answers for a table that the database does not have (a
// self-hosted install whose schema is behind the code).
const missingTable = {
  code: "PGRST205",
  message:
    "Could not find the table 'public.quick_actions' in the schema cache",
  details: null,
  hint: "Perhaps you meant the table 'public.private_things'",
};

function failingQuery(error: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "in"]) {
    query[method] = vi.fn(() => query);
  }
  query.then = (
    resolve: (value: unknown) => unknown,
    reject?: (error: unknown) => unknown,
  ) => Promise.resolve({ data: null, error }).then(resolve, reject);
  return query;
}

const app = express();
app.use((_req, res, next) => {
  res.locals.requestId = "7db9e42e-81ba-4b63-be51-4b6bb00e1866";
  next();
});
app.use("/chat", chatRouter);
app.use("/quick-actions", quickActionsRouter);
app.use("/workflow-addons", workflowAddonsRouter);

/** The Error the internal-error boundary logged for the last request. */
function loggedError(): Error {
  const call = vi.mocked(console.error).mock.calls.find(
    ([label]) => label === "[http/internal-error]",
  );
  expect(call).toBeDefined();
  const error = (call![1] as { error: unknown }).error;
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

describe("a PostgREST error returned by a list service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSchemaOutOfDateReportsForTests();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: 0, error: null });
  });

  it.each([
    ["/quick-actions", "quickActions.service"],
    ["/workflow-addons", "workflows.addons"],
  ])(
    "GET %s answers 503 and logs an Error captured in the service, carrying the code",
    async (path, serviceFile) => {
      from.mockImplementation(() => failingQuery(missingTable));

      const res = await request(app).get(path);

      // A table missing from the schema is an install that skipped
      // migrations (MIKE-BACKEND-H): an intentional 503 with a fixed code and
      // fixed text, the request id, and nothing raw.
      expect(res.status).toBe(503);
      expect(res.body).toEqual({
      reporting_owner: "backend",
        code: "schema_out_of_date",
        detail: SCHEMA_OUT_OF_DATE_MESSAGE,
        request_id: "7db9e42e-81ba-4b63-be51-4b6bb00e1866",
      });
      expect(JSON.stringify(res.body)).not.toContain("quick_actions");

      const error = loggedError();
      // The original object stays reachable, unmodified, as the cause...
      expect(error.cause).toBe(missingTable);
      // ...its code becomes the allowlisted failure_code...
      expect(diagnosticErrorTags(error)).toMatchObject({
        failure_code: "PGRST205",
      });
      // ...its free text never enters the logged message...
      expect(error.message).not.toContain("quick_actions");
      expect(error.message).not.toContain("private_things");
      // ...and the TOP frame is the service that ran the query, not the
      // HTTP helper.
      const firstFrame = error.stack!.split("\n")[1] ?? "";
      expect(firstFrame).toContain(serviceFile);
    },
  );
});

// MIKE-BACKEND-H: GET /chat on an install whose database lacks the
// get_chats_overview RPC (migrations not applied) answered 500
// internal_error, 8 times in 3 minutes, with nothing telling the operator
// that the fix is to apply migrations.
describe("GET /chat when the list RPC is missing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSchemaOutOfDateReportsForTests();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("answers 503 schema_out_of_date, logs PGRST202, and tells the operator", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const missingRpc = {
      code: "PGRST202",
      message:
        "Could not find the function public.get_chats_overview(p_before_id, p_user_id) in the schema cache",
      details: "Searched for the function public.get_chats_overview with parameters private",
      hint: null,
    };
    rpc.mockResolvedValue({ data: null, error: missingRpc });

    const res = await request(app).get("/chat");

    expect(rpc).toHaveBeenCalledWith("get_chats_overview", expect.anything());
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      reporting_owner: "backend",
      code: "schema_out_of_date",
      detail: SCHEMA_OUT_OF_DATE_MESSAGE,
      request_id: "7db9e42e-81ba-4b63-be51-4b6bb00e1866",
    });
    expect(JSON.stringify(res.body)).not.toMatch(/get_chats_overview|private/);
    expect(diagnosticErrorTags(loggedError())).toMatchObject({ failure_code: "PGRST202" });
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain("backend/scripts/migrate.sh status");
  });
});
