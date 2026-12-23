// A playbook review run is one job on the member's monthly limit when it runs
// on the firm's key: reserved when the run is requested, before it is stored,
// never for the person's own key, and not again when the same run is run again.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";

const docs = vi.hoisted(() => ({
  completeText: vi.fn(),
  loadActiveVersion: vi.fn(),
  loadCurrentVersionBytes: vi.fn(),
  extractDocxBodyText: vi.fn(),
}));
vi.mock("../../../lib/llm", async (original) => ({
  ...(await original<typeof import("../../../lib/llm")>()),
  completeText: docs.completeText,
}));
vi.mock("../../documents/documents.service", async (original) => ({
  ...(await original<typeof import("../../documents/documents.service")>()),
  loadCurrentVersionBytes: docs.loadCurrentVersionBytes,
}));
vi.mock("../../../lib/documentVersions", async (original) => ({
  ...(await original<typeof import("../../../lib/documentVersions")>()),
  loadActiveVersion: docs.loadActiveVersion,
}));
vi.mock("../../../lib/docxTrackedChanges", async (original) => ({
  ...(await original<typeof import("../../../lib/docxTrackedChanges")>()),
  extractDocxBodyText: docs.extractDocxBodyText,
}));

import { handlePlaybookReview } from "../playbooks.jobs";
import { blankPlaybookContent, beginPlaybookReview } from "../playbooks.operations";
import { keyRow } from "./playbookTestKeys";
import { database, ORG as FIRM } from "./playbookTestDb";

async function world(answer: "ok" | "limit") {
  const { db, tables } = database(
    [
      {
        id: "book",
        user_id: "owner",
        org_id: FIRM,
        visibility: "organization",
        name: "Guide",
        description: "",
        content_json: blankPlaybookContent("Guide"),
        created_at: "2026-10-17",
        updated_at: "2026-10-17",
      },
    ],
    [{ user_id: "u1", org_id: FIRM, role: "member" }],
  );
  tables.organizations!.forEach((row) => {
    row.allow_personal_ai_keys = true;
    row.authorization_epoch = 1;
  });
  tables.org_api_keys = [await keyRow({ kind: "org", id: FIRM }, "sk-firm")];
  tables.user_api_keys = [await keyRow({ kind: "user", id: "u1" }, "sk-own")];
  tables.documents = [{ id: "doc", user_id: "u1", project_id: null, skill_id: null, org_id: FIRM }];
  const rpc = vi.fn(async () => ({ data: answer, error: null }));
  const realRpc = (db as unknown as { rpc: (...args: unknown[]) => unknown }).rpc;
  (db as unknown as { rpc: unknown }).rpc = (name: string, ...rest: unknown[]) =>
    name === "reserve_firm_key_job" ? rpc() : realRpc(name, ...rest);
  return { db: db as Db, tables, rpc };
}

const review = (db: Db, credentialRef: string) =>
  beginPlaybookReview({
    userId: "u1",
    playbookId: "book",
    documentId: "doc",
    model: "claude-opus-5",
    reviewMode: "strict",
    credentialRef,
    db,
  });

beforeEach(() => {
  vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "synthetic-secret");
  for (const name of ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY"]) vi.stubEnv(name, "");
  docs.loadActiveVersion.mockResolvedValue({ id: "v1", filename: "msa.docx", file_type: "docx" });
  docs.loadCurrentVersionBytes.mockResolvedValue({ bytes: Buffer.from(""), storage_path: "p" });
  docs.extractDocxBodyText.mockResolvedValue("Contract text");
});
afterEach(() => vi.unstubAllEnvs());

describe("a playbook review and the member's monthly limit on the firm's key", () => {
  it("is refused at the limit with the code, and no run is stored", async () => {
    const { db, tables, rpc } = await world("limit");
    await expect(review(db, `org:${FIRM}:claude:v1`)).rejects.toMatchObject({
      status: 409,
      code: "firm_key_monthly_limit",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(tables.playbook_runs ?? []).toHaveLength(0);
  });

  it("reserves once, with the run's own id, when it runs on the firm's key with room", async () => {
    const { db, tables, rpc } = await world("ok");
    const started = await review(db, `org:${FIRM}:claude:v1`);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(tables.playbook_runs).toHaveLength(1);
    expect(started.run.id).toBe(tables.playbook_runs![0]!.id);
  });

  // A lost enqueue answer gives the place back although the job was queued:
  // the worker takes it again, so no review reaches the model uncounted.
  it("takes the run's place again in the worker, before the model is called", async () => {
    const { db, tables, rpc } = await world("ok");
    const { run } = await review(db, `org:${FIRM}:claude:v1`);
    rpc.mockResolvedValueOnce({ data: "limit", error: null });
    await handlePlaybookReview(db, {
      id: "job-1",
      kind: "playbooks.review",
      status: "running",
      attempts: 1,
      max_attempts: 3,
      payload: { runId: run.id, userId: "u1", documentText: "Contract text", instructions: null, userEmail: null },
    } as never);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(docs.completeText).not.toHaveBeenCalled();
    expect(tables.playbook_runs![0]).toMatchObject({ status: "failed" });
  });

  it("neither reserves nor refuses a review on the person's own key", async () => {
    const { db, tables, rpc } = await world("limit");
    await review(db, "user:u1:claude:v1");
    expect(rpc).not.toHaveBeenCalled();
    expect(tables.playbook_runs).toHaveLength(1);
  });
});
