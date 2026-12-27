// Audit history of user actions -> public.audit_events (see the 20260728
// migration). Fire-and-forget by design: recording an event must NEVER throw
// or block the user-facing path — failures are reported and swallowed.

import { enqueueDbJob } from "./dbq/enqueue";
import type { Db } from "./supabase";
import { AppError } from "./appError";
import { newestRows, newestRowsInBatches, type NewestRows } from "./newestRows";
import { reportError } from "./observability/report";
import type { StreamStopReason } from "./streamRuns";

export type AuditStatus = "completed" | "cancelled" | "failed";

/**
 * The status of a chat turn that ended on its stop path: the user's Stop
 * cancels it, a stream deadline (idle, max lifetime) fails it.
 */
export function stoppedTurnAuditStatus(
  stopReason: StreamStopReason | null | undefined,
): AuditStatus {
  // A released held answer is not a failure: nothing was shown or lost that was owed.
  return stopReason && stopReason !== "user" && stopReason !== "held_released" ? "failed" : "cancelled";
}

export type AuditEventInput = {
  userId: string;
  orgId?: string | null;
  userEmail?: string | null;
  action: string;
  status?: AuditStatus;
  title?: string | null;
  surface?: string | null;
  projectId?: string | null;
  chatId?: string | null;
  documentId?: string | null;
  reviewId?: string | null;
  model?: string | null;
  detail?: Record<string, unknown> | null;
};

/**
 * The raw insert, THROWING on failure. Used by the durable job handler,
 * where a throw is the retry signal. User-facing paths go through
 * recordAudit below, which keeps the never-throw contract.
 */
export async function insertAuditEvent(
  db: Db,
  event: AuditEventInput,
): Promise<void> {
  const { error } = await db.from("audit_events").insert({
    user_id: event.userId,
    org_id: event.orgId ?? null,
    user_email: event.userEmail ?? null,
    action: event.action,
    status: event.status ?? "completed",
    title: event.title?.slice(0, 300) ?? null,
    surface: event.surface ?? null,
    project_id: event.projectId ?? null,
    chat_id: event.chatId ?? null,
    document_id: event.documentId ?? null,
    review_id: event.reviewId ?? null,
    model: event.model ?? null,
    detail: event.detail ?? null,
  });
  if (error)
    throw new AppError("audit.write_failed", `[audit] insert failed: ${error.message}`, {
      cause: error,
    });
}

/**
 * When a person made the call of `action` on a matter before the one being
 * answered. The caller has already written the row of its own call, so the
 * newest one is skipped. Reads that person's rows of that matter and action
 * only, and only the date leaves; a failed read throws.
 */
export async function previousAuditEventAt(
  db: Db,
  { userId, projectId, action }: { userId: string; projectId: string; action: string },
): Promise<string | null> {
  const { data, error } = await db
    .from("audit_events")
    .select("created_at")
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("action", action)
    .order("created_at", { ascending: false })
    .limit(2);
  if (error)
    throw new AppError("audit.read_failed", "[audit] previous event read failed", { cause: error });
  return (data as { created_at: string }[] | null)?.[1]?.created_at ?? null;
}

/** An instant range and the most rows a history read takes. */
type HistoryRange = { since: string; until: string; limit: number };

const PAPELERA_ACTIONS = { "document.trashed": "trashed", "document.restored": "restored", "document.purged": "deleted_for_good" } as const;

export type PapeleraEvent = {
  at: string;
  kind: (typeof PAPELERA_ACTIONS)[keyof typeof PAPELERA_ACTIONS];
  documentId: string;
  /** The name the document had then. */
  name: string | null;
  via: "web" | "connected_app";
  byYou: boolean;
};

/**
 * What happened to a matter's documents in its Papelera, from the audit rows of
 * everyone on the matter. This is the only read of other people's audit rows
 * for a matter's members: three fixed actions, of this matter, and of each row
 * only the date, the document, the name it had, the channel and whether it was
 * the asker leave this function. The caller authorizes the matter first. A
 * failed read throws.
 */
export async function matterPapeleraEvents(
  db: Db,
  { projectId, userId, since, until, limit }: HistoryRange & { projectId: string; userId: string },
): Promise<NewestRows<PapeleraEvent>> {
  type Row = { created_at: string; action: keyof typeof PAPELERA_ACTIONS; document_id: string; title: string | null; surface: string | null; user_id: string | null };
  const { rows, reachedLimit } = await newestRows<Row>(
    "audit.papelera",
    () =>
      db
        .from("audit_events")
        .select("id, created_at, action, document_id, title, surface, user_id", { count: "exact" })
        .eq("project_id", projectId)
        .in("action", Object.keys(PAPELERA_ACTIONS))
        .gte("created_at", since)
        .lte("created_at", until),
    "created_at",
    limit,
  );
  return {
    reachedLimit,
    rows: rows.map((row) => ({
      at: row.created_at,
      kind: PAPELERA_ACTIONS[row.action],
      documentId: row.document_id,
      name: row.title,
      via: row.surface === "mcp" ? "connected_app" : "web",
      byYou: row.user_id === userId,
    })),
  };
}

