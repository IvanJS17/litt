import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableDb } from "../../../__tests__/helpers/tableDb";

// The organize service over an in-memory database: what a plan writes, what it
// refuses to write, the ledger, undo, the index and the landing folder. The
// permission check and the two document writers of the index are stood in.
const h = vi.hoisted(() => ({
  access: vi.fn(),
  note: vi.fn(),
  save: vi.fn(),
}));
vi.mock("../../../lib/access", async (original) => ({
  ...(await original<typeof import("../../../lib/access")>()),
  checkProjectAccess: h.access,
}));
vi.mock("../../documents/documents.service", async (original) => ({
  ...(await original<typeof import("../../documents/documents.service")>()),
  createNoteDocument: (...a: unknown[]) => h.note(...a),
  saveMarkdownEdit: (...a: unknown[]) => h.save(...a),
}));

import {
  applyOrganization,
  createOrganizedFolder,
  ensureUnclassifiedFolder,
  landingFolderForUpload,
  organizeDirectly,
  proposeOrganization,
  refreshMatterIndex,
  undoLastOrganization,
} from "../projects.service";
import { planHash, type Op } from "../projects.organizePlan";

const P = "00000000-0000-4000-8000-0000000000aa";
const U = "00000000-0000-4000-8000-0000000000bb";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { projectId: P, userId: U, userEmail: "ana@firm.test" };

type Rows = Record<string, Record<string, unknown>[]>;
function world(extra: Rows = {}) {
  const tables: Rows = {
    projects: [{ id: P, name: "Caso Pérez", cm_number: "CM-1", index_document_id: null, index_tree_hash: null }],
    project_subfolders: [{ id: id(1), project_id: P, name: "Contratos", parent_folder_id: null, system_kind: null }],
    documents: [
      { id: id(101), project_id: P, folder_id: null, current_version_id: id(201), created_at: "2026-11-02T10:00:00Z", archived_at: null },
      { id: id(102), project_id: P, folder_id: null, current_version_id: id(202), created_at: "2026-11-03T10:00:00Z", archived_at: null },
      { id: id(103), project_id: P, folder_id: id(1), current_version_id: id(203), created_at: "2026-11-04T10:00:00Z", archived_at: null },
    ],
    document_versions: [
      { id: id(201), document_id: id(101), filename: "Demanda inicial.docx", file_type: "docx", deleted_at: null },
      { id: id(202), document_id: id(102), filename: "IMG_0032.jpg", file_type: "jpg", deleted_at: null },
      { id: id(203), document_id: id(103), filename: "Contrato.pdf", file_type: "pdf", deleted_at: null },
    ],
    matter_organization_ledger: [],
    ...extra,
  };
  const inner = tableDb(tables, { unique: { project_subfolders: [["project_id", "system_kind"]] } });
  // Real rows get created_at from the database; the stand-in needs it to order the ledger.
  let tick = 0;
  const from = (table: string) => {
    const builder = (inner.db as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> }).from(table);
    if (table !== "matter_organization_ledger") return builder;
    return { ...builder, insert: (row: Record<string, unknown>) => builder.insert({ ...row, created_at: `2026-12-04T10:00:${String(++tick).padStart(2, "0")}Z` }) };
  };
  return { db: { from, rpc: inner.db.rpc } as never, tables, calls: inner.calls };
}

const ledger = (w: ReturnType<typeof world>) => w.tables.matter_organization_ledger;
const folderOf = (w: ReturnType<typeof world>, n: number) => w.tables.documents.find((d) => d.id === id(n))?.folder_id ?? null;
const nameOf = (w: ReturnType<typeof world>, n: number) => w.tables.document_versions.find((v) => v.id === id(n))?.filename;

