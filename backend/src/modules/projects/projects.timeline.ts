// The timeline of a matter: what happened to its documents between two
// instants, newest first, and what the asker took out of LiTT in that time. It
// shows what a member of the matter can already see (versions, changes, the
// Papelera, organization) and only the asker's own outputs; the firm's activity
// log is not opened. Names, counts, dates and states only: no document text.
// It writes nothing.

import { checkProjectAccess } from "../../lib/access";
import { matterPapeleraEvents, ownDocumentOutputs, type OwnOutputEvent } from "../../lib/audit";
import { newestRows } from "../../lib/newestRows";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { readDocumentHistory, readTimelineDocuments, type TimelineDocument } from "../documents/documents.service";
import { parseBriefSince } from "./projects.brief";
import type { Db } from "./projects.shared";

/** The most rows read from one source; a source that reaches it is named as incomplete. */
export const TIMELINE_LIMITS = { rowsPerSource: 1000 };
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;

export type TimelineWindow = { since: string; until: string };

/**
 * The window a caller asks for, in UTC: `until` is now by default and `since`
 * 30 days before it. Both follow the brief's rule for an instant.
 */
export function timelineWindow(args: { since?: string; until?: string }, now = Date.now()): ServiceResult<TimelineWindow> {
  const until = args.until === undefined ? new Date(now).toISOString() : parseBriefSince(args.until, now);
  const since = args.since === undefined ? null : parseBriefSince(args.since, now);
  if (!until || (args.since !== undefined && !since))
    return failure("validation", "since and until must be a date and time in ISO 8601 with its zone, not in the future, like 2026-12-20T00:00:00-06:00.");
  const from = since ?? new Date(Date.parse(until) - DEFAULT_WINDOW_DAYS * DAY_MS).toISOString();
  const span = Date.parse(until) - Date.parse(from);
  if (span <= 0) return failure("validation", "since must be earlier than until.");
  if (span > MAX_WINDOW_DAYS * DAY_MS)
    return failure("validation", `The window from since to until can be ${MAX_WINDOW_DAYS} days at most. Ask for a shorter one.`);
  return ok({ since: from, until });
}

export type TimelineDocumentRef = { id: string; name: string; in_trash?: true };

export type TimelineKind =
  | "document_added"
  | "version_added"
  | "version_deleted"
  | "changes_proposed"
  | "changes_decided"
  | "organized"
  | "trashed"
  | "restored"
  | "deleted_for_good";

export type TimelineEvent = { at: string; kind: TimelineKind; via_client_id?: string | null } & Record<string, unknown>;

export type OwnOutputs = {
  text_to_connected_apps: { document: TimelineDocumentRef; times: number; characters: number }[];
  exported_files: { document: TimelineDocumentRef; version_id: unknown; variant: unknown; bytes: unknown; sha256: unknown; times: number }[];
  web_downloads: { document: TimelineDocumentRef; times: number; how: string[] }[];
};

export type MatterTimeline = {
  matter: { id: string; name: string; matter_number: string | null };
  /** Every event of the window, newest first. */
  events: TimelineEvent[];
  held_documents_left_out: number;
  incomplete_sources: string[];
  /** Only when asked for. */
  your_outputs?: OwnOutputs;
};

const documentRef = ({ id, name, in_trash }: TimelineDocument): TimelineDocumentRef => ({ id, name, ...(in_trash ? { in_trash: true as const } : {}) });

/** The rows of each group, in the order of their first row: newest first when the rows are. */
function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

type LedgerRow = { id: string; source: "chat" | "mcp"; kind: string; actor_user_id: string | null; ops: { op: string; id?: string }[]; created_at: string };

/** One event per batch of the organize tools. `hidden` are the documents the timeline does not speak of. */
function organizedEvents(rows: readonly LedgerRow[], userId: string, hidden: ReadonlySet<string>): TimelineEvent[] {
  return rows.flatMap((row) => {
    const shown = row.ops.filter((item) => !((item.op === "move_document" || item.op === "rename_document") && hidden.has(item.id ?? "")));
    if (shown.length === 0 && row.ops.length > 0) return [];
    const documents = (op: string) => new Set(shown.flatMap((item) => (item.op === op && item.id ? [item.id] : []))).size;
    return [
      {
        at: row.created_at,
        kind: "organized" as const,
        documents_moved: documents("move_document"),
        documents_renamed: documents("rename_document"),
        undo: row.kind === "undo",
        via: row.source === "chat" ? "assistant" : "connected_app",
        by_you: row.actor_user_id === userId,
      },
    ];
  });
}

