// The assistant's tools that organize a project's files: the same operations as
// the connected-apps tools (`mcp.tools.organize.ts`), through the same service,
// so the web chat and Claude produce the same plan for the same matter.
//
// The confirmation is in the chat: propose_organization writes nothing and
// returns the plan with a token tied to this person, this conversation, this
// project and the plan; the model shows the plan, the person answers, and only
// then apply_organization (same operations, that token) writes. A plan that is
// not the one shown, or a project that changed in between, writes nothing.
// A person in training (any stage) is offered only the tree, as in MCP: the
// project chat withholds the writing tools (allowOrganizeWrites).

import { z } from "zod";
import { checkOrganizeConfirm, signOrganizeConfirm } from "../../../../lib/organizeConfirm";
import type { ServiceFailure } from "../../../../lib/serviceResult";
import type { Db } from "../../../../lib/supabase";
import {
  applyOrganization,
  createOrganizedFolder,
  getMatterTree,
  organizeDirectly,
  organizeOperationsSchema,
  proposeOrganization,
  undoLastOrganization,
  type OrganizeOp,
} from "../../../projects/projects.service";

export const ORGANIZE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "list_matter_tree",
  "create_folder",
  "move_documents",
  "rename_document",
  "propose_organization",
  "apply_organization",
  "undo_last_organization",
]);

const MAX_MOVES = 20;
const TREE_DOCS = 300;
const NO_PROJECT = "Organizing files works inside a project: this conversation has none.";
const idText = z.string().uuid();

type Ctx = {
  db: Db;
  userId: string;
  userEmail: string | null;
  projectId: string | null;
  /** The conversation the confirmation is tied to. */
  conversationId: string | null;
};

/** A refusal in the words the module authored, as the tool's result. */
function refusal(failed: ServiceFailure): Record<string, unknown> {
  switch (failed.kind) {
    case "error":
      return { error: "That could not be done right now. Nothing was changed.", code: "unavailable" };
    case "not_found":
      return { error: "The project was not found.", code: "not_found" };
    case "conflict":
      return { error: failed.detail, code: failed.code ?? "conflict", next_step: "Call propose_organization again, show the user the plan and ask again." };
    default:
      return { error: failed.detail, code: failed.code ?? failed.kind };
  }
}

function legacyRefusal(kind: string, detail?: string): Record<string, unknown> {
  switch (kind) {
    case "forbidden":
      return { error: "The project was not found.", code: "not_found" };
    case "role_forbidden":
      return { error: detail ?? "You do not have permission to organize documents in this project.", code: "forbidden" };
    case "parent_not_found":
    case "folder_not_found":
      return { error: "That folder was not found in this project. Use an id from list_matter_tree.", code: "folder_not_found" };
    case "validation":
      return { error: detail ?? "That name is not valid.", code: "invalid_request" };
    default:
      return { error: "That could not be done right now. Nothing was changed.", code: "unavailable" };
  }
}

const parseOperations = (raw: unknown) => organizeOperationsSchema.safeParse(raw);