export type OwnOutputEvent = {
  id: string;
  created_at: string;
  action: "mcp.client_ai_egress" | "mcp.document_exported" | "document.downloaded";
  /** Null on the one row of a ZIP, which lists its documents in `detail`. */
  document_id: string | null;
  detail: Record<string, unknown> | null;
};

/**
 * The asker's own record of what left LiTT: document text sent to a connected
 * application, files exported and files downloaded on the web. Only rows whose
 * `user_id` is the asker's, of these documents, plus the asker's ZIP downloads
 * (of any matter: the caller keeps the documents it asked about). A failed read
 * throws.
 */
export async function ownDocumentOutputs(
  db: Db,
  { userId, documentIds, since, until, limit }: HistoryRange & { userId: string; documentIds: readonly string[] },
): Promise<NewestRows<OwnOutputEvent>> {
  const own = () =>
    db
      .from("audit_events")
      .select("id, created_at, action, document_id, detail", { count: "exact" })
      .eq("user_id", userId)
      .gte("created_at", since)
      .lte("created_at", until);
  const ofDocuments = await newestRowsInBatches<OwnOutputEvent>(
    "audit.outputs",
    documentIds,
    (batch) => own().in("action", ["mcp.client_ai_egress", "mcp.document_exported", "document.downloaded"]).in("document_id", batch),
    "created_at",
    limit,
  );
  const zips = await newestRows<OwnOutputEvent>(
    "audit.zip_outputs",
    () => own().eq("action", "document.downloaded").is("document_id", null),
    "created_at",
    limit,
  );
  const rows = [...ofDocuments.rows, ...zips.rows];
  return { rows, reachedLimit: ofDocuments.reachedLimit || zips.reachedLimit || rows.length >= limit };
}

/** The failure as one event: its own kind, the PostgREST error as the cause. */
function auditWriteFailure(message: string, err: unknown): AppError {
  return err instanceof AppError
    ? err
    : new AppError("audit.write_failed", message, { cause: err });
}

export async function recordAudit(db: Db, event: AuditEventInput): Promise<void> {
  try {
    await insertAuditEvent(db, event);
  } catch (err) {
    // Swallowed by contract, so this is the only place a lost audit row is
    // ever seen: report it, then log the same object (the console bridge
    // knows it is already reported).
    const failure = auditWriteFailure("[audit] insert threw", err);
    reportError(failure, {
      tags: { operation: "audit.write" },
      extra: { action: event.action },
    });
    console.error("[audit] insert threw:", failure);
  }
}

/** Shape of the persisted assistant events we mine for artifact actions. */
type TurnEvent = {
  type?: string;
  filename?: string;
  document_id?: string;
  title?: string;
  skill_id?: string;
  // doc_replicated nests each produced copy under `copies` (see the
  // AssistantEvent union in chat/streaming.ts); the top-level `filename` is the
  // *source* document and there is no top-level document_id.
  copies?: Array<{
    new_filename?: string;
    document_id?: string;
    version_id?: string;
  }>;
  /** A delegation's own events: its subagent's documents are the turn's too. */
  events?: unknown[];
  // LiTT: what a delegation ran on (DelegationEvent).
  delegation_id?: string;
  status?: string;
  route?: string;
  provider?: string;
  model?: string;
  reasoning?: string;
  route_unavailable?: string;
};

/**
 * LiTT: the route, provider, model and reasoning each subagent of a turn ran
 * on, kept on the turn's insert-only audit row. Whether a route could not run
 * is recorded; its message is not.
 */
function subagentRunsOf(events: TurnEvent[]): Record<string, unknown>[] {
  return events
    .filter((ev) => ev?.type === "delegation")
    .map((ev) => {
      const run: Record<string, unknown> = {};
      for (const key of ["delegation_id", "status", "route", "provider", "model", "reasoning"] as const) {
        if (ev[key]) run[key] = ev[key];
      }
      if (ev.route_unavailable) run.route_unavailable = true;
      return run;
    });
}

export type ChatTurnAuditBase = {
  userId: string;
  orgId?: string | null;
  userEmail?: string | null;
  chatId: string | null;
  projectId?: string | null;
  title?: string | null;
  model?: string | null;
  status?: AuditStatus;
  flags?: Record<string, unknown>;
  /**
   * Explicit surface, overriding the projectId-derived default below. Turns
   * that come from neither the web assistant nor a project — the Word add-in,
   * whose chats live in word_chats and carry no chats/projects row — set this
   * so their rows stay distinguishable in the history feed. Unset everywhere
   * else, which keeps the derived behavior exactly as it was.
   */
  surface?: string | null;
};