/** The plan as propose returns it, and the hashes a confirmation carries. */
async function proposed(w: ReturnType<typeof world>, operations?: Op[]) {
  const result = await proposeOrganization(w.db, { ...actor, operations });
  if (!result.ok) throw new Error(`propose failed: ${JSON.stringify(result)}`);
  return result.data;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.access.mockResolvedValue({ ok: true, projectRole: "editor", project: { org_id: null } });
  h.note.mockImplementation(async () => ({ ok: true, data: { document_id: id(900), version_id: id(901), filename: "00 - Índice del asunto.md", project_id: P } }));
  h.save.mockResolvedValue({ ok: true, data: { id: id(902), version_number: 2 } });
});

describe("proposing a plan", () => {
  it("writes nothing and answers with the same plan every time", async () => {
    const w = world();
    const before = JSON.stringify(w.tables);
    const a = await proposed(w);
    const b = await proposed(w);
    expect(a).toEqual(b);
    expect(a.mode).toBe("rules");
    expect(a.text).toContain("Create folder «Demanda y contestación»");
    expect(JSON.stringify(w.tables)).toBe(before);
    expect(h.note).not.toHaveBeenCalled();
  });

  it("is the same for the chat and for a connected app: nothing in it depends on the source", async () => {
    const w = world();
    expect((await proposed(w)).plan_hash).toBe(planHash((await proposed(w)).operations));
  });

  it("says there is nothing to organize when no rule matches", async () => {
    const w = world();
    w.tables.documents = w.tables.documents.filter((d) => d.id === id(102));
    expect(await proposeOrganization(w.db, actor)).toMatchObject({ ok: false, code: "nothing_to_organize" });
  });

  it("refuses a viewer and a stranger, and writes nothing", async () => {
    const w = world();
    h.access.mockResolvedValueOnce({ ok: true, projectRole: "viewer", project: { org_id: null } });
    expect(await proposeOrganization(w.db, actor)).toMatchObject({ ok: false, kind: "forbidden" });
    h.access.mockResolvedValueOnce({ ok: false });
    expect(await proposeOrganization(w.db, actor)).toMatchObject({ ok: false, kind: "not_found" });
  });

  it("judges a plan the assistant wrote against the tree", async () => {
    const w = world();
    expect(await proposeOrganization(w.db, { ...actor, operations: [{ op: "move_document", document_id: id(777), to: null }] })).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(await proposeOrganization(w.db, { ...actor, operations: [{ op: "move_folder", folder_id: id(1), to: id(1) }] })).toMatchObject({
      ok: false,
      code: "folder_cycle",
    });
  });
});