/** The asker's outputs by document, the one that left most recently first. */
function summarizeOutputs(rows: readonly OwnOutputEvent[], shown: ReadonlyMap<string, TimelineDocument>): OwnOutputs {
  const newest = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  // A ZIP's one row stands for each document it lists.
  const perDocument = newest.flatMap((row) => {
    const listed = row.document_id
      ? [row.document_id]
      : ((row.detail?.documents ?? []) as { document_id?: string }[]).map((item) => item.document_id ?? "");
    return listed.flatMap((id) => {
      const document = shown.get(id);
      return document ? [{ action: row.action, detail: row.detail ?? {}, document }] : [];
    });
  });
  const of = (action: OwnOutputEvent["action"]) => perDocument.filter((row) => row.action === action);
  return {
    text_to_connected_apps: groupBy(of("mcp.client_ai_egress"), (row) => row.document.id).map((group) => ({
      document: documentRef(group[0].document),
      times: group.length,
      characters: group.reduce((total, row) => total + (Number(row.detail.characters) || 0), 0),
    })),
    exported_files: groupBy(of("mcp.document_exported"), ({ document, detail }) =>
      JSON.stringify([document.id, detail.version_id, detail.variant, detail.sha256]),
    ).map((group) => {
      const { version_id, variant, bytes, sha256 } = group[0].detail;
      return { document: documentRef(group[0].document), version_id, variant, bytes, sha256, times: group.length };
    }),
    web_downloads: groupBy(of("document.downloaded"), (row) => row.document.id).map((group) => ({
      document: documentRef(group[0].document),
      times: group.length,
      how: [...new Set(group.map((row) => String(row.detail.how)))],
    })),
  };
}

