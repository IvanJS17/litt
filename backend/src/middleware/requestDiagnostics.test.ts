import { afterEach, expect, it, vi } from "vitest";
import express, { type ErrorRequestHandler } from "express";
import request from "supertest";
import { AppError } from "../lib/appError";
import { reportError, setOperation } from "../lib/observability/report";
import { requestDiagnostics } from "./requestDiagnostics";

const PRIVATE_FILE = "Jane_Doe_NDA.pdf";
const PRIVATE_EMAIL = "jane@example.test";

afterEach(() => { vi.restoreAllMocks(); });

it("keeps each request's identity in its own sanitized report line", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = express();
  app.use(requestDiagnostics);
  app.use(express.json());
  let releaseDocuments!: () => void;
  const skillStarted = new Promise<void>(resolve => { releaseDocuments = resolve; });
  app.post("/documents/:documentId", async (_req, res) => {
    // A different request changes operation while this request is suspended.
    await skillStarted;
    reportError(new AppError("db.query_failed", PRIVATE_FILE, { cause: { code: "42501", message: PRIVATE_EMAIL } }));
    res.sendStatus(204);
  });
  app.get("/skills/:skillId", async (_req, res) => {
    setOperation("skills.run");
    releaseDocuments();
    await new Promise<void>(resolve => setImmediate(resolve));
    reportError(new Error(PRIVATE_EMAIL));
    res.sendStatus(204);
  });
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    reportError(error);
    res.sendStatus(400);
  };
  app.use(handleError);
  const [documents, skill] = await Promise.all([
    request(app).post(`/documents/${PRIVATE_FILE}?email=${PRIVATE_EMAIL}`).set("x-request-id", "11111111-1111-4111-8111-111111111111").set("Authorization", "Bearer PRIVATE_TOKEN").send({ content: PRIVATE_FILE }),
    request(app).get(`/skills/${PRIVATE_FILE}?email=${PRIVATE_EMAIL}`).set("x-request-id", PRIVATE_EMAIL),
  ]);
  // Fails before a route is selected.
  const malformed = await request(app).post(`/documents/${PRIVATE_FILE}`).set("Content-Type", "application/json").send(`{"private":"${PRIVATE_EMAIL}"`);
  expect([documents.status, skill.status, malformed.status]).toEqual([204, 204, 400]);
  expect(documents.headers["x-request-id"]).toBe("11111111-1111-4111-8111-111111111111");
  expect(skill.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);

  const reports = errors.mock.calls.filter(call => call[0] === "[report]").map(call => JSON.parse(String(call[1])) as Record<string, unknown>);
  expect(reports).toHaveLength(3);
  const byRequest = (id: string) => reports.find(report => report.request_id === id);
  expect(byRequest(documents.headers["x-request-id"])).toMatchObject({
    operation: "http.request", component: "http", http_method: "POST", http_route: "/documents/:id",
    error_kind: "db.query_failed", failure_code: "42501",
  });
  expect(byRequest(skill.headers["x-request-id"])).toMatchObject({
    operation: "skills.run", http_method: "GET", http_route: "/skills/:id",
  });
  expect(byRequest(malformed.headers["x-request-id"])).toMatchObject({
    operation: "http.request", http_method: "POST", http_route: "/documents/:id",
  });
  const wire = JSON.stringify(errors.mock.calls);
  for (const privateValue of [PRIVATE_FILE, PRIVATE_EMAIL, "PRIVATE_TOKEN"]) expect(wire).not.toContain(privateValue);
});