describe("applying a plan", () => {
  it("applies exactly the plan shown, records it and keeps the matter's index current", async () => {
    const w = world();
    const plan = await proposed(w);
    const applied = await applyOrganization(w.db, {
      ...actor,
      source: "mcp",
      operations: plan.operations,
      expect: { planHash: plan.plan_hash, treeHash: plan.tree_hash },
    });
    expect(applied).toMatchObject({ ok: true });
    expect(w.tables.project_subfolders.map((f) => f.name)).toContain("Demanda y contestación");
    const demandaFolder = w.tables.project_subfolders.find((f) => f.name === "Demanda y contestación")!.id;
    expect(folderOf(w, 101)).toBe(demandaFolder);
    expect(folderOf(w, 102)).toBeNull();
    // One insert-only record, with both tree hashes and the items by real ids.
    expect(ledger(w)).toHaveLength(1);
    expect(ledger(w)[0]).toMatchObject({ project_id: P, actor_user_id: U, source: "mcp", kind: "plan", plan_hash: plan.plan_hash, tree_before: plan.tree_hash });
    expect(ledger(w)[0].tree_after).not.toBe(plan.tree_hash);
    expect(JSON.stringify(ledger(w)[0].ops)).toContain(demandaFolder as string);
    // The index was written once, from names alone.
    expect(h.note).toHaveBeenCalledTimes(1);
    expect(w.tables.projects[0]).toMatchObject({ index_document_id: id(900) });
  });

  it("writes nothing when the tree changed after the plan was shown (plan_stale)", async () => {
    const w = world();
    const plan = await proposed(w);
    // Somebody moved a file in the meantime.
    w.tables.documents.find((d) => d.id === id(102))!.folder_id = id(1);
    const tablesBefore = JSON.stringify(w.tables);
    const applied = await applyOrganization(w.db, { ...actor, source: "chat", operations: plan.operations, expect: { planHash: plan.plan_hash, treeHash: plan.tree_hash } });
    expect(applied).toMatchObject({ ok: false, kind: "conflict", code: "plan_stale" });
    expect(JSON.stringify(w.tables)).toBe(tablesBefore);
  });

  it("writes nothing when the operations are not the ones that were confirmed (plan_changed)", async () => {
    const w = world();
    const plan = await proposed(w);
    const other: Op[] = [{ op: "move_document", document_id: id(101), to: id(1) }];
    const tablesBefore = JSON.stringify(w.tables);
    const applied = await applyOrganization(w.db, { ...actor, source: "chat", operations: other, expect: { planHash: plan.plan_hash, treeHash: plan.tree_hash } });
    expect(applied).toMatchObject({ ok: false, code: "plan_changed" });
    expect(JSON.stringify(w.tables)).toBe(tablesBefore);
  });

  it("refuses a viewer without writing", async () => {
    const w = world();
    const plan = await proposed(w);
    h.access.mockResolvedValue({ ok: true, projectRole: "viewer", project: { org_id: null } });
    const tablesBefore = JSON.stringify(w.tables);
    expect(await applyOrganization(w.db, { ...actor, source: "mcp", operations: plan.operations, expect: { planHash: plan.plan_hash, treeHash: plan.tree_hash } })).toMatchObject({ ok: false, kind: "forbidden" });
    expect(JSON.stringify(w.tables)).toBe(tablesBefore);
  });

  it("puts back what it did when a step fails, and leaves no ledger row", async () => {
    const w = world();
    // The second step cannot be written: the photo's version row is gone.
    w.tables.document_versions = w.tables.document_versions.filter((v) => v.id !== id(202));
    const done = await organizeDirectly(w.db, {
      ...actor,
      source: "chat",
      operations: [
        { op: "move_document", document_id: id(101), to: id(1) },
        { op: "rename_document", document_id: id(102), filename: "Foto.jpg" },
      ],
    });
    expect(done).toMatchObject({ ok: false, code: "apply_failed" });
    expect(folderOf(w, 101)).toBeNull();
    expect(ledger(w)).toHaveLength(0);
  });

  it("keeps the matter's index document where it is and out of every move", async () => {
    const w = world();
    w.tables.projects[0].index_document_id = id(900);
    w.tables.documents.push({ id: id(900), project_id: P, folder_id: null, current_version_id: id(901), created_at: "2026-12-01T10:00:00Z", archived_at: null });
    w.tables.document_versions.push({ id: id(901), document_id: id(900), filename: "00 - Índice del asunto.md", file_type: "md", deleted_at: null });
    expect(await proposeOrganization(w.db, { ...actor, operations: [{ op: "move_document", document_id: id(900), to: id(1) }] })).toMatchObject({ ok: false, code: "index_protected" });
    const rules = await proposed(w);
    expect(JSON.stringify(rules.operations)).not.toContain(id(900));
  });

  it("applies a small direct change with the same rules and records it", async () => {
    const w = world();
    const done = await organizeDirectly(w.db, { ...actor, source: "chat", operations: [{ op: "move_document", document_id: id(102), to: id(1) }] });
    expect(done).toMatchObject({ ok: true });
    expect(folderOf(w, 102)).toBe(id(1));
    expect(ledger(w)[0]).toMatchObject({ kind: "direct", source: "chat" });
    expect(await organizeDirectly(w.db, { ...actor, source: "chat", operations: [{ op: "move_folder", folder_id: id(1), to: id(1) }] })).toMatchObject({ ok: false, code: "folder_cycle" });
  });
});