/** Run one organize tool; the result is the JSON the model reads. */
export async function runOrganizeTool(name: string, args: Record<string, unknown>, ctx: Ctx): Promise<Record<string, unknown>> {
  const { db, userId, projectId } = ctx;
  if (!projectId) return { error: NO_PROJECT, code: "no_project" };
  const actor = { projectId, userId, userEmail: ctx.userEmail ?? undefined };
  const who = { userId, connection: ctx.conversationId ?? "", workspace: projectId, matterId: projectId };

  switch (name) {
    case "list_matter_tree": {
      const tree = await getMatterTree(db, actor);
      if (!tree.ok) return refusal(tree);
      const data = tree.data;
      const documents = data.documents.filter((d) => d.id !== data.indexDocumentId).sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : a.id < b.id ? -1 : 1));
      return {
        can_organize: data.canOrganize,
        folders: data.folders.map((f) => ({ id: f.id, name: f.name, parent_folder_id: f.parent_folder_id, kind: f.system_kind === "unclassified" ? "por_clasificar" : "folder" })),
        documents: documents.slice(0, TREE_DOCS).map((d) => ({ id: d.id, filename: d.filename, file_type: d.file_type, folder_id: d.folder_id })),
        total_documents: documents.length,
        truncated: documents.length > TREE_DOCS,
        index_document_id: data.indexDocumentId,
      };
    }
    case "create_folder": {
      const parent = args.parent_folder_id;
      const made = await createOrganizedFolder(db, { ...actor, name: args.name, parent_folder_id: typeof parent === "string" && parent ? parent : null });
      if (!made.ok) return legacyRefusal(made.kind, "detail" in made ? made.detail : undefined);
      const folder = made.folder as { id: string; name: string; parent_folder_id: string | null };
      return { folder_id: folder.id, name: folder.name, parent_folder_id: folder.parent_folder_id ?? null };
    }
    case "move_documents": {
      const ids = z.array(idText).min(1).max(MAX_MOVES).safeParse(args.document_ids);
      const to = z.union([idText, z.null()]).safeParse(args.folder_id ?? null);
      if (!ids.success || !to.success) return { error: `Give 1 to ${MAX_MOVES} document ids and a folder id (or null), as listed by list_matter_tree.`, code: "invalid_request" };
      const operations: OrganizeOp[] = [...new Set(ids.data)].map((document_id) => ({ op: "move_document", document_id, to: to.data }));
      const done = await organizeDirectly(db, { ...actor, source: "chat", operations });
      return done.ok ? { changed: done.data.changed, folder_id: to.data, undo: "undo_last_organization puts them back." } : refusal(done);
    }
    case "rename_document": {
      const id = idText.safeParse(args.document_id);
      if (!id.success || typeof args.filename !== "string") return { error: "Give a document id from list_matter_tree and the new file name.", code: "invalid_request" };
      const done = await organizeDirectly(db, { ...actor, source: "chat", operations: [{ op: "rename_document", document_id: id.data, filename: args.filename }] });
      return done.ok ? { changed: done.data.changed, undo: "undo_last_organization restores the old name." } : refusal(done);
    }
    case "propose_organization": {
      let operations: OrganizeOp[] | undefined;
      if (args.operations !== undefined) {
        const parsed = parseOperations(args.operations);
        if (!parsed.success) return { error: "The operations are not valid: use only create_folder, move_folder, rename_folder, move_document and rename_document with ids from list_matter_tree.", code: "invalid_operations" };
        operations = parsed.data as OrganizeOp[];
      }
      const planned = await proposeOrganization(db, { ...actor, operations });
      if (!planned.ok) return refusal(planned);
      const plan = planned.data;
      const { ticket, expiresAt } = signOrganizeConfirm(who, { planHash: plan.plan_hash, treeHash: plan.tree_hash });
      return {
        confirmation_required: true,
        nothing_changed: true,
        proposed_by: plan.mode === "rules" ? "LiTT (by file name)" : "you",
        count: plan.count,
        plan: plan.text,
        operations: plan.operations,
        confirm_token: ticket,
        confirm_token_expires_at: expiresAt,
        next_step: `Show the user these ${plan.count} change(s) in your reply and ask whether to apply them. If they say yes, call apply_organization with the same operations and confirm set to confirm_token. Nothing is deleted.`,
      };
    }
    case "apply_organization": {
      const parsed = parseOperations(args.operations);
      if (!parsed.success || typeof args.confirm !== "string") return { error: "Give the operations exactly as propose_organization returned them, and its confirm_token.", code: "invalid_operations" };
      const confirmed = checkOrganizeConfirm(args.confirm, who);
      if (!confirmed.ok) return { error: confirmed.detail, code: confirmed.code, next_step: "Call propose_organization again, show the user the plan and ask again." };
      const done = await applyOrganization(db, { ...actor, source: "chat", operations: parsed.data as OrganizeOp[], expect: { planHash: confirmed.planHash, treeHash: confirmed.treeHash } });
      return done.ok
        ? { changed: done.data.changed, new_folders: done.data.new_folders, index_updated: done.data.index_updated, undo: "undo_last_organization puts the moves and renames back." }
        : refusal(done);
    }
    case "undo_last_organization": {
      const undone = await undoLastOrganization(db, { ...actor, source: "chat" });
      return undone.ok
        ? { reverted: undone.data.reverted, left_as_they_are: undone.data.skipped, index_updated: undone.data.index_updated }
        : refusal(undone);
    }
    default:
      return { error: "Unknown tool.", code: "unknown_tool" };
  }
}
