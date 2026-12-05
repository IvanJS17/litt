import { beforeEach, describe, expect, it, vi } from "vitest";

// The assistant's organize tools: what a proposal writes (nothing), what the
// confirmation is tied to, and that the tools belong only to a turn that may
// write documents and to a project chat (never to a person in training: see
// streamingToolGating.test.ts and the project chat prepare tests).
const h = vi.hoisted(() => ({ propose: vi.fn(), apply: vi.fn(), direct: vi.fn(), undo: vi.fn(), folder: vi.fn(), tree: vi.fn() }));
vi.mock("../../../../projects/projects.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../projects/projects.service")>()),
  proposeOrganization: (...a: unknown[]) => h.propose(...a),
  applyOrganization: (...a: unknown[]) => h.apply(...a),
  organizeDirectly: (...a: unknown[]) => h.direct(...a),
  undoLastOrganization: (...a: unknown[]) => h.undo(...a),
  createOrganizedFolder: (...a: unknown[]) => h.folder(...a),
  getMatterTree: (...a: unknown[]) => h.tree(...a),
}));

import { ORGANIZE_TOOL_NAMES, runOrganizeTool } from "../organizeTools";
import { DOCUMENT_MUTATING_TOOL_NAMES, PROJECT_EXTRA_TOOLS, TOOLS, toolName, withoutDocumentMutatingTools } from "../toolSchemas";
import { requiredCapabilities, withAllowedTools } from "../toolCapabilities";
import { SUBAGENT_EXCLUDED_TOOL_NAMES } from "../delegateTools";

const P = "11111111-1111-4111-8111-111111111111";
const D1 = "33333333-3333-4333-8333-333333333331";
const F1 = "44444444-4444-4444-8444-444444444441";
const OPS = [{ op: "create_folder", ref: "new1", name: "Pruebas", parent: null }, { op: "move_document", document_id: D1, to: "new1" }];
const PLAN = { operations: OPS, text: "1. Create folder «Pruebas» at the top level\n2. Move «a.pdf» to «Pruebas»", plan_hash: "p".repeat(64), tree_hash: "t".repeat(64), mode: "rules", count: 2 };
const ctx = (over: object = {}) => ({ db: {} as never, userId: "user-ana", userEmail: "ana@firm.test", projectId: P, conversationId: "chat-1", ...over });
const run = (name: string, args: Record<string, unknown> = {}, over: object = {}) => runOrganizeTool(name, args, ctx(over));

beforeEach(() => {
  process.env.DOWNLOAD_SIGNING_SECRET = "test-signing-secret";
  vi.clearAllMocks();
  h.propose.mockResolvedValue({ ok: true, data: PLAN });
  h.apply.mockResolvedValue({ ok: true, data: { ledger_id: "l1", changed: 1, tree_hash: "x", new_folders: [{ ref: "new1", id: F1 }], index_updated: true } });
  h.direct.mockResolvedValue({ ok: true, data: { ledger_id: "l1", changed: 1, tree_hash: "x", new_folders: [], index_updated: true } });
  h.undo.mockResolvedValue({ ok: true, data: { ledger_id: "l2", undone_ledger_id: "l1", reverted: 2, skipped: 0, tree_hash: "y", index_updated: true } });
  h.folder.mockResolvedValue({ ok: true, folder: { id: F1, name: "Pruebas", parent_folder_id: null } });
});

describe("the tools exist only where they are allowed", () => {
  const allTools = [...TOOLS, ...PROJECT_EXTRA_TOOLS];
  it("are offered in a project chat only, never in the general chat", () => {
    const general = TOOLS.map((t) => toolName(t));
    const project = PROJECT_EXTRA_TOOLS.map((t) => toolName(t));
    for (const name of ORGANIZE_TOOL_NAMES) {
      expect(general, name).not.toContain(name);
      expect(project, name).toContain(name);
    }
  });
  it("are declared with a capability: the tree is a read, the rest write; a read-only connected-app turn gets only the tree", () => {
    expect(requiredCapabilities("list_matter_tree")).toEqual(["read"]);
    for (const name of [...ORGANIZE_TOOL_NAMES].filter((n) => n !== "list_matter_tree")) expect(requiredCapabilities(name), name).toEqual(["write"]);
    expect(withAllowedTools(allTools, ["read"]).map((t) => toolName(t)).filter((n) => ORGANIZE_TOOL_NAMES.has(n ?? ""))).toEqual(["list_matter_tree"]);
  });
  it("are withheld from a turn that may not write documents (a read-only collaborator's), except for reading the tree", () => {
    const kept = withoutDocumentMutatingTools(allTools).map((t) => toolName(t));
    for (const name of ORGANIZE_TOOL_NAMES) expect(kept.includes(name), name).toBe(name === "list_matter_tree");
    for (const name of ORGANIZE_TOOL_NAMES) expect(DOCUMENT_MUTATING_TOOL_NAMES.has(name), name).toBe(name !== "list_matter_tree");
  });
  it("are not given to a subagent, whose answer the person never confirms (the tree may be read)", () => {
    for (const name of ORGANIZE_TOOL_NAMES) expect(SUBAGENT_EXCLUDED_TOOL_NAMES.has(name), name).toBe(name !== "list_matter_tree");
  });
  it("have no tool that deletes", () => {
    expect([...ORGANIZE_TOOL_NAMES].filter((n) => /delete|remove|trash/.test(n))).toEqual([]);
    const schema = JSON.stringify(PROJECT_EXTRA_TOOLS.find((t) => toolName(t) === "propose_organization"));
    expect(schema).not.toMatch(/delete|remove|trash/i);
  });
  it("lets the three generators name a folder", () => {
    for (const name of ["generate_docx", "generate_excel", "generate_ppt"]) {
      const tool = TOOLS.find((t) => toolName(t) === name) as { function: { parameters: { properties: Record<string, unknown> } } };
      expect(Object.keys(tool.function.parameters.properties), name).toContain("folder_id");
    }
  });
});