describe("undoing", () => {
  async function appliedWorld() {
    const w = world();
    const operations: Op[] = [
      { op: "create_folder", ref: "new1", name: "Pruebas", parent: null },
      { op: "move_document", document_id: id(102), to: "new1" },
      { op: "rename_document", document_id: id(101), filename: "Demanda.docx" },
    ];
    const plan = await proposed(w, operations);
    const applied = await applyOrganization(w.db, { ...actor, source: "mcp", operations, expect: { planHash: plan.plan_hash, treeHash: plan.tree_hash } });
    if (!applied.ok) throw new Error(JSON.stringify(applied));
    return { w, plan, applied: applied.data };
  }

  it("puts every item back where it was and records the undo, once", async () => {
    const { w, plan } = await appliedWorld();
    const undone = await undoLastOrganization(w.db, { ...actor, source: "chat" });
    expect(undone).toMatchObject({ ok: true, data: { reverted: 2, skipped: 0 } });
    expect(folderOf(w, 102)).toBeNull();
    expect(nameOf(w, 201)).toBe("Demanda inicial.docx");
    // The tree is the one the plan was shown on, except for the folder that was made (never deleted).
    expect(w.tables.project_subfolders.map((f) => f.name)).toContain("Pruebas");
    expect(ledger(w)).toHaveLength(2);
    expect(ledger(w)[1]).toMatchObject({ kind: "undo", undo_of: ledger(w)[0].id, plan_hash: plan.plan_hash });
    // A change is undone once: the next undo has nothing to revert.
    expect(await undoLastOrganization(w.db, { ...actor, source: "chat" })).toMatchObject({ ok: false, code: "nothing_to_undo" });
  });

  it("leaves an item that changed since, and says so", async () => {
    const { w } = await appliedWorld();
    // A person moved the photo again after the plan.
    w.tables.documents.find((d) => d.id === id(102))!.folder_id = id(1);
    const undone = await undoLastOrganization(w.db, { ...actor, source: "mcp" });
    expect(undone).toMatchObject({ ok: true, data: { reverted: 1, skipped: 1 } });
    expect(folderOf(w, 102)).toBe(id(1));
    expect(nameOf(w, 201)).toBe("Demanda inicial.docx");
  });

  it("refuses a viewer and has nothing to undo on a matter nobody organized", async () => {
    const w = world();
    expect(await undoLastOrganization(w.db, { ...actor, source: "mcp" })).toMatchObject({ ok: false, code: "nothing_to_undo" });
    h.access.mockResolvedValue({ ok: true, projectRole: "viewer", project: { org_id: null } });
    expect(await undoLastOrganization(w.db, { ...actor, source: "mcp" })).toMatchObject({ ok: false, kind: "forbidden" });
  });

  it("undoes the last change of the matter, not an older one", async () => {
    const { w } = await appliedWorld();
    await organizeDirectly(w.db, { ...actor, source: "chat", operations: [{ op: "move_document", document_id: id(103), to: null }] });
    await undoLastOrganization(w.db, { ...actor, source: "chat" });
    expect(folderOf(w, 103)).toBe(id(1));
    // The earlier plan is still applied.
    expect(folderOf(w, 102)).not.toBeNull();
  });
});