export async function getMatterTimeline(
  db: Db,
  args: { projectId: string; userId: string; userEmail?: string; window: TimelineWindow; withOutputs: boolean },
): Promise<ServiceResult<MatterTimeline>> {
  const { projectId, userId, userEmail } = args;
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found");
  try {
    const { data, error } = await db.from("projects").select("name, cm_number, index_document_id").eq("id", projectId).maybeSingle();
    if (error) return internalFailure(error);
    const project = data as { name?: string | null; cm_number?: string | null; index_document_id?: string | null } | null;

    // The matter's index is left out, and so is every document whose current version is held.
    const all = (await readTimelineDocuments(db, projectId)).filter((d) => d.id !== project?.index_document_id);
    const held = all.filter((d) => d.held);
    const shown = new Map(all.filter((d) => !d.held).map((d) => [d.id, d]));
    const hidden = new Set([...held.map((d) => d.id), ...(project?.index_document_id ? [project.index_document_id] : [])]);
    const range = { ...args.window, limit: TIMELINE_LIMITS.rowsPerSource };

    const history = await readDocumentHistory(db, { documentIds: [...shown.keys()], userId, ...range });
    const ledger = await newestRows<LedgerRow>(
      "timeline.organization",
      () =>
        db
          .from("matter_organization_ledger")
          .select("id, source, kind, actor_user_id, ops, created_at", { count: "exact" })
          .eq("project_id", projectId)
          .gte("created_at", range.since)
          .lte("created_at", range.until),
      "created_at",
      range.limit,
    );
    const papelera = await matterPapeleraEvents(db, { projectId, userId, ...range });
    const outputs = args.withOutputs ? await ownDocumentOutputs(db, { userId, documentIds: [...shown.keys()], ...range }) : null;

    const ref = (documentId: string) => documentRef(shown.get(documentId)!);
    const events: TimelineEvent[] = [];

    // A document's first version is the document being added; the rest are versions.
    const addedInWindow = (at: string | null): at is string =>
      at !== null && Date.parse(at) >= Date.parse(range.since) && Date.parse(at) <= Date.parse(range.until);
    for (const group of groupBy(history.added.rows, (version) => version.document_id)) {
      const versions = [...group].sort(
        (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.version_number ?? 1) - (b.version_number ?? 1),
      );
      const document = shown.get(versions[0].document_id)!;
      // A read cut at its limit may have left the first version out: then only number one stands for it.
      const first =
        addedInWindow(document.created_at) && (!history.added.reachedLimit || (versions[0].version_number ?? 1) === 1)
          ? versions[0]
          : null;
      for (const version of versions) {
        const who = { by: version.created_by_name, via_client_id: version.via_client_id };
        events.push(
          version === first
            ? { at: document.created_at!, kind: "document_added", document: ref(document.id), origin: version.source, ...who }
            : {
                at: version.created_at,
                kind: "version_added",
                document: ref(document.id),
                version: { id: version.id, number: version.version_number, label: version.label },
                origin: version.source,
                ...who,
              },
        );
      }
    }
    for (const version of history.deleted.rows)
      events.push({
        at: version.deleted_at,
        kind: "version_deleted",
        document: ref(version.document_id),
        version: { id: version.id, number: version.version_number },
      });
    for (const group of groupBy(history.proposed.rows, (row) => `${row.document_id} ${row.version_id}`))
      events.push({
        at: group[0].created_at,
        kind: "changes_proposed",
        document: ref(group[0].document_id),
        version_id: group[0].version_id,
        count: group.length,
        // Only when it is known: LiTT removes a connection's record 30 days after it ends, and a change
        // proposed before the record existed has none either. Absent says the origin is not recorded.
        ...(group.some((row) => !!row.origin_grant_id) ? { from_connected_app: true } : {}),
      });
    const decided = history.decided.rows
      .filter((row) => row.status !== "pending")
      .map((row) => ({
        ...row,
        // `gone`: closed because a file from outside no longer had it as LiTT proposed it, which is nobody's decision.
        outcome:
          row.status === "accepted"
            ? "accepted"
            : row.status === "gone"
              ? "no_longer_found"
              : row.resolved_via === "mcp_withdrawal"
                ? "withdrawn"
                : "rejected",
        via: row.resolved_via === "mcp" || row.resolved_via === "mcp_withdrawal" ? "connected_app" : row.resolved_via,
      }));
    for (const group of groupBy(decided, (row) => JSON.stringify([row.document_id, row.resolved_version_id, row.outcome, row.via, row.by_you])))
      events.push({
        at: group[0].resolved_at,
        kind: "changes_decided",
        document: ref(group[0].document_id),
        count: group.length,
        outcome: group[0].outcome,
        via: group[0].via,
        by_you: group[0].by_you,
        resulting_version_id: group[0].resolved_version_id,
      });
    events.push(...organizedEvents(ledger.rows, userId, hidden));
    for (const row of papelera.rows) {
      if (hidden.has(row.documentId)) continue;
      events.push({
        at: row.at,
        kind: row.kind,
        document: { id: row.documentId, name: row.name ?? "Untitled document" },
        via: row.via,
        by_you: row.byYou,
      });
    }
    // Newest first; events of one instant keep one order from call to call.
    const sortKey = new Map(events.map((event) => [event, JSON.stringify(event)]));
    events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (sortKey.get(a)! < sortKey.get(b)! ? -1 : 1));

    const sources = {
      versions_added: history.added,
      versions_deleted: history.deleted,
      changes_proposed: history.proposed,
      changes_decided: history.decided,
      organized: ledger,
      papelera,
      ...(outputs ? { your_outputs: outputs } : {}),
    };
    return ok({
      matter: { id: projectId, name: project?.name ?? "", matter_number: project?.cm_number ?? null },
      events,
      held_documents_left_out: held.length,
      incomplete_sources: Object.entries(sources).flatMap(([name, source]) => (source.reachedLimit ? [name] : [])),
      ...(outputs ? { your_outputs: summarizeOutputs(outputs.rows, shown) } : {}),
    });
  } catch (error) {
    return internalFailure(error);
  }
}
