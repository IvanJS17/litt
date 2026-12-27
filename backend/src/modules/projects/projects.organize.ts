// Organizing a matter's files for the assistant and for connected applications
// (design: "work from Claude as in LiTT", S2 and S3). The tools call these
// functions; they reuse the services behind the web's folder routes
// (`projects.folders.ts`, the document rename) so the rules and the permission
// (`docs.organize`, no second factor: moving a folder is outside AGENTS rule 1)
// are the web's.
//
// - A plan (create folders, move and rename) is proposed without writing, and
//   applied only with the hashes of what was shown: a plan that is not the one
//   shown, or a tree that changed since, writes nothing.
// - Every change goes into the insert-only ledger (`matter_organization_ledger`)
//   so the last one can be undone. Nothing here deletes a document or a folder;
//   undoing a folder's creation leaves the (empty) folder.
// - The matter's index document and the «Por clasificar» landing folder live
//   here too. The index is written by LiTT from names and dates alone.

import { checkProjectAccess } from "../../lib/access";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { can, DOCS_ORGANIZE_FORBIDDEN } from "../../lib/permissions";
import { reportError } from "../../lib/observability/report";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { createNoteDocument, saveMarkdownEdit } from "../documents/documents.service";
import { createProjectFolder, moveProjectDocument, updateProjectFolder } from "./projects.folders";
import { renameProjectDocument } from "./projects.documents";
import {
  INDEX_FILENAME,
  UNCLASSIFIED_FOLDER_NAME,
  planHash,
  renderMatterIndex,
  renderPlan,
  rulePlan,
  treeHash,
  validatePlan,
  type Op,
  type PlanItem,
  type Tree,
  type TreeDoc,
} from "./projects.organizePlan";
import type { Db } from "./projects.shared";

export type OrganizeSource = "chat" | "mcp";
type Actor = { projectId: string; userId: string; userEmail?: string };

export const PLAN_STALE_CODE = "plan_stale";
export const PLAN_CHANGED_CODE = "plan_changed";

// ---------------------------------------------------------------------------
// Reading the tree
// ---------------------------------------------------------------------------

export type MatterTree = Tree & {
  documents: (TreeDoc & { current_version_id: string | null })[];
  matterName: string;
  matterNumber: string | null;
  /** The matter's organization, or null for a personal one. */
  matterOrgId: string | null;
  indexTreeHash: string | null;
};

/** Documents per page wherever a matter's documents are paged in that order. */
export const MATTER_DOCUMENTS_PAGE = 100;

/** The documents a matter lists, its index left out, in the order every listing of the tree pages them: name, then id. */
export const listedDocuments = <T extends { id: string; filename: string }>(tree: { documents: T[]; indexDocumentId: string | null }): T[] =>
  tree.documents
    .filter((d) => d.id !== tree.indexDocumentId)
    .sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : a.id < b.id ? -1 : 1));

export type MatterIndexState = { document_id: string | null; up_to_date: boolean };

/** Whether the matter's index was written from the tree as it is now. */
const indexState = (tree: MatterTree): MatterIndexState => ({
  document_id: tree.indexDocumentId,
  up_to_date: tree.indexDocumentId !== null && tree.indexTreeHash === treeHash(tree),
});

