// A person in training makes playbooks only in their personal space: the
// firm's playbooks fix what the firm accepts, as its criteria do, so the same
// check (hasTrainingStageIn) refuses them with 403 playbooks_firm_trainee.
// Using a firm playbook, deleting one's own and everything personal stay allowed.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeText, getUserApiKeys } = vi.hoisted(() => ({
  completeText: vi.fn(),
  getUserApiKeys: vi.fn(),
}));
vi.mock("../../../lib/llm", async (original) => ({
  ...(await original<typeof import("../../../lib/llm")>()),
  completeText,
}));
vi.mock("../../user/user.service", async () =>
  (await import("./routeMock.js")).userServiceMock(getUserApiKeys),
);
vi.mock("../../../lib/providerCredentials/index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/providerCredentials/index")>()),
  getUserApiKeys,
  getEffectiveApiKeys: (userId: string) => getUserApiKeys(userId),
}));
vi.mock("../../../lib/audit", () => ({ recordAudit: vi.fn() }));

import { copyPlaybook } from "../playbooks.copy";
import { beginPlaybookDraft } from "../playbooks.draft";
import {
  beginPlaybookImport,
  blankPlaybookContent,
  createPlaybook,
  deletePlaybook,
  playbookConfiguration,
  updatePlaybookContent,
} from "../playbooks.operations";
import { sharePlaybook } from "../playbooks.sharing";
import { setPlaybookState } from "../playbooks.state";
import { database, ORG, type Row } from "./playbookTestDb";

const refused = { status: 403, code: "playbooks_firm_trainee" };

function book(overrides: Row = {}): Row {
  return {
    id: "book",
    user_id: "pupil",
    org_id: ORG,
    visibility: "private",
    status: "draft",
    name: "Guide",
    description: "",
    content_json: blankPlaybookContent("Guide"),
    created_at: "2026-10-17",
    updated_at: "2026-10-17",
    ...overrides,
  };
}

function world(books: Row[] = [book(), book({ id: "personal", org_id: null })]) {
  return database(
    books,
    [
      { user_id: "pupil", org_id: ORG, role: "member" },
      { user_id: "lawyer", org_id: ORG, role: "member" },
    ],
    [],
    [],
    {
      // The pupil has a stage that covers one practice area only; any stage counts.
      training_stages: [
        { org_id: ORG, trainee_user_id: "pupil", practice: "laboral", stage: "pasante" },
      ],
    },
  ).db;
}

beforeEach(() => {
  vi.clearAllMocks();
  getUserApiKeys.mockResolvedValue({ claude: "test-key" });
});

describe("a person in training and the firm's playbooks", () => {
  it("refuses to create one in the firm, and allows personal", async () => {
    const db = world();
    await expect(createPlaybook("pupil", { name: "X" }, db, ORG)).rejects.toMatchObject(refused);
    expect((await createPlaybook("pupil", { name: "Mine" }, db, "personal")).orgId).toBeNull();
  });

  it("allows a person with no stage to create in the firm", async () => {
    const db = world();
    expect((await createPlaybook("lawyer", { name: "Firm" }, db, ORG)).orgId).toBe(ORG);
  });

  it("refuses to import into the firm (before an attempt is recorded as running), and to replace one", async () => {
    const db = world();
    const base = { userId: "pupil", filename: "a.docx", size: 10, model: "claude-opus-5", db };
    await expect(beginPlaybookImport({ ...base, workspace: ORG })).rejects.toMatchObject(refused);
    await expect(beginPlaybookImport({ ...base, playbookId: "book" })).rejects.toMatchObject(refused);
  });

  it("refuses to draft one with questions in the firm", async () => {
    const db = world();
    await expect(
      beginPlaybookDraft({ userId: "pupil", model: "claude-opus-5", answers: {}, workspace: ORG, db }),
    ).rejects.toMatchObject(refused);
  });

  it("refuses to edit and to publish a firm playbook, even one they created", async () => {
    const db = world();
    const content = blankPlaybookContent("Changed");
    await expect(updatePlaybookContent("pupil", "book", content, db)).rejects.toMatchObject(refused);
    await expect(setPlaybookState("pupil", "book", { status: "ready" }, db)).rejects.toMatchObject(refused);
  });

  it("refuses to copy a playbook into the firm, and allows the copy in the personal space", async () => {
    const db = world();
    await expect(copyPlaybook("pupil", "personal", { workspace: ORG }, db)).rejects.toMatchObject(refused);
    expect((await copyPlaybook("pupil", "book", { workspace: "personal" }, db)).orgId).toBeNull();
  });

  it("refuses to share a firm playbook, and allows sharing a personal one", async () => {
    const db = world();
    await expect(
      sharePlaybook("pupil", "p@example.com", "book", { emails: ["x@example.com"], role: "viewer" }, db),
    ).rejects.toMatchObject(refused);
    // Past the gate: it fails later, for an address that is not a LiTT user.
    await expect(
      sharePlaybook("pupil", "p@example.com", "personal", { emails: ["x@example.com"], role: "viewer" }, db),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("does not belong") });
  });

  it("lets them delete their own firm playbook, and edit a personal one", async () => {
    const db = world();
    await expect(
      updatePlaybookContent("pupil", "personal", blankPlaybookContent("Edited"), db),
    ).resolves.toMatchObject({ name: "Edited" });
    await expect(deletePlaybook("pupil", "book", db)).resolves.toBeUndefined();
  });

  it("says in the configuration whether the person may write the firm's playbooks", async () => {
    const db = world();
    expect(await playbookConfiguration("pupil", db, ORG)).toMatchObject({ canWriteFirm: false });
    expect(await playbookConfiguration("lawyer", db, ORG)).toMatchObject({ canWriteFirm: true });
  });
});