/**
 * Map one chat turn to the audit rows it should produce: a chat.message row
 * plus one row per artifact (generated/edited/replicated documents, applied
 * skills). Pure, so the direct path and the durable job handler cannot
 * drift apart on what a turn's audit trail looks like.
 */
export function chatTurnAuditEvents(
  base: ChatTurnAuditBase,
  events: unknown[] | null | undefined,
): AuditEventInput[] {
  const surface = base.surface ?? (base.projectId ? "project" : "assistant");
  const subagents = subagentRunsOf((events ?? []) as TurnEvent[]);
  const detail = {
    ...(base.flags ?? {}),
    ...(subagents.length ? { subagents } : {}),
  };
  const rows: AuditEventInput[] = [
    {
      userId: base.userId,
      orgId: base.orgId,
      userEmail: base.userEmail,
      action: "chat.message",
      status: base.status ?? "completed",
      title: base.title,
      surface,
      projectId: base.projectId ?? null,
      chatId: base.chatId,
      model: base.model,
      detail: Object.keys(detail).length ? detail : null,
    },
  ];
  const turnEvents = ((events ?? []) as TurnEvent[]).flatMap((ev) =>
    ev?.type === "delegation" ? [ev, ...((ev.events ?? []) as TurnEvent[])] : [ev],
  );
  for (const ev of turnEvents) {
    // A single doc_replicated event can produce several copies; emit one
    // document.generated row per copy, reading the copy's own new_filename and
    // document_id rather than the (source) top-level filename / absent id.
    if (ev?.type === "doc_replicated") {
      for (const copy of ev.copies ?? []) {
        rows.push({
          userId: base.userId,
      orgId: base.orgId,
          userEmail: base.userEmail,
          action: "document.generated",
          title: copy.new_filename ?? null,
          surface,
          projectId: base.projectId ?? null,
          chatId: base.chatId,
          documentId: copy.document_id ?? null,
          model: base.model,
          detail: null,
        });
      }
      continue;
    }
    const action =
      ev?.type === "doc_created"
        ? "document.generated"
        : ev?.type === "doc_edited"
          ? "document.edited"
          : ev?.type === "skill_applied"
            ? "skill.applied"
            : null;
    if (!action) continue;
    rows.push({
      userId: base.userId,
      orgId: base.orgId,
      userEmail: base.userEmail,
      action,
      title: ev.filename ?? ev.title ?? null,
      surface,
      projectId: base.projectId ?? null,
      chatId: base.chatId,
      documentId: ev.document_id ?? null,
      model: base.model,
      detail: ev.skill_id ? { skill_id: ev.skill_id } : null,
    });
  }
  return rows;
}

/**
 * Record one chat turn directly (1 + N sequential inserts, errors swallowed
 * per row). Kept as the fallback when the durable enqueue below cannot reach
 * the database, and for the tests that pin the row mapping.
 */
export async function recordChatTurn(
  db: Db,
  base: ChatTurnAuditBase,
  events: unknown[] | null | undefined,
): Promise<void> {
  for (const event of chatTurnAuditEvents(base, events)) {
    await recordAudit(db, event);
  }
}

/**
 * Durable entry point for chat-turn audit, used by the chat routes.
 *
 * WHY: the direct path runs 1 + N sequential fire-and-forget inserts AFTER
 * the SSE stream's [DONE] is written — the most likely moment for the
 * process to be torn down — and every failed insert is silently dropped.
 * Enqueuing collapses that window to ONE small insert; the DB-queue worker
 * then performs the fan-out with retries, surviving restarts.
 *
 * At-least-once caveat: a retry after a partial fan-out can duplicate an
 * audit row. For an audit trail, a rare duplicate beats a silent gap.
 *
 * Never throws (audit must never break the user path): if the enqueue
 * itself fails, fall back to the direct path — exactly today's behavior.
 */
export async function enqueueChatTurnAudit(
  db: Db,
  base: ChatTurnAuditBase,
  events: unknown[] | null | undefined,
): Promise<void> {
  try {
    await enqueueDbJob(db, {
      kind: "audit.chat_turn",
      payload: { base, events: events ?? [] },
    });
  } catch (err) {
    // The direct path still runs, so this is a warning; if it fails too,
    // recordAudit reports the lost row itself.
    const failure = auditWriteFailure("[audit] chat-turn enqueue failed", err);
    reportError(failure, {
      level: "warning",
      tags: { component: "dbq", operation: "audit.write" },
    });
    console.error(
      "[audit] chat-turn enqueue failed; falling back to direct inserts:",
      failure,
    );
    await recordChatTurn(db, base, events);
  }
}