async function loadTree(db: Db, projectId: string): Promise<MatterTree> {
  const { data: project, error } = await db
    .from("projects")
    .select("name, cm_number, org_id, index_document_id, index_tree_hash")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw error;
  const folders = await selectAllByKey<Record<string, unknown>>("organize.folders", () =>
    db.from("project_subfolders").select("id, name, parent_folder_id, system_kind").eq("project_id", projectId),
  );
  const docs = await selectAllByKey<{
    id: string;
    folder_id: string | null;
    current_version_id: string | null;
    created_at: string | null;
  }>("organize.documents", () =>
    db
      .from("documents")
      .select("id, folder_id, current_version_id, created_at")
      .eq("project_id", projectId)
      .is("archived_at", null)
      // The matter's tree and its index do not list what is in the Papelera.
      .is("trashed_at", null),
  );
  const versions = new Map(
    (
      await selectInBatches<{ id: string; filename: string | null; file_type: string | null }>(
        "organize.versions",
        docs.map((d) => d.current_version_id),
        (batch) => db.from("document_versions").select("id, filename, file_type").in("id", batch).is("deleted_at", null),
      )
    ).map((v) => [v.id, v]),
  );
  const row = project as { name?: string | null; cm_number?: string | null; org_id?: string | null; index_document_id?: string | null; index_tree_hash?: string | null } | null;
  return {
    matterName: row?.name ?? "",
    matterNumber: row?.cm_number ?? null,
    matterOrgId: row?.org_id ?? null,
    indexDocumentId: row?.index_document_id ?? null,
    indexTreeHash: row?.index_tree_hash ?? null,
    folders: folders.map((f) => ({
      id: f.id as string,
      name: f.name as string,
      parent_folder_id: (f.parent_folder_id as string | null) ?? null,
      system_kind: (f.system_kind as string | null) ?? null,
    })),
    documents: docs.map((d) => {
      const v = d.current_version_id ? versions.get(d.current_version_id) : undefined;
      return {
        id: d.id,
        filename: v?.filename ?? "Untitled document",
        file_type: v?.file_type ?? null,
        folder_id: d.folder_id ?? null,
        created_at: d.created_at ?? null,
        current_version_id: d.current_version_id,
      };
    }),
  };
}

/** The role's permission to organize, or the refusal in the web's words. */
async function organizerAccess(db: Db, actor: Actor): Promise<ServiceResult<null>> {
  const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found");
  if (!can(access.projectRole, "docs.organize")) return failure("forbidden", DOCS_ORGANIZE_FORBIDDEN);
  return ok(null);
}

