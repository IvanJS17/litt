// Producing the approved review report stores a new document version, so it
// asks the storage limit before storing anything and a refusal reaches the
// person as an upload's refusal (413, same code and sentence). Authorization,
// evidence and the report builder are stubbed; the persistence, the ask and
// the route's mapping are real.

import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const PROJECT = "00000000-0000-4000-8000-000000000004";
const EXECUTION = "00000000-0000-4000-8000-000000000005";
const ORG = "00000000-0000-4000-8000-000000000002";
const MATTER = "00000000-0000-4000-8000-000000000003";
const BYTES = new TextEncoder().encode("report");

const mocks = vi.hoisted(() => ({
  requireStorageRoom: vi.fn(),
  putIfAbsent: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("../../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/access")>()),
  checkProjectAccess: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../../../middleware/auth", () => ({
  requireAuth: (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.locals.authenticatedIdentity = {
      user_id: "00000000-0000-4000-8000-000000000001",
      transport: { kind: "web_session" },
      mfa_satisfied: true,
    };
    next();
  },
}));
const query = {
  select: () => query,
  eq: () => query,
  maybeSingle: async () => ({ data: null, error: null }),
};
vi.mock("../../../lib/supabase", () => ({
  createServerSupabase: () => ({ from: () => query, rpc: mocks.rpc }),
}));
vi.mock("../../../lib/training", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/training")>()),
  resolveTrainingStage: async () => null,
}));
vi.mock("../../../lib/storageQuota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storageQuota")>()),
  requireStorageRoom: mocks.requireStorageRoom,
}));
vi.mock("../../../lib/recovery/authorization/supabaseTenancyReadPort", () => ({
  createSupabaseTenancyReadPort: () => ({}),
}));
vi.mock("../../../lib/recovery/authorization/tenancyReadPort", () => ({
  evaluateInitialAccess: async () => ({
    kind: "decision",
    decision: { outcome: "allow", scope: { organization_id: ORG, authorization_epoch: 1 } },
  }),
  recheckFreshAccessViaPort: async () => ({ kind: "recheck", result: { fresh: true } }),
}));
vi.mock("../../../lib/recovery/persistence/supabaseAiReadRepository", () => ({
  createSupabaseAiReadRepository: () => ({
    loadExecutionEvidence: async () => ({
      execution: { execution_id: EXECUTION, organization_id: ORG, matter_id: MATTER, project_id: PROJECT },
      evidence_receipt: {},
    }),
    loadReview: async () => ({ status: "approved", revision: 3 }),
  }),
  createBoundEvidenceResourceScopePort: () => ({}),
}));
// The report builder hands the finished file to the append port, as it does in production.
vi.mock("../../../lib/recovery/review/approvedReviewReport", () => ({
  produceApprovedReviewReport: async (input: {
    append_port: { append(artifact: unknown): Promise<unknown> };
  }) => {
    try {
      const receipt = await input.append_port.append({
        idempotency_key: "report:1",
        review_id: "review",
        review_revision: 3,
        execution_id: EXECUTION,
        organization_id: ORG,
        matter_id: MATTER,
        project_id: PROJECT,
        document_id: "document",
        document_version_id: "version",
        source_document_sha256: "a".repeat(64),
        evidence_receipt_sha256: "b".repeat(64),
        filename: "Informe de revision humana.docx",
        mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        artifact_sha256: createHash("sha256").update(BYTES).digest("hex"),
        docx_bytes: BYTES,
      });
      return { ok: true, receipt };
    } catch {
      return { ok: false, error_class: "approved_report_append_failed" };
    }
  },
}));
vi.mock("../../../lib/recovery/review/humanReview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/recovery/review/humanReview")>()),
  recheckHumanReviewResourceScope: async () => "match",
}));
vi.mock("../ai-recovery.storage", () => ({
  createApprovedArtifactStorage: () => ({
    putIfAbsent: mocks.putIfAbsent,
    getStrict: async () => null,
  }),
}));

import { aiRecoveryRouter } from "../ai-recovery.routes";
import {
  STORAGE_QUOTA_EXCEEDED_CODE,
  STORAGE_QUOTA_EXCEEDED_DETAIL,
  StorageQuotaExceededError,
} from "../../../lib/storageQuota";

const app = express();
app.use(express.json());
app.use("/projects/:projectId/ai-executions", aiRecoveryRouter);
const path = `/projects/${PROJECT}/ai-executions/${EXECUTION}/review/approved-report`;
const body = { idempotency_key: "report:1", expected_review_revision: 3 };

beforeEach(() => {
  mocks.requireStorageRoom.mockReset().mockResolvedValue(undefined);
  mocks.putIfAbsent.mockReset().mockResolvedValue("created");
  mocks.rpc.mockReset();
});

describe("POST approved-report and the storage limit", () => {
  it("answers 413 with the upload's code and sentence, storing and recording nothing, when there is no room", async () => {
    mocks.requireStorageRoom.mockImplementation(async () => {
      throw new StorageQuotaExceededError();
    });

    const response = await request(app).post(path).send(body);

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      code: STORAGE_QUOTA_EXCEEDED_CODE,
      detail: STORAGE_QUOTA_EXCEEDED_DETAIL,
    });
    expect(mocks.requireStorageRoom).toHaveBeenCalledOnce();
    expect(mocks.putIfAbsent).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("keeps an unreadable usage an internal failure, not a refusal for space", async () => {
    mocks.requireStorageRoom.mockImplementation(async () => {
      throw new Error("usage unreadable");
    });

    const response = await request(app).post(path).send(body);

    expect(response.status).toBe(500);
    expect(response.body.code).not.toBe(STORAGE_QUOTA_EXCEEDED_CODE);
    expect(mocks.putIfAbsent).not.toHaveBeenCalled();
  });
});