describe("propose_organization / apply_organization in the chat", () => {
  it("proposes without writing and hands back the plan, the operations and a token", async () => {
    const out = await run("propose_organization");
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.direct).not.toHaveBeenCalled();
    expect(h.propose.mock.calls[0][1]).toMatchObject({ projectId: P, userId: "user-ana", operations: undefined });
    expect(out).toMatchObject({ confirmation_required: true, nothing_changed: true, count: 2, plan: PLAN.text, operations: OPS });
    expect(typeof out.confirm_token).toBe("string");
  });

  it("applies exactly what was shown, with the hashes of the plan and tree, recorded as the chat's", async () => {
    const { confirm_token } = (await run("propose_organization")) as { confirm_token: string };
    const out = await run("apply_organization", { operations: OPS, confirm: confirm_token });
    expect(h.apply.mock.calls[0][1]).toMatchObject({ projectId: P, source: "chat", operations: OPS, expect: { planHash: PLAN.plan_hash, treeHash: PLAN.tree_hash } });
    expect(out).toMatchObject({ changed: 1, new_folders: [{ ref: "new1", id: F1 }] });
  });

  it("refuses a token from another conversation, person or project, a made-up one, and writes nothing", async () => {
    const { confirm_token } = (await run("propose_organization")) as { confirm_token: string };
    for (const over of [{ conversationId: "chat-2" }, { userId: "user-bea" }, { projectId: "99999999-9999-4999-8999-999999999999" }]) {
      expect(await run("apply_organization", { operations: OPS, confirm: confirm_token }, over), JSON.stringify(over)).toMatchObject({ code: "confirmation_invalid" });
    }
    expect(await run("apply_organization", { operations: OPS, confirm: "nope" })).toMatchObject({ code: "confirmation_invalid" });
    expect(h.apply).not.toHaveBeenCalled();
  });

  it("passes plan_stale on and tells the model to propose again; a plan with an operation that deletes is not valid", async () => {
    const { confirm_token } = (await run("propose_organization")) as { confirm_token: string };
    h.apply.mockResolvedValueOnce({ ok: false, kind: "conflict", detail: "The project changed.", code: "plan_stale" });
    expect(await run("apply_organization", { operations: OPS, confirm: confirm_token })).toMatchObject({ code: "plan_stale", next_step: expect.stringContaining("propose_organization again") });
    expect(await run("apply_organization", { operations: [{ op: "delete_folder", folder_id: F1 }], confirm: confirm_token })).toMatchObject({ code: "invalid_operations" });
    expect(await run("propose_organization", { operations: [{ op: "delete_folder", folder_id: F1 }] })).toMatchObject({ code: "invalid_operations" });
    expect(h.propose).toHaveBeenCalledTimes(1);
  });

  it("says a viewer cannot, and that a conversation with no project has nothing to organize", async () => {
    h.propose.mockResolvedValueOnce({ ok: false, kind: "forbidden", detail: "You do not have permission to organize documents in this project." });
    expect(await run("propose_organization")).toMatchObject({ code: "forbidden" });
    expect(await run("propose_organization", {}, { projectId: null })).toMatchObject({ code: "no_project" });
    expect(h.propose).toHaveBeenCalledTimes(1);
  });
});

describe("small changes and undo in the chat", () => {
  it("moves, renames and creates through the recorded path", async () => {
    await run("move_documents", { document_ids: [D1, D1], folder_id: F1 });
    expect(h.direct.mock.calls[0][1]).toMatchObject({ source: "chat", operations: [{ op: "move_document", document_id: D1, to: F1 }] });
    await run("rename_document", { document_id: D1, filename: "Demanda.pdf" });
    expect(h.direct.mock.calls[1][1].operations).toEqual([{ op: "rename_document", document_id: D1, filename: "Demanda.pdf" }]);
    expect(await run("create_folder", { name: "Pruebas" })).toMatchObject({ folder_id: F1 });
    expect(await run("move_documents", { document_ids: ["not-an-id"], folder_id: null })).toMatchObject({ code: "invalid_request" });
    expect(h.direct).toHaveBeenCalledTimes(2);
  });

  it("undoes the last change", async () => {
    expect(await run("undo_last_organization")).toMatchObject({ reverted: 2, left_as_they_are: 0 });
    h.undo.mockResolvedValueOnce({ ok: false, kind: "unprocessable", detail: "There is no applied change to undo.", code: "nothing_to_undo" });
    expect(await run("undo_last_organization")).toMatchObject({ code: "nothing_to_undo" });
  });
});
