/**
 * Closing the batches (docs/whatsapp.md). The messages of an assigned group wait in `whatsapp_messages`; a batch
 * of one group closes when the group has been quiet BATCH_QUIET_MS or holds BATCH_MAX_MESSAGES. Closing it:
 *
 *  1. writes its lines to the group's conversation document of that day (the next version of ONE document per
 *     group per day: a version per batch, never per message), then clears the text from the record;
 *  2. in an IGUALA (a retainer matter) with Donna on: asks the classifier whether the batch is a new petition, a
 *     follow-up of an open request, or conversation only. A new petition becomes a request (the same intake as an
 *     email «directo a Donna»: draft request, Donna's triage, the month's cap); a clear follow-up is linked to its
 *     request as new material; anything else stays as material only. With no Donna model/key nothing is asked and
 *     no request is made;
 *  3. in any other matter: nothing more. No request exists there.
 *
 * Everything is done for the person who assigned the group, who must still be able to write in the matter. A message
 * Donna's group door handled (`donna_state`, whatsapp.door.ts) is still written to the day's document as material, but it
 * is NOT read for a petition: the door already answered it or made its one request. Nothing is sent from here. A batch is taken by one process (`status` pending → batching, conditionally).
 */

import { randomUUID } from "node:crypto";
import { AppError } from "../../lib/appError";
import { recordAudit } from "../../lib/audit";
import { storageEnabled } from "../../lib/storage";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { escalationIntakeKey } from "../client-library/client-library.service";
import { appendConversation, conversationFilename } from "../documents/documents.service";
import {
  checkChannelRoute,
  checkIntakeTarget,
  createIntakeRequest,
  findIntakeRequest,
  donnaEnabled,
  linkIntakeDocuments,
  listOpenIntakeRequests,
  nextIntakeRound,
  startIntakeDocumentTriage,
  startIntakeTriage,
} from "../requests/requests.service";
import { classifyBatch, type BatchVerdict } from "./whatsapp.classify";
import { hasWords, titleText, withMediaLines } from "./whatsapp.media";
import {
  BATCH_CLAIM_STALE_MS,
  BATCH_WRITTEN_STALE_MS,
  DOOR_REPLY_STALE_MS,
  MESSAGE_RETENTION_MS,
  BATCH_MAX_MESSAGES,
  BATCH_QUIET_MS,
  MAX_OPEN_REQUESTS_SHOWN,
  MAX_SUBJECT_CHARS,
} from "./whatsapp.shared";

const ZONE = "America/Mexico_City";
const TITLE_MAX = 90;

export type BatchDeps = {
  db: Db;
  now?: () => number;
  append?: typeof appendConversation;
  classify?: typeof classifyBatch;
  triage?: typeof startIntakeTriage;
  documentTriage?: typeof startIntakeDocumentTriage;
  channelGate?: typeof checkChannelRoute;
  /** Whether the server can store files and documents (tests say no to see the channel stop). */
  storage?: () => boolean;
};

type Row = {
  id: string;
  org_id: string;
  group_jid: string;
  project_id: string;
  sender_name: string | null;
  body: string | null;
  kind: string;
  sent_at: string;
  created_at?: string;
  document_id: string | null;
  version_id: string | null;
  /** WhatsApp's id of the message: the client's door keys its one request by it. */
  wa_message_id?: string;
  /** Set by the group door: 'processing' while it works on the message, 'handled' once it answered or handed it to the lawyer. */
  donna_state?: string | null;
};

