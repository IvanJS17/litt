// The routes of «Revisar fundamentos»: they are reached before "/:documentId"
// would take their name, a request without the confirmation is refused, and a
// refusal or a failure of the source is told in the server's own words.

import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ word: vi.fn(), stored: vi.fn(), offered: vi.fn(), documentOffered: vi.fn(), source: vi.fn() }));

vi.mock("../../../middleware/auth", () => ({
  requireAuth: (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.locals.userId = "user-1";
    res.locals.userEmail = "ana@example.test";
    next();
  },
}));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: () => ({}) }));
vi.mock("../sourceDocuments.service", async (original) => ({
  ...(await original<typeof import("../sourceDocuments.service")>()),
  reviewWordText: mocks.word,
  reviewDocumentFoundations: mocks.stored,
  reviewFoundationsOffered: mocks.offered,
  documentReviewOffered: mocks.documentOffered,
  getSourceDocument: mocks.source,
}));

import { sourceDocumentsRouter } from "../sourceDocuments.routes";

const app = express();
app.use(express.json());
app.use("/documents", sourceDocumentsRouter);
const DOC = "11111111-1111-4111-8111-111111111111";

beforeEach(() => Object.values(mocks).forEach((mock) => mock.mockReset()));

describe("«Revisar fundamentos» routes", () => {
  it("answers the Word add-in's own paths, not a document called review-foundations", async () => {
    mocks.offered.mockResolvedValue(true);
    const available = await request(app).get("/documents/review-foundations");
    expect(available.body).toEqual({ available: true });
    expect(available.headers["cache-control"]).toBe("private, no-store");
    expect(mocks.source).not.toHaveBeenCalled();

    mocks.word.mockResolvedValue({ ok: true, data: { status: "unavailable", failure: "failed" } });
    const reviewed = await request(app).post("/documents/review-foundations").send({ text: "Art. 1", confirmed: true });
    expect(reviewed.body).toEqual({ status: "unavailable", failure: "failed" });
    expect(mocks.word).toHaveBeenCalledWith(expect.anything(), { userId: "user-1", userEmail: "ana@example.test", text: "Art. 1", confirmed: true });
  });

  it("passes the stored document and what the person confirmed, and maps a refusal to its status and code", async () => {
    mocks.documentOffered.mockResolvedValue({ ok: true, data: { available: false } });
    expect((await request(app).get(`/documents/${DOC}/review-foundations`)).body).toEqual({ available: false });

    mocks.stored.mockResolvedValue({ ok: false, kind: "validation", detail: "Confirm", code: "review_not_confirmed" });
    const refused = await request(app).post(`/documents/${DOC}/review-foundations`).send({});
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ code: "review_not_confirmed", detail: "Confirm" });
    expect(mocks.stored).toHaveBeenCalledWith(expect.anything(), { userId: "user-1", userEmail: "ana@example.test", documentId: DOC, confirmed: undefined });

    mocks.stored.mockResolvedValue({ ok: false, kind: "unprocessable", detail: "Too long", code: "review_text_too_large" });
    expect((await request(app).post(`/documents/${DOC}/review-foundations`).send({ confirmed: true })).status).toBe(422);
  });
});
