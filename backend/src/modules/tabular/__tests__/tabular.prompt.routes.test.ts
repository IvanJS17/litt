import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { draftColumnPrompt } = vi.hoisted(() => ({ draftColumnPrompt: vi.fn() }));

vi.mock("../../../middleware/auth", () => ({
  requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAuth: (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.locals.userId = "u1";
    next();
  },
}));
vi.mock("../../../lib/supabase", () => ({ createServerSupabase: vi.fn(() => ({})) }));
const ORG = "11111111-1111-4111-8111-111111111111";
vi.mock("../../../lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/workspace")>()),
  resolveWorkspaceFilter: vi.fn(async (_db: unknown, _user: string, raw: unknown) =>
    raw === "nobody" ? { ok: false, kind: "not_found" } : { ok: true, workspace: raw ?? null },
  ),
}));
vi.mock("../tabular.prompt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tabular.prompt")>()),
  draftColumnPrompt,
}));

import { PROMPT_LINE_MAX } from "../../../lib/promptLine";
import { DOCUMENT_NAME_PROMPT_MAX, PROMPT_TAGS_MAX } from "../tabular.prompt";
import { tabularRouter } from "../tabular.routes";

const app = express();
app.use(express.json({ limit: "50mb" }));
app.use("/tabular-review", tabularRouter);

beforeEach(() => {
  draftColumnPrompt.mockReset();
  draftColumnPrompt.mockResolvedValue({ ok: true, data: { prompt: "p", source: "llm" } });
});

describe("POST /tabular-review/prompt", () => {
  it("hands the service at most the tags it reads, from a body of a million", async () => {
    const tags = Array.from({ length: 1_000_000 }, (_, i) => `t${i}`);
    const res = await request(app).post("/tabular-review/prompt").send({ title: "T", tags });
    expect(res.status).toBe(200);
    expect(draftColumnPrompt.mock.calls[0][1].tags).toHaveLength(PROMPT_TAGS_MAX);
    expect(draftColumnPrompt.mock.calls[0][1].tags[0]).toBe("t0");
  });

  it("reads the strings among the first 200 entries only, whatever follows", async () => {
    const tags = Array.from({ length: 250 }, (_, i) => (i % 2 === 0 ? `t${i}` : i));
    await request(app).post("/tabular-review/prompt").send({ title: "T", tags });
    const sent: string[] = draftColumnPrompt.mock.calls[0][1].tags;
    expect(sent).toHaveLength(100);
    expect(sent[sent.length - 1]).toBe("t198");
  });

  it("cuts the strings to the units the service can use before it trims them", async () => {
    const title = "a".repeat(5 * PROMPT_LINE_MAX);
    const documentName = "b".repeat(5 * DOCUMENT_NAME_PROMPT_MAX);
    await request(app).post("/tabular-review/prompt").send({ title, documentName });
    const args = draftColumnPrompt.mock.calls[0][1];
    expect(args.title.length).toBe(2 * PROMPT_LINE_MAX);
    expect(args.documentName.length).toBe(2 * DOCUMENT_NAME_PROMPT_MAX);
  });

  it("passes a request within the bounds on as it was", async () => {
    await request(app)
      .post("/tabular-review/prompt")
      .send({ title: "  Term  ", documentName: " NDA.pdf ", format: "tag", tags: ["x", 3, "y"] });
    expect(draftColumnPrompt.mock.calls[0][1]).toMatchObject({
      title: "Term",
      documentName: "NDA.pdf",
      format: "tag",
      tags: ["x", "y"],
    });
  });

  it("drafts in the workspace the person is in: a firm's id reaches the service, personal does not", async () => {
    await request(app).post("/tabular-review/prompt").send({ title: "T", workspace: ORG });
    expect(draftColumnPrompt.mock.calls[0][1].orgId).toBe(ORG);
    await request(app).post("/tabular-review/prompt").send({ title: "T", workspace: "personal" });
    expect(draftColumnPrompt.mock.calls[1][1].orgId).toBeNull();
    const refused = await request(app).post("/tabular-review/prompt").send({ title: "T", workspace: "nobody" });
    expect(refused.status).toBe(404);
    expect(draftColumnPrompt).toHaveBeenCalledTimes(2);
  });
});
