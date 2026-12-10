import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ clean: vi.fn() }));

vi.mock("../../middleware/auth", () => ({
  requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAuth: (_req: unknown, res: { locals: Record<string, unknown> }, next: () => void) => {
    res.locals.userId = "user-1";
    res.locals.userEmail = "user@example.com";
    next();
  },
}));
vi.mock("../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({ marker: "db" })) }));
vi.mock("../../modules/documents/documents.service", () => ({ makeCleanCopy: mocks.clean }));

import { documentsRouter } from "../../modules/documents/documents.routes";

const app = express();
app.use(express.json());
app.use("/single-documents", documentsRouter);

beforeEach(() => vi.clearAllMocks());

describe("POST /single-documents/:documentId/clean-copy", () => {
  it("passes the comments option to the service and answers 201 with the new document", async () => {
    const created = { document_id: "d2", version_id: "v1", filename: "a (copia limpia).docx", file_type: "docx", size_bytes: 3, project_id: "p", folder_id: null };
    mocks.clean.mockResolvedValue({ ok: true, data: created });
    const res = await request(app).post("/single-documents/d1/clean-copy").send({ comments: "remove" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(created);
    expect(mocks.clean).toHaveBeenCalledWith({ marker: "db" }, { documentId: "d1", comments: "remove", userId: "user-1", userEmail: "user@example.com" });
  });

  it.each([
    ["404", { ok: false, kind: "not_found", detail: "Document not found" }, 404],
    ["403 for a viewer", { ok: false, kind: "forbidden", detail: "no edit" }, 403],
    ["400 clean_copy_not_supported", { ok: false, kind: "validation", detail: "no", code: "clean_copy_not_supported" }, 400],
    ["400 clean_copy_too_large", { ok: false, kind: "validation", detail: "big", code: "clean_copy_too_large" }, 400],
    ["503 clean_copy_unavailable", { ok: false, kind: "unavailable", detail: "busy", code: "clean_copy_unavailable" }, 503],
  ])("answers %s", async (_label, failure, status) => {
    mocks.clean.mockResolvedValue(failure);
    const res = await request(app).post("/single-documents/d1/clean-copy").send({});
    expect(res.status).toBe(status);
    if ("code" in failure) expect(res.body.code).toBe(failure.code);
  });
});