/** The matter's folders and documents, for anyone who can open the matter. */
export async function getMatterTree(
  db: Db,
  actor: Actor,
): Promise<ServiceResult<MatterTree & { canOrganize: boolean; hash: string; index: MatterIndexState }>> {
  const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found");
  try {
    const tree = await loadTree(db, actor.projectId);
    return ok({ ...tree, canOrganize: can(access.projectRole, "docs.organize"), hash: treeHash(tree), index: indexState(tree) });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * How many documents a matter holds, counted as its tree counts them (the index
 * is not one), and the state of its index. Reads only: the index is not rewritten.
 */
export async function getMatterDocumentSummary(
  db: Db,
  actor: Actor,
): Promise<ServiceResult<{ document_count: number; index: MatterIndexState }>> {
  const tree = await getMatterTree(db, actor);
  if (!tree.ok) return tree;
  const { documents, indexDocumentId, index } = tree.data;
  return ok({ document_count: documents.filter((d) => d.id !== indexDocumentId).length, index });
}

// ---------------------------------------------------------------------------
// Proposing a plan: no writes
// ---------------------------------------------------------------------------

export type ProposedPlan = {
  operations: Op[];
  text: string;
  plan_hash: string;
  tree_hash: string;
  mode: "rules" | "given";
  count: number;
};

/**
 * What would be done. With `operations`, those (judged against the tree); without,
 * the file-name rules. Writes nothing. An empty answer means nothing to organize.
 */
export async function proposeOrganization(
  db: Db,
  actor: Actor & { operations?: Op[] },
): Promise<ServiceResult<ProposedPlan>> {
  const allowed = await organizerAccess(db, actor);
  if (!allowed.ok) return allowed;
  try {
    const tree = await loadTree(db, actor.projectId);
    const mode = actor.operations ? "given" : "rules";
    const operations = actor.operations ?? rulePlan(tree);
    if (operations.length === 0)
      return failure("unprocessable", "There is nothing to organize: no loose file matches a rule.", "nothing_to_organize");
    const checked = validatePlan(tree, operations);
    if (!checked.ok) return failure("validation", checked.detail, checked.code);
    return ok({
      operations,
      text: renderPlan(tree, operations),
      plan_hash: planHash(operations),
      tree_hash: treeHash(tree),
      mode,
      count: operations.length,
    });
  } catch (error) {
    return internalFailure(error);
  }
}

// ---------------------------------------------------------------------------
// Applying, with the ledger
// ---------------------------------------------------------------------------

/** One executed item as the ledger keeps it: real ids; a created folder carries the id it got. */
type LedgerItem = PlanItem & { created_id?: string };

async function insertLedger(
  db: Db,
  row: {
    projectId: string;
    userId: string;
    source: OrganizeSource;
    kind: "plan" | "direct" | "undo";
    planHash: string;
    before: string;
    after: string;
    items: LedgerItem[];
    undoOf?: string;
  },
): Promise<{ id: string } | { error: unknown }> {
  const { data, error } = await db
    .from("matter_organization_ledger")
    .insert({
      project_id: row.projectId,
      actor_user_id: row.userId,
      source: row.source,
      kind: row.kind,
      plan_hash: row.planHash,
      tree_before: row.before,
      tree_after: row.after,
      ops: row.items,
      undo_of: row.undoOf ?? null,
    })
    .select("id")
    .single();
  if (error || !data) return { error: error ?? new Error("ledger_insert_returned_no_data") };
  return { id: (data as { id: string }).id };
}

type Step = { ok: true } | { ok: false; detail: string; code?: string };

async function moveDocumentTo(db: Db, actor: Actor, documentId: string, folderId: string | null): Promise<Step> {
  const moved = await moveProjectDocument(db, { ...actor, documentId, folder_id: folderId });
  return moved.ok ? { ok: true } : { ok: false, detail: "A document could not be moved.", code: moved.kind };
}
async function renameDocumentTo(db: Db, actor: Actor, documentId: string, filename: string): Promise<Step> {
  const renamed = await renameProjectDocument(db, { ...actor, documentId, filename });
  return renamed.ok ? { ok: true } : { ok: false, detail: "A document could not be renamed.", code: renamed.kind };
}
async function moveFolderTo(db: Db, actor: Actor, folderId: string, parent: string | null): Promise<Step> {
  const moved = await updateProjectFolder(db, { ...actor, folderId, body: { parent_folder_id: parent } });
  return moved.ok ? { ok: true } : { ok: false, detail: "A folder could not be moved.", code: moved.kind };
}
async function renameFolderTo(db: Db, actor: Actor, folderId: string, name: string): Promise<Step> {
  const renamed = await updateProjectFolder(db, { ...actor, folderId, body: { name } });
  return renamed.ok ? { ok: true } : { ok: false, detail: "A folder could not be renamed.", code: renamed.kind };
}

/** Put one item back where it was; the reverse of what the item did. */
function reverseOf(db: Db, actor: Actor, item: LedgerItem): Promise<Step> | null {
  switch (item.op) {
    case "move_document":
      return moveDocumentTo(db, actor, item.id, item.from);
    case "rename_document":
      return renameDocumentTo(db, actor, item.id, item.from);
    case "move_folder":
      return moveFolderTo(db, actor, item.id, item.from);
    case "rename_folder":
      return renameFolderTo(db, actor, item.id, item.from);
    default:
      return null;
  }
}

/**
 * Run validated items in order. A failure puts back what was already done, in
 * reverse, and reports it; a created folder stays (nothing is ever deleted).
 */
async function execute(
  db: Db,
  actor: Actor,
  items: PlanItem[],
): Promise<{ ok: true; done: LedgerItem[] } | { ok: false; detail: string; code: string; undone: number; kept: number }> {
  const refs = new Map<string, string>();
  const resolve = (id: string | null) => (id !== null && refs.has(id) ? refs.get(id)! : id);
  const done: LedgerItem[] = [];
  for (const item of items) {
    let step: Step;
    let entry: LedgerItem = item;
    if (item.op === "create_folder") {
      const made = await createProjectFolder(db, { ...actor, name: item.name, parent_folder_id: resolve(item.parent) });
      if (made.ok) {
        const created = (made.folder as { id: string }).id;
        refs.set(item.ref, created);
        entry = { ...item, created_id: created };
        step = { ok: true };
      } else step = { ok: false, detail: "A folder could not be created.", code: made.kind };
    } else {
      // A move may point at a folder this plan just created.
      entry = item.op === "move_document" || item.op === "move_folder" ? { ...item, to: resolve(item.to) } : item;
      step = await (forwardOf(db, actor, entry as LedgerItem) ?? Promise.resolve<Step>({ ok: true }));
    }
    if (!step.ok) {
      let undone = 0;
      for (const previous of [...done].reverse()) {
        const back = reverseOf(db, actor, previous);
        if (back && (await back.catch(() => ({ ok: false }) as Step)).ok) undone++;
      }
      return { ok: false, detail: step.detail, code: step.code ?? "apply_failed", undone, kept: refs.size };
    }
    done.push(entry);
  }
  return { ok: true, done };
}

/** Do one item forward (the item says where it goes in `to`). */
function forwardOf(db: Db, actor: Actor, item: LedgerItem): Promise<Step> | null {
  switch (item.op) {
    case "move_document":
      return moveDocumentTo(db, actor, item.id, item.to);
    case "rename_document":
      return renameDocumentTo(db, actor, item.id, item.to);
    case "move_folder":
      return moveFolderTo(db, actor, item.id, item.to);
    case "rename_folder":
      return renameFolderTo(db, actor, item.id, item.to);
    default:
      return null;
  }
}

export type AppliedResult = {
  ledger_id: string;
  changed: number;
  tree_hash: string;
  new_folders: { ref: string; id: string }[];
  index_updated: boolean;
};

async function applyOps(
  db: Db,
  actor: Actor & {
    source: OrganizeSource;
    kind: "plan" | "direct";
    operations: Op[];
    expect?: { planHash: string; treeHash: string };
  },
): Promise<ServiceResult<AppliedResult>> {
  const allowed = await organizerAccess(db, actor);
  if (!allowed.ok) return allowed;
  try {
    const before = await loadTree(db, actor.projectId);
    const hashBefore = treeHash(before);
    const operationsHash = planHash(actor.operations);
    if (actor.expect) {
      if (actor.expect.planHash !== operationsHash)
        return failure("conflict", "These are not the operations the person confirmed. Nothing was changed.", PLAN_CHANGED_CODE);
      if (actor.expect.treeHash !== hashBefore)
        return failure(
          "conflict",
          "The matter's folders or documents changed after the plan was shown. Nothing was changed.",
          PLAN_STALE_CODE,
        );
    }
    const checked = validatePlan(before, actor.operations);
    if (!checked.ok) return failure("validation", checked.detail, checked.code);

    const ran = await execute(db, actor, checked.items);
    if (!ran.ok)
      return failure(
        "unprocessable",
        `${ran.detail} ${ran.undone} earlier change(s) were put back${ran.kept ? ` and ${ran.kept} new folder(s) were kept` : ""}.`,
        "apply_failed",
      );
    const hashAfter = treeHash(await loadTree(db, actor.projectId));
    const ledger = await insertLedger(db, {
      projectId: actor.projectId,
      userId: actor.userId,
      source: actor.source,
      kind: actor.kind,
      planHash: operationsHash,
      before: hashBefore,
      after: hashAfter,
      items: ran.done,
    });
    if ("error" in ledger) {
      // No record, no undo: put everything back rather than leave an unrecorded change.
      reportError(ledger.error, { tags: { component: "organize", operation: "organize.ledger_insert" } });
      for (const item of [...ran.done].reverse()) await reverseOf(db, actor, item)?.catch(() => undefined);
      return failure("unavailable", "The change could not be recorded, so it was not kept.", "ledger_unavailable");
    }
    const indexUpdated = await refreshMatterIndex(db, actor);
    return ok({
      ledger_id: ledger.id,
      changed: ran.done.filter((i) => i.op !== "create_folder").length,
      tree_hash: hashAfter,
      new_folders: ran.done.flatMap((i) => (i.op === "create_folder" && i.created_id ? [{ ref: i.ref, id: i.created_id }] : [])),
      index_updated: indexUpdated,
    });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Apply the operations the person confirmed (hashes of the plan and of the tree it was shown on). */
export const applyOrganization = (
  db: Db,
  args: Actor & { source: OrganizeSource; operations: Op[]; expect: { planHash: string; treeHash: string } },
) => applyOps(db, { ...args, kind: "plan" });

/** A small change the person asked for in words (move these files, rename this one): same rules, recorded too. */
export const organizeDirectly = (db: Db, args: Actor & { source: OrganizeSource; operations: Op[] }) =>
  applyOps(db, { ...args, kind: "direct" });

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

export type UndoResult = {
  ledger_id: string;
  undone_ledger_id: string;
  reverted: number;
  skipped: number;
  tree_hash: string;
  index_updated: boolean;
};

/** Revert the last change that was applied and not yet undone; items changed since are reported and left. */
export async function undoLastOrganization(
  db: Db,
  actor: Actor & { source: OrganizeSource },
): Promise<ServiceResult<UndoResult>> {
  const allowed = await organizerAccess(db, actor);
  if (!allowed.ok) return allowed;
  try {
    const { data: recent, error } = await db
      .from("matter_organization_ledger")
      .select("id, kind, ops, plan_hash")
      .eq("project_id", actor.projectId)
      .neq("kind", "undo")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return internalFailure(error);
    const { data: undoRows, error: undoError } = await db
      .from("matter_organization_ledger")
      .select("undo_of")
      .eq("project_id", actor.projectId)
      .eq("kind", "undo");
    if (undoError) return internalFailure(undoError);
    const undone = new Set(((undoRows ?? []) as { undo_of: string }[]).map((r) => r.undo_of));
    const last = ((recent ?? []) as { id: string; ops: LedgerItem[]; plan_hash: string }[]).find((r) => !undone.has(r.id));
    if (!last) return failure("unprocessable", "There is no applied change to undo.", "nothing_to_undo");

    const hashBefore = treeHash(await loadTree(db, actor.projectId));
    const tree = await loadTree(db, actor.projectId);
    const folders = new Map(tree.folders.map((f) => [f.id, f]));
    const docs = new Map(tree.documents.map((d) => [d.id, d]));
    const reverted: LedgerItem[] = [];
    let skipped = 0;
    for (const item of [...last.ops].reverse()) {
      if (item.op === "create_folder") continue; // a folder is never deleted
      // Put an item back only if it is still where the ledger left it.
      const stillThere =
        item.op === "move_document"
          ? docs.get(item.id)?.folder_id === item.to
          : item.op === "rename_document"
            ? docs.get(item.id)?.filename === item.to
            : item.op === "move_folder"
              ? folders.get(item.id)?.parent_folder_id === item.to
              : folders.get(item.id)?.name === item.to;
      const step = stillThere ? await reverseOf(db, actor, item) : null;
      if (step?.ok) reverted.push(item);
      else skipped++;
    }
    if (reverted.length === 0)
      return failure(
        "unprocessable",
        "Nothing could be put back: everything it moved or renamed has changed since (created folders are never deleted).",
        "nothing_to_undo",
      );
    const hashAfter = treeHash(await loadTree(db, actor.projectId));
    const ledger = await insertLedger(db, {
      projectId: actor.projectId,
      userId: actor.userId,
      source: actor.source,
      kind: "undo",
      planHash: last.plan_hash,
      before: hashBefore,
      after: hashAfter,
      items: reverted.map((i) => ({ ...i, from: (i as { to: unknown }).to, to: (i as { from: unknown }).from }) as LedgerItem),
      undoOf: last.id,
    });
    if ("error" in ledger) {
      reportError(ledger.error, { tags: { component: "organize", operation: "organize.ledger_insert" } });
      return failure("unavailable", "The undo was done but could not be recorded.", "ledger_unavailable");
    }
    const indexUpdated = await refreshMatterIndex(db, actor);
    return ok({
      ledger_id: ledger.id,
      undone_ledger_id: last.id,
      reverted: reverted.length,
      skipped,
      tree_hash: hashAfter,
      index_updated: indexUpdated,
    });
  } catch (error) {
    return internalFailure(error);
  }
}

// ---------------------------------------------------------------------------
// «Por clasificar» and the index document
// ---------------------------------------------------------------------------

/** The matter's landing folder for uploads nobody filed; created once (the unique index keeps it one). */
export async function ensureUnclassifiedFolder(db: Db, args: { projectId: string; userId: string }): Promise<string> {
  const find = async () => {
    const { data, error } = await db
      .from("project_subfolders")
      .select("id")
      .eq("project_id", args.projectId)
      .eq("system_kind", "unclassified")
      .maybeSingle();
    if (error) throw error;
    return (data as { id: string } | null)?.id ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const { data, error } = await db
    .from("project_subfolders")
    .insert({
      project_id: args.projectId,
      user_id: args.userId,
      name: UNCLASSIFIED_FOLDER_NAME,
      parent_folder_id: null,
      system_kind: "unclassified",
    })
    .select("id")
    .single();
  if (!error && data) return (data as { id: string }).id;
  // Another upload made it first.
  const raced = await find();
  if (raced) return raced;
  throw error ?? new Error("unclassified_folder_missing");
}

/**
 * Where a connected application's upload with no folder chosen goes: the matter's
 * «Por clasificar», made on demand, but only for a person who may add files to
 * the matter (a viewer or a stranger makes nothing: the upload itself refuses
 * them). Null means "no landing folder": the upload keeps its own destination.
 */
export async function landingFolderForUpload(db: Db, actor: Actor): Promise<string | null> {
  const access = await checkProjectAccess(actor.projectId, actor.userId, actor.userEmail, db);
  if (!access.ok || !can(access.projectRole, "content.edit")) return null;
  return ensureUnclassifiedFolder(db, { projectId: actor.projectId, userId: actor.userId });
}

/**
 * Write the matter's index when the tree changed since it was last written.
 * Names, types and dates only; no model. A failure never undoes the change that
 * asked for it: it is reported and the next change tries again.
 */
export async function refreshMatterIndex(db: Db, actor: Actor): Promise<boolean> {
  try {
    const tree = await loadTree(db, actor.projectId);
    const hash = treeHash(tree);
    if (tree.indexDocumentId && tree.indexTreeHash === hash) return false;
    const markdown = renderMatterIndex(tree, { matterName: tree.matterName, matterNumber: tree.matterNumber, now: new Date() });
    let documentId = tree.indexDocumentId;
    if (documentId) {
      const { data: doc } = await db.from("documents").select("current_version_id").eq("id", documentId).maybeSingle();
      const base = (doc as { current_version_id?: string | null } | null)?.current_version_id;
      if (!base) documentId = null;
      else {
        const saved = await saveMarkdownEdit(db, {
          documentId,
          userId: actor.userId,
          userEmail: actor.userEmail,
          text: markdown,
          baseVersionId: base,
          source: "generated",
        });
        // Another refresh wrote the index between the read and the save: it is written.
        if (!saved.ok && saved.kind === "conflict") return false;
        if (!saved.ok) throw new Error(`index_version_failed:${saved.kind}`);
      }
    }
    if (!documentId) {
      const created = await createNoteDocument(db, {
        projectId: actor.projectId,
        userId: actor.userId,
        userEmail: actor.userEmail,
        title: INDEX_FILENAME.replace(/\.md$/, ""),
        markdown,
        source: "generated",
      });
      if (!created.ok) throw new Error(`index_create_failed:${created.kind}`);
      documentId = created.data.document_id;
    }
    const { error } = await db
      .from("projects")
      .update({ index_document_id: documentId, index_tree_hash: hash })
      .eq("id", actor.projectId);
    if (error) throw error;
    return true;
  } catch (error) {
    reportError(error, { tags: { component: "organize", operation: "organize.index" } });
    return false;
  }
}

/** A new folder asked for by name; the index follows. Same rules as the web's create. */
export async function createOrganizedFolder(
  db: Db,
  args: Actor & { name: unknown; parent_folder_id?: string | null },
) {
  const made = await createProjectFolder(db, args);
  if (made.ok) await refreshMatterIndex(db, args);
  return made;
}