const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const clockOf = (iso: string) => new Intl.DateTimeFormat("es-MX", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/** One message as lines of the conversation document: who and when, then what they wrote, line by line. */
export function conversationLines(rows: readonly Pick<Row, "sender_name" | "body" | "sent_at">[]): string {
  return rows
    .map((row) => `**${clockOf(row.sent_at)} · ${row.sender_name ?? "Participante"}**\n${(row.body ?? "").split("\n").join("  \n")}\n`)
    .join("\n");
}

/**
 * Whether the group door has this message: it answered it or made its request ('handled'), or is working on it ('processing',
 * which a process that died leaves behind: after BATCH_CLAIM_STALE_MS it is W-3's again).
 */
export function isHandledAtDoor(row: Pick<Row, "donna_state" | "created_at">, nowMs: number): boolean {
  if (row.donna_state === "handled") return true;
  return row.donna_state === "processing" && nowMs - Date.parse(row.created_at ?? "") < BATCH_CLAIM_STALE_MS;
}

export type BatchRunner = {
  tick(): Promise<{ closed: number; concluded: number; expired: number }>;
  /** At start: says plainly (a `[report]` line and the firm's page) when the server cannot store what arrives. */
  startup(): Promise<void>;
};

export function createBatchRunner(deps: BatchDeps): BatchRunner {
  const now = deps.now ?? Date.now;
  const append = deps.append ?? appendConversation;
  const classify = deps.classify ?? classifyBatch;
  const triage = deps.triage ?? startIntakeTriage;
  const documentTriage = deps.documentTriage ?? startIntakeDocumentTriage;
  const channelGate = deps.channelGate ?? checkChannelRoute;
  const storageOn = deps.storage ?? (() => storageEnabled);
  // What each group's failure last said, so a batch that cannot be written is reported once in a while, not every pass.
  const lastReported = new Map<string, number>();
  const REPORT_EVERY_MS = 10 * 60_000;
  let marked: boolean | null = null;

  /** The firm's page says the server cannot keep what arrives while storage is off, and stops saying it when it is back. */
  async function checkChannel(): Promise<boolean> {
    const on = storageOn();
    if (marked !== on) {
      if (!on)
        reportError(new AppError("whatsapp.storage_unavailable", "[whatsapp] the server has no file storage: messages of assigned groups are NOT kept until it is configured"), {
          tags: { operation: "whatsapp.batch.storage" },
        });
      await deps.db.from("whatsapp_sessions").update({ intake_problem: on ? null : "storage" }).eq("wanted", true);
      marked = on;
    }
    return on;
  }

  async function releaseStale(): Promise<void> {
    const before = new Date(now() - BATCH_CLAIM_STALE_MS).toISOString();
    // A message whose own processing died has no text: it is dropped. One taken by a batch that died waits again.
    await deps.db.from("whatsapp_messages").delete().eq("status", "batching").is("body", null).lt("claimed_at", before);
    await deps.db.from("whatsapp_messages").update({ status: "pending", batch_id: null, claimed_at: null }).eq("status", "batching").lt("claimed_at", before);
  }

  async function dueGroups(): Promise<{ orgId: string; groupJid: string }[]> {
    const { data, error } = await deps.db
      .from("whatsapp_messages")
      .select("org_id, group_jid, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(5_000);
    if (error) throw error;
    const groups = new Map<string, { orgId: string; groupJid: string; count: number; last: number }>();
    for (const row of (data ?? []) as { org_id: string; group_jid: string; created_at: string }[]) {
      const key = `${row.org_id}|${row.group_jid}`;
      const entry = groups.get(key) ?? { orgId: row.org_id, groupJid: row.group_jid, count: 0, last: 0 };
      entry.count += 1;
      entry.last = Math.max(entry.last, Date.parse(row.created_at));
      groups.set(key, entry);
    }
    return [...groups.values()].filter((group) => group.count >= BATCH_MAX_MESSAGES || now() - group.last >= BATCH_QUIET_MS);
  }

  async function closeGroup(orgId: string, groupJid: string): Promise<boolean> {
    const batchId = randomUUID();
    const { data: ids, error: idError } = await deps.db
      .from("whatsapp_messages")
      .select("id")
      .eq("org_id", orgId)
      .eq("group_jid", groupJid)
      .eq("status", "pending")
      .order("sent_at", { ascending: true })
      .limit(BATCH_MAX_MESSAGES * 2);
    if (idError) throw idError;
    const wanted = ((ids ?? []) as { id: string }[]).map((row) => row.id);
    if (wanted.length === 0) return false;
    // Taken only if still waiting: a second process finds nothing left to take.
    const { data: taken, error: claimError } = await deps.db
      .from("whatsapp_messages")
      .update({ status: "batching", batch_id: batchId, claimed_at: new Date(now()).toISOString() })
      .in("id", wanted)
      .eq("status", "pending")
      .select("id");
    if (claimError) throw claimError;
    if (((taken ?? []) as unknown[]).length === 0) return false;

    const { data: rowData, error: rowError } = await deps.db
      .from("whatsapp_messages")
      .select("id, org_id, group_jid, project_id, sender_name, body, kind, sent_at, created_at, document_id, version_id")
      .eq("batch_id", batchId)
      .order("sent_at", { ascending: true });
    if (rowError) throw rowError;
    const rows = ((rowData ?? []) as unknown as Row[]).filter((row) => row.body !== null);
    try {
      // What the firm's key read from the pictures and said of the voice notes goes into their lines (docs/media.md).
      // A picture still being read holds a young batch for a little while; an old one goes on with a line that says so.
      const media = await withMediaLines(deps.db, rows, now());
      if (media.hold) {
        await deps.db.from("whatsapp_messages").update({ status: "pending", batch_id: null, claimed_at: null }).eq("batch_id", batchId).eq("status", "batching");
        return false;
      }
      for (const row of media.changed) await deps.db.from("whatsapp_messages").update({ body: row.body }).eq("id", row.id).eq("batch_id", batchId).eq("status", "batching");
      await write(orgId, groupJid, batchId, media.rows as Row[]);
    } catch (error) {
      // Nothing is lost: the batch waits for the next pass.
      await deps.db.from("whatsapp_messages").update({ status: "pending", batch_id: null, claimed_at: null }).eq("batch_id", batchId).eq("status", "batching");
      throw error;
    }
    return true;
  }

  async function write(orgId: string, groupJid: string, batchId: string, rows: Row[]): Promise<void> {
    const { data: groupData, error: groupError } = await deps.db
      .from("whatsapp_groups")
      .select("subject, project_id, assigned_by")
      .eq("org_id", orgId)
      .eq("group_jid", groupJid)
      .maybeSingle();
    if (groupError) throw groupError;
    const group = groupData as { subject: string; project_id: string | null; assigned_by: string | null } | null;
    const projectId = rows[0]?.project_id;
    // A group that is no longer assigned (to this matter) stores nothing: what waited is deleted, not kept.
    if (!group || !group.project_id || !group.assigned_by || group.project_id !== projectId || rows.length === 0) {
      await deps.db.from("whatsapp_messages").delete().eq("batch_id", batchId).eq("status", "batching");
      return;
    }
    const userId = group.assigned_by;
    const subject = group.subject.slice(0, MAX_SUBJECT_CHARS);

    // 1. The conversation document of each day the batch touches.
    const byDay = new Map<string, Row[]>();
    for (const row of rows) byDay.set(dayOf(row.sent_at), [...(byDay.get(dayOf(row.sent_at)) ?? []), row]);
    for (const [day, dayRows] of byDay) {
      const { data: known } = await deps.db.from("whatsapp_days").select("document_id").eq("org_id", orgId).eq("group_jid", groupJid).eq("day", day).maybeSingle();
      const title = conversationFilename(subject, day);
      const text = conversationLines(dayRows);
      const written = await append(deps.db, {
        projectId: group.project_id,
        orgId,
        userId,
        documentId: (known as { document_id: string | null } | null)?.document_id ?? null,
        title,
        addition: known && (known as { document_id: string | null }).document_id ? text : `# ${title.replace(/\.md$/, "")}\n\n${text}`,
      });
      if (!written.ok) {
        if (written.kind === "error") throw written.error;
        // The person cannot write here now, or storage is full: the batch waits (and the page says why later).
        throw new AppError("whatsapp.batch_not_written", `[whatsapp] a batch could not be written: ${written.kind}`);
      }
      if (written.data.created) {
        const { error: dayError } = await deps.db.from("whatsapp_days").upsert({ org_id: orgId, group_jid: groupJid, day, project_id: group.project_id, document_id: written.data.document_id }, { onConflict: "org_id,group_jid,day" });
        if (dayError) throw dayError;
      }
      // The text of this day is in the matter now. It stays on the record, marked written, until Donna has been given
      // the batch: a process that dies in between is picked up again by `reconcile`, so no petition is lost.
      await deps.db
        .from("whatsapp_messages")
        .update({ status: "written", claimed_at: new Date(now()).toISOString() })
        .in("id", dayRows.map((row) => row.id))
        .eq("batch_id", batchId)
        .eq("status", "batching");
    }
    await conclude(batchId);
  }

  /** The second half of a batch: give it to Donna (an iguala), then, and only then, clear the text from the record. */
  async function conclude(batchId: string): Promise<void> {
    const { data: rowData, error: rowError } = await deps.db
      .from("whatsapp_messages")
      .select("id, org_id, group_jid, project_id, sender_name, body, kind, sent_at, created_at, document_id, version_id, request_id, donna_state, wa_message_id")
      .eq("batch_id", batchId)
      .eq("status", "written")
      .order("sent_at", { ascending: true });
    if (rowError) throw rowError;
    const rows = (rowData ?? []) as unknown as (Row & { request_id: string | null })[];
    if (rows.length === 0) return;
    const { org_id: orgId, group_jid: groupJid } = rows[0]!;
    const { data: groupData, error: groupError } = await deps.db.from("whatsapp_groups").select("subject, project_id, assigned_by").eq("org_id", orgId).eq("group_jid", groupJid).maybeSingle();
    if (groupError) throw groupError;
    const group = groupData as { subject: string; project_id: string | null; assigned_by: string | null } | null;
    if (!group || !group.project_id || !group.assigned_by || group.project_id !== rows[0]!.project_id) {
      await deps.db.from("whatsapp_messages").delete().in("id", rows.map((row) => row.id)).eq("status", "written");
      return;
    }
    const lastDay = dayOf(rows[rows.length - 1]!.sent_at);
    const { data: dayData } = await deps.db.from("whatsapp_days").select("document_id").eq("org_id", orgId).eq("group_jid", groupJid).eq("day", lastDay).maybeSingle();
    const documentId = (dayData as { document_id: string | null } | null)?.document_id ?? null;
    const { data: current } = documentId ? await deps.db.from("documents").select("current_version_id, trashed_at").eq("id", documentId).maybeSingle() : { data: null };
    const versionId = (current as { current_version_id: string | null } | null)?.current_version_id ?? null;
    if (!documentId || !versionId) throw new AppError("whatsapp.day_document_missing", "[whatsapp] the conversation document of a batch is gone");
    // A day's document the person moved to the Papelera is not material of a request: only the files are.
    const latest = (current as { trashed_at: string | null } | null)?.trashed_at ? null : { documentId, versionId };

    const files = rows.filter((row) => row.document_id && row.version_id).map((row) => ({ documentId: row.document_id!, versionId: row.version_id! }));
    const outcome: Record<string, unknown> = await toDonna({ orgId, groupJid, batchId, userId: group.assigned_by, projectId: group.project_id, subject: group.subject.slice(0, MAX_SUBJECT_CHARS), rows, conversation: conversationLines(rows), latest, files });
    // Given (or nothing to give): now the record keeps no content.
    await deps.db.from("whatsapp_messages").update({ status: "done", sender_name: null, body: null }).in("id", rows.map((row) => row.id)).eq("batch_id", batchId).eq("status", "written");
    await recordAudit(deps.db, {
      userId: group.assigned_by,
      orgId,
      action: "whatsapp.batch_written",
      surface: "organization",
      projectId: group.project_id,
      detail: { org_id: orgId, project_id: group.project_id, batch_id: batchId, messages: rows.length, files: files.length, document_id: documentId, ...outcome },
    });
  }

  /** Batches written to the matter whose process died (or failed) before Donna was given them: finish them. */
  async function reconcile(): Promise<number> {
    const before = new Date(now() - BATCH_WRITTEN_STALE_MS).toISOString();
    const { data } = await deps.db.from("whatsapp_messages").select("batch_id").eq("status", "written").lt("claimed_at", before).limit(200);
    let concluded = 0;
    for (const batchId of new Set(((data ?? []) as { batch_id: string | null }[]).map((row) => row.batch_id).filter((id): id is string => !!id))) {
      // Taken by bumping the clock, only if still stale: a second process finds nothing to take.
      const { data: taken } = await deps.db.from("whatsapp_messages").update({ claimed_at: new Date(now()).toISOString() }).eq("batch_id", batchId).eq("status", "written").lt("claimed_at", before).select("id");
      if (((taken ?? []) as unknown[]).length === 0) continue;
      try {
        await conclude(batchId);
        concluded += 1;
      } catch (error) {
        reportOnce(`batch:${batchId}`, new AppError("whatsapp.donna_failed", "[whatsapp] a written batch could not be given to Donna", { cause: error }), "whatsapp.batch.donna");
      }
    }
    return concluded;
  }

  /** What waited longer than MESSAGE_RETENTION_MS is cleared whatever happened to it: the text never piles up. */
  async function expire(): Promise<number> {
    const before = new Date(now() - MESSAGE_RETENTION_MS).toISOString();
    const { data } = await deps.db
      .from("whatsapp_messages")
      .update({ status: "expired", sender_name: null, body: null })
      .in("status", ["pending", "batching", "written"])
      .lt("created_at", before)
      .select("id");
    const count = ((data ?? []) as unknown[]).length;
    if (count > 0)
      reportError(new AppError("whatsapp.messages_expired", `[whatsapp] ${count} message(s) were not written to their matter within the retention limit and were cleared`), { tags: { operation: "whatsapp.batch.expire" } });
    return count;
  }

  /**
   * A reply of the group door that was still waiting to be sent when its process died is given up on: its text is cleared, never
   * sent late. A row only reserved (the door decided but never kept a reply) is given back. Each reply given up on is an audit
   * row; it is recorded under the firm and matter it belongs to even when the group or the person who assigned it is gone.
   */
  async function sweepReplies(): Promise<void> {
    const before = new Date(now() - DOOR_REPLY_STALE_MS).toISOString();
    const { error: releaseError } = await deps.db.from("whatsapp_donna_replies").update({ status: "released", updated_at: new Date(now()).toISOString() }).eq("status", "reserved").lt("created_at", before);
    if (releaseError) throw releaseError;
    const { data, error } = await deps.db.from("whatsapp_donna_replies").update({ status: "failed", reply_text: null }).eq("status", "pending").lt("created_at", before).select("id, org_id, project_id, group_jid");
    if (error) throw error;
    // Visible, not silent: each reply given up on is an audit row (ids only), so a lawyer can see a client was never answered.
    for (const row of (data ?? []) as { id: string; org_id: string; project_id: string; group_jid: string }[]) {
      try {
        const subject = await expiredReplySubject(row);
        if (!subject.userId) {
          reportError(new AppError("whatsapp.reply_expired_unrecorded", "[whatsapp] an expired reply has no person to record it under"), { tags: { operation: "whatsapp.sweep_replies" } });
          continue;
        }
        await recordAudit(deps.db, {
          userId: subject.userId,
          orgId: row.org_id,
          action: "whatsapp.donna_reply_expired",
          surface: "organization",
          projectId: row.project_id,
          detail: { org_id: row.org_id, project_id: row.project_id, ...(subject.matterId ? { matter_id: subject.matterId } : {}), reply_id: row.id },
        });
      } catch (error) {
        reportError(new AppError("whatsapp.reply_expired_unrecorded", "[whatsapp] an expired reply could not be recorded", { cause: error }), { tags: { operation: "whatsapp.sweep_replies" } });
      }
    }
  }

  /**
   * Who an expired reply's audit row is under, in order: the member who assigned the group, else the matter's creator, else the
   * project's owner, else an owner of the firm. The audit log needs a person; the firm and matter come from the reply itself.
   */
  async function expiredReplySubject(row: { org_id: string; project_id: string; group_jid: string }): Promise<{ userId: string | null; matterId: string | null }> {
    const { data: groups } = await deps.db.from("whatsapp_groups").select("assigned_by").eq("org_id", row.org_id).eq("group_jid", row.group_jid).limit(1);
    const { data: matters } = await deps.db.from("matters").select("id, created_by").eq("project_id", row.project_id).limit(1);
    const matter = ((matters ?? []) as { id: string; created_by: string | null }[])[0];
    let userId = ((groups ?? []) as { assigned_by: string | null }[])[0]?.assigned_by ?? matter?.created_by ?? null;
    if (!userId) {
      const { data: projects } = await deps.db.from("projects").select("user_id").eq("id", row.project_id).limit(1);
      userId = ((projects ?? []) as { user_id: string | null }[])[0]?.user_id ?? null;
    }
    if (!userId) {
      const { data: owners } = await deps.db.from("org_members").select("user_id").eq("org_id", row.org_id).eq("role", "owner").limit(1);
      userId = ((owners ?? []) as { user_id: string | null }[])[0]?.user_id ?? null;
    }
    return { userId, matterId: matter?.id ?? null };
  }

  function reportOnce(key: string, error: AppError, operation: string): void {
    if (now() - (lastReported.get(key) ?? 0) < REPORT_EVERY_MS) return;
    lastReported.set(key, now());
    reportError(error, { tags: { operation } });
  }

  /** The iguala path. Returns what happened, as ids and codes only. */
  async function toDonna(batch: {
    orgId: string;
    groupJid: string;
    batchId: string;
    userId: string;
    projectId: string;
    subject: string;
    rows: Row[];
    conversation: string;
    latest: { documentId: string; versionId: string } | null;
    files: { documentId: string; versionId: string }[];
  }): Promise<Record<string, unknown>> {
    const { data: matterData, error: matterError } = await deps.db.from("matters").select("id, is_retainer, status").eq("project_id", batch.projectId).limit(1);
    if (matterError) throw matterError;
    const matter = ((matterData ?? []) as { id: string; is_retainer: boolean | null; status: string | null }[])[0];
    if (!matter || matter.is_retainer !== true) return { donna: "not_an_iguala" };
    if (matter.status && matter.status !== "open") return { donna: "matter_closed" };
    const target = { matterId: matter.id, projectId: batch.projectId, userId: batch.userId };

    const enabled = await donnaEnabled(deps.db, batch.projectId);
    if (!enabled.ok) throw enabled.kind === "error" ? enabled.error : new Error("Donna switch unreadable");
    if (!enabled.data) return { donna: "off" };
    const access = await checkIntakeTarget(deps.db, target);
    if (!access.ok) {
      if (access.kind === "error") throw access.error;
      return { donna: "no_access" };
    }
    // Without the firm's Donna model and key nothing is asked and nothing is created (no other model, ever).
    const gate = await channelGate(deps.db, { orgId: batch.orgId, userId: batch.userId, projectId: batch.projectId });
    if (!gate.ok) return { donna: "not_run", donna_not_run: gate.code };

    // What the group door handled is not read for a petition (it answered it or made its one request).
    // A message the door already made its request for (the process died after making it, before marking the message) is the door's too:
    // the request is keyed by the WhatsApp message id, so the batch finds it and never makes a second one for the same message.
    const keyed = new Set<string>();
    const keys = batch.rows.filter((row) => row.wa_message_id).map((row) => escalationIntakeKey("whatsapp", row.wa_message_id!));
    if (keys.length > 0) {
      const { data: made, error: madeError } = await deps.db.from("matter_requests").select("intake_key").eq("matter_id", matter.id).in("intake_key", keys);
      if (madeError) throw madeError;
      for (const row of (made ?? []) as { intake_key: string }[]) keyed.add(row.intake_key);
    }
    const live = batch.rows.filter((row) => !isHandledAtDoor(row, now()) && !(row.wa_message_id && keyed.has(escalationIntakeKey("whatsapp", row.wa_message_id))));
    if (live.length === 0) return { donna: "handled_at_door" };
    const texts = live.filter(hasWords);
    if (texts.length === 0) return { donna: "nothing_to_read" };
    const conversation = live.length === batch.rows.length ? batch.conversation : conversationLines(live);
    // A request this batch already made (the process died before the rest was done): finish it, do not classify again.
    const resumed = await findIntakeRequest(deps.db, matter.id, `whatsapp:${batch.batchId}`);
    const open = resumed ? ({ ok: true, data: [] } as const) : await listOpenIntakeRequests(deps.db, matter.id, MAX_OPEN_REQUESTS_SHOWN);
    if (!open.ok) throw open.kind === "error" ? open.error : new Error("open requests unreadable");
    const verdict: BatchVerdict = resumed ? { kind: "new" } : await classify(deps.db, { userId: batch.userId, orgId: batch.orgId, projectId: batch.projectId, matterId: matter.id }, { conversation, open: open.data });
    if (verdict.kind === "unavailable") return { donna: "classification_unavailable", reason: verdict.code };
    if (verdict.kind === "conversation") return { donna: "conversation" };

    const documents = [...(batch.latest ? [batch.latest] : []), ...batch.files];
    if (verdict.kind === "new") {
      const first = texts.find((row) => row.kind === "text" && !(row.body ?? "").startsWith("[")) ?? texts.find((row) => row.kind !== "file" && titleText(row.body ?? "")) ?? texts[0];
      // A picture's or a voice note's title is what it said, not the marker that stands for it.
      const said = first.kind === "image" || first.kind === "voice" ? titleText(first.body ?? "") : (first.body ?? "");
      const title = `${said.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX)}` || "Mensaje de WhatsApp";
      // One request per batch: the key rides on the request, so a process that died after making it finds it again.
      const created = await createIntakeRequest(deps.db, { ...target, title, receivedOn: dayOf(batch.rows[0].sent_at), via: "whatsapp", intakeKey: `whatsapp:${batch.batchId}` });
      if (!created.ok) {
        if (created.kind === "error") throw created.error;
        return { donna: "request_refused", reason: created.kind };
      }
      // Marked at once: from here the request is Donna's channel work (the firm's model and key only).
      const { error: markError } = await deps.db.from("whatsapp_messages").update({ request_id: created.data.requestId, starts_request: true }).eq("batch_id", batch.batchId).eq("status", "written");
      if (markError) throw markError;
      const linked = await linkIntakeDocuments(deps.db, { ...target, requestId: created.data.requestId, documents, via: "whatsapp" });
      if (!linked.ok && linked.kind === "error") throw linked.error;
      // A request found again was already read (or is being read): only what changed is read, and never a second place in the cap for the same material.
      if (created.data.existing) documentTriage(deps.db, { ...target, requestId: created.data.requestId, organizationId: created.data.organizationId });
      else triage(deps.db, { ...target, requestId: created.data.requestId, organizationId: created.data.organizationId });
      return { donna: created.data.existing ? "request_resumed" : "request_created", request_id: created.data.requestId };
    }

    // A follow-up: new material of an existing request, in its next round.
    const round = await nextIntakeRound(deps.db, verdict.requestId);
    const linked = await linkIntakeDocuments(deps.db, { ...target, requestId: verdict.requestId, documents, round, via: "whatsapp" });
    if (!linked.ok) {
      if (linked.kind === "error") throw linked.error;
      return { donna: "followup_refused", reason: linked.kind };
    }
    await deps.db.from("whatsapp_messages").update({ request_id: verdict.requestId }).eq("batch_id", batch.batchId).eq("status", "written");
    // Donna reads the new material again only on a request WhatsApp made: a person's request is re-read by a person.
    const { data: made } = await deps.db.from("whatsapp_messages").select("id").eq("request_id", verdict.requestId).eq("starts_request", true).limit(1);
    if (((made ?? []) as unknown[]).length > 0) documentTriage(deps.db, { ...target, requestId: verdict.requestId, organizationId: access.data.organizationId });
    return { donna: "followup_linked", request_id: verdict.requestId, round };
  }

  return {
    async startup() {
      await checkChannel();
    },
    async tick() {
      const on = await checkChannel();
      const expired = await expire();
      await sweepReplies();
      if (!on) return { closed: 0, concluded: 0, expired };
      await releaseStale();
      const concluded = await reconcile();
      let closed = 0;
      for (const group of await dueGroups()) {
        try {
          if (await closeGroup(group.orgId, group.groupJid)) closed += 1;
        } catch (error) {
          reportOnce(`group:${group.orgId}|${group.groupJid}`, new AppError("whatsapp.batch_failed", "[whatsapp] a batch could not be closed", { cause: error }), "whatsapp.batch");
        }
      }
      return { closed, concluded, expired };
    },
  };
}