describe("the matter's index", () => {
  it("is written once for a tree and again only when the tree changes", async () => {
    const w = world();
    expect(await refreshMatterIndex(w.db, actor)).toBe(true);
    expect(h.note).toHaveBeenCalledTimes(1);
    const written = h.note.mock.calls[0][1] as { markdown: string; source: string; title: string };
    expect(written).toMatchObject({ source: "generated", title: "00 - Índice del asunto" });
    expect(written.markdown).toContain("Demanda inicial.docx");
    expect(written.markdown).toContain("**Contratos**");
    // Same tree: no new version.
    expect(await refreshMatterIndex(w.db, actor)).toBe(false);
    expect(h.save).not.toHaveBeenCalled();
    // A change in the tree writes a new version of the same document.
    w.tables.documents.push({ id: id(900), project_id: P, folder_id: null, current_version_id: id(901), created_at: "2026-12-01T10:00:00Z", archived_at: null });
    w.tables.documents.find((d) => d.id === id(102))!.folder_id = id(1);
    expect(await refreshMatterIndex(w.db, actor)).toBe(true);
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0][1]).toMatchObject({ documentId: id(900), baseVersionId: id(901), source: "generated" });
  });

  it("never contains the text of a document", async () => {
    const w = world({ document_texts: [{ document_id: id(101), text: "SECRETO-DEL-CLIENTE" }] });
    await refreshMatterIndex(w.db, actor);
    expect(JSON.stringify(h.note.mock.calls)).not.toContain("SECRETO-DEL-CLIENTE");
  });

  it("does not fail the change that asked for it when it cannot be written", async () => {
    const w = world();
    h.note.mockResolvedValue({ ok: false, kind: "unavailable", detail: "storage" });
    expect(await createOrganizedFolder(w.db, { ...actor, name: "Pruebas" })).toMatchObject({ ok: true });
    expect(w.tables.project_subfolders.map((f) => f.name)).toContain("Pruebas");
  });
});

describe("creating a folder", () => {
  it("uses the web's rules (a viewer is refused, a stranger's parent is not found) and refreshes the index", async () => {
    const w = world();
    expect(await createOrganizedFolder(w.db, { ...actor, name: "Pruebas", parent_folder_id: id(1) })).toMatchObject({ ok: true });
    expect(h.note).toHaveBeenCalledTimes(1);
    expect(await createOrganizedFolder(w.db, { ...actor, name: "X", parent_folder_id: id(404) })).toMatchObject({ ok: false, kind: "parent_not_found" });
    h.access.mockResolvedValue({ ok: true, projectRole: "viewer", project: { org_id: null } });
    expect(await createOrganizedFolder(w.db, { ...actor, name: "Y" })).toMatchObject({ ok: false, kind: "role_forbidden" });
  });
});

describe("«Por clasificar»", () => {
  it("is created once per matter and found again, also when two uploads ask at the same time", async () => {
    const w = world();
    const [a, b] = await Promise.all([ensureUnclassifiedFolder(w.db, { projectId: P, userId: U }), ensureUnclassifiedFolder(w.db, { projectId: P, userId: U })]);
    expect(a).toBe(b);
    const again = await ensureUnclassifiedFolder(w.db, { projectId: P, userId: U });
    expect(again).toBe(a);
    const landing = w.tables.project_subfolders.filter((f) => f.system_kind === "unclassified");
    expect(landing).toHaveLength(1);
    expect(landing[0]).toMatchObject({ name: "Por clasificar", parent_folder_id: null });
  });

  it("leaves the documents that already exist where they are", async () => {
    const w = world();
    await ensureUnclassifiedFolder(w.db, { projectId: P, userId: U });
    expect(w.tables.documents.every((d) => d.folder_id === null || d.folder_id === id(1))).toBe(true);
  });
});

describe("the landing folder for a connected application's upload", () => {
  it("is «Por clasificar» for a person who may add files, made on demand and reused", async () => {
    const w = world();
    const first = await landingFolderForUpload(w.db, actor);
    expect(first).toEqual(expect.any(String));
    expect(await landingFolderForUpload(w.db, actor)).toBe(first);
    expect(w.tables.project_subfolders.filter((f) => f.system_kind === "unclassified")).toHaveLength(1);
  });

  it("makes nothing for a viewer or a stranger: the upload itself refuses them", async () => {
    const w = world();
    h.access.mockResolvedValueOnce({ ok: true, projectRole: "viewer", project: { org_id: null } });
    expect(await landingFolderForUpload(w.db, actor)).toBeNull();
    h.access.mockResolvedValueOnce({ ok: false });
    expect(await landingFolderForUpload(w.db, actor)).toBeNull();
    expect(w.tables.project_subfolders.filter((f) => f.system_kind === "unclassified")).toHaveLength(0);
  });
});
