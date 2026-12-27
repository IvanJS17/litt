// The brief of a matter: what it holds, the state of each document, what
// changed since the person's previous brief and how its files are named. One
// function assembles it. Names, counts, dates and states only: no document
// text. It writes nothing.

import { previousAuditEventAt } from "../../lib/audit";
import { selectAllByKey } from "../../lib/batchedQuery";
import type { DownloadNaming } from "../../lib/downloadNaming";
import { namingWorkspaces } from "../../lib/downloadNamer";
import { readDownloadNamingSetting } from "../../lib/downloadNamingStore";
import { internalFailure, failure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isChangeInstant, readDocumentStates, type DocumentState } from "../documents/documents.service";
import { getMatterTree, listedDocuments, type MatterTree } from "./projects.organize";
import type { Db } from "./projects.shared";

/** Documents per page, as the matter's tree lists them. */
export const BRIEF_PAGE = 100;

/** The instant changes are counted from, and where it came from. Null only on a person's first brief of a matter. */
export type BriefSince =
  | { source: "previous_brief" | "given"; at: string }
  | { source: "first_brief"; at: null };

export type BriefTotals = {
  documents: number;
  folders: number;
  documents_with_pending_changes: number;
  pending_changes: number;
  held_drafts: number;
  documents_text_not_ready: number;
};

export type BriefChanges = {
  documents_added: number;
  new_versions: number;
  changes_proposed: number;
  changes_accepted: number;
  changes_rejected: number;
  /** Only the moves made by LiTT's assistant or a connected application are kept with a date. */
  documents_moved_by_assistant_or_app: number;
  documents_moved_to_trash: number;
};

export type BriefDocument = Pick<DocumentState, "current_version" | "training_held" | "pending_changes" | "text" | "new_versions"> & {
  id: string;
  filename: string;
  file_type: string | null;
  folder_id: string | null;
};

export type MatterBrief = {
  matter: { id: string; name: string; matter_number: string | null };
  since: BriefSince;
  documents: BriefDocument[];
  total_documents: number;
  /** What only the first page carries. */
  overview?: {
    changed_since: BriefChanges | null;
    totals: BriefTotals;
    file_names: DownloadNaming & { custom: boolean; belongs_to: "firm" | "person" };
    folders: MatterTree["folders"];
  };
};

/**
 * A date and time a caller gives to count from: ISO 8601 with its zone and not
 * in the future, answered in UTC; null for anything else.
 */
export function parseBriefSince(value: string, now = Date.now()): string | null {
  if (!isChangeInstant(value)) return null;
  const at = Date.parse(value);
  return at <= now ? new Date(at).toISOString() : null;
}

/** The matter's documents that went to the Papelera, or that the organize tools moved, after `since`. */
async function movedSince(db: Db, projectId: string, listed: ReadonlySet<string>, since: string) {
  const trashed = await selectAllByKey<{ id: string }>("brief.trashed", () =>
    db.from("documents").select("id").eq("project_id", projectId).is("archived_at", null).gt("trashed_at", since),
  );
  const ledger = await selectAllByKey<{ id: string; ops: { op: string; id?: string }[] }>("brief.moves", () =>
    db.from("matter_organization_ledger").select("id, ops").eq("project_id", projectId).gt("created_at", since),
  );
  const moved = new Set(
    ledger.flatMap((row) => row.ops.flatMap((item) => (item.op === "move_document" && item.id && listed.has(item.id) ? [item.id] : []))),
  );
  return { trashed: trashed.length, moved: moved.size };
}

/**
 * One page of the brief. `pinned` is the instant the first page decided, so the
 * following pages count from the same one; without it, a given `since` rules,
 * and without that, the person's previous brief of this matter. For the latter
 * the caller has already recorded this call under `auditAction`.
 */
export async function getMatterBrief(
  db: Db,
  args: { projectId: string; userId: string; userEmail?: string; offset: number; since?: string; pinned?: BriefSince; auditAction: string },
): Promise<ServiceResult<MatterBrief>> {
  const { projectId, userId, userEmail, offset } = args;
  let given: string | null = null;
  if (!args.pinned && args.since !== undefined) {
    given = parseBriefSince(args.since);
    if (!given)
      return failure("validation", "since must be a date and time in ISO 8601 with its zone, not in the future.", "invalid_since");
  }
  const tree = await getMatterTree(db, { projectId, userId, userEmail });
  if (!tree.ok) return tree;
  try {
    let since = args.pinned;
    if (!since) {
      const previous = given ? null : await previousAuditEventAt(db, { userId, projectId, action: args.auditAction });
      since = given
        ? { source: "given", at: given }
        : previous
          ? { source: "previous_brief", at: previous }
          : { source: "first_brief", at: null };
    }
    const all = listedDocuments(tree.data);
    const page = all.slice(offset, offset + BRIEF_PAGE);
    const first = offset === 0;
    // The totals come from the same per-document states as the page, over every document.
    const states = await readDocumentStates(db, first ? all : page, since.at);
    if (!states.ok) return states;
    const stateOf = (id: string) => states.data.get(id)!;

    const brief: MatterBrief = {
      matter: { id: projectId, name: tree.data.matterName, matter_number: tree.data.matterNumber },
      since,
      total_documents: all.length,
      documents: page.map((d) => {
        const { current_version, training_held, pending_changes, text, new_versions } = stateOf(d.id);
        return { id: d.id, filename: d.filename, file_type: d.file_type, folder_id: d.folder_id, current_version, pending_changes, training_held, text, new_versions };
      }),
    };
    if (!first) return ok(brief);

    const every = all.map((d) => stateOf(d.id));
    const sum = (count: (state: DocumentState) => number) => every.reduce((total, state) => total + count(state), 0);
    let changed: BriefChanges | null = null;
    if (since.at !== null) {
      const from = Date.parse(since.at);
      const { trashed, moved } = await movedSince(db, projectId, new Set(all.map((d) => d.id)), since.at);
      changed = {
        documents_added: all.filter((d) => d.created_at !== null && Date.parse(d.created_at) > from).length,
        new_versions: sum((s) => s.new_versions ?? 0),
        changes_proposed: sum((s) => s.changes_proposed),
        changes_accepted: sum((s) => s.changes_accepted),
        changes_rejected: sum((s) => s.changes_rejected),
        documents_moved_by_assistant_or_app: moved,
        documents_moved_to_trash: trashed,
      };
    }
    // The workspace that governs the matter's file names, decided as the download namer decides it.
    const governing = await namingWorkspaces(db, [tree.data.matterOrgId]);
    const firm = governing(tree.data.matterOrgId);
    const { naming, custom } = await readDownloadNamingSetting(db, userId, firm);
    brief.overview = {
      changed_since: changed,
      totals: {
        documents: all.length,
        folders: tree.data.folders.length,
        documents_with_pending_changes: sum((s) => (s.pending_changes ? 1 : 0)),
        pending_changes: sum((s) => s.pending_changes ?? 0),
        held_drafts: sum((s) => (s.training_held ? 1 : 0)),
        documents_text_not_ready: sum((s) => (s.text !== null && s.text !== "ready" ? 1 : 0)),
      },
      file_names: { ...naming, custom, belongs_to: firm ? "firm" : "person" },
      folders: tree.data.folders,
    };
    return ok(brief);
  } catch (error) {
    return internalFailure(error);
  }
}
