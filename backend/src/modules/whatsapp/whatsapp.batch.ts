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
 * Everything is done for the person who assigned the group, who must still be able to write in the matter. Nothing
 * is sent to the group or the client. A batch is taken by one process (`status` pending → batching, conditionally).
 */

import { randomUUID } from "node:crypto";
import { AppError } from "../../lib/appError";
import { recordAudit } from "../../lib/audit";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { appendConversation, conversationFilename } from "../documents/documents.service";
import {
  checkChannelRoute,
  checkIntakeTarget,
  createIntakeRequest,
  donnaEnabled,
  linkIntakeDocuments,
  listOpenIntakeRequests,
  nextIntakeRound,
  startIntakeDocumentTriage,
  startIntakeTriage,
} from "../requests/requests.service";
import { classifyBatch, type BatchVerdict } from "./whatsapp.classify";
import {
  BATCH_CLAIM_STALE_MS,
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
  document_id: string | null;
  version_id: string | null;
};

const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const clockOf = (iso: string) => new Intl.DateTimeFormat("es-MX", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/** One message as lines of the conversation document: who and when, then what they wrote, line by line. */
export function conversationLines(rows: readonly Pick<Row, "sender_name" | "body" | "sent_at">[]): string {
  return rows
    .map((row) => `**${clockOf(row.sent_at)} · ${row.sender_name ?? "Participante"}**\n${(row.body ?? "").split("\n").join("  \n")}\n`)
    .join("\n");
}

export type BatchRunner = { tick(): Promise<{ closed: number }> };

export function createBatchRunner(deps: BatchDeps): BatchRunner {
  const now = deps.now ?? Date.now;
  const append = deps.append ?? appendConversation;
  const classify = deps.classify ?? classifyBatch;
  const triage = deps.triage ?? startIntakeTriage;
  const documentTriage = deps.documentTriage ?? startIntakeDocumentTriage;
  const channelGate = deps.channelGate ?? checkChannelRoute;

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
      .select("id, org_id, group_jid, project_id, sender_name, body, kind, sent_at, document_id, version_id")
      .eq("batch_id", batchId)
      .order("sent_at", { ascending: true });
    if (rowError) throw rowError;
    const rows = ((rowData ?? []) as unknown as Row[]).filter((row) => row.body !== null);
    try {
      await write(orgId, groupJid, batchId, rows);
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
      await deps.db.from("whatsapp_messages").delete().eq("batch_id", batchId);
      return;
    }
    const userId = group.assigned_by;
    const subject = group.subject.slice(0, MAX_SUBJECT_CHARS);

    // 1. The conversation document of each day the batch touches.
    const byDay = new Map<string, Row[]>();
    for (const row of rows) byDay.set(dayOf(row.sent_at), [...(byDay.get(dayOf(row.sent_at)) ?? []), row]);
    let latest: { documentId: string; versionId: string } | null = null;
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
      if (written.data.created)
        await deps.db.from("whatsapp_days").upsert({ org_id: orgId, group_jid: groupJid, day, project_id: group.project_id, document_id: written.data.document_id }, { onConflict: "org_id,group_jid,day" });
      latest = { documentId: written.data.document_id, versionId: written.data.version_id };
      // The text of this day is in the matter now: the record keeps no content (and a retry does not write it twice).
      await deps.db
        .from("whatsapp_messages")
        .update({ status: "done", sender_name: null, body: null })
        .in("id", dayRows.map((row) => row.id));
    }

    const files = rows.filter((row) => row.document_id && row.version_id).map((row) => ({ documentId: row.document_id!, versionId: row.version_id! }));
    let outcome: Record<string, unknown> = { donna: "not_an_iguala" };
    try {
      outcome = await toDonna({ orgId, groupJid, batchId, userId, projectId: group.project_id, subject, rows, conversation: conversationLines(rows), latest: latest!, files });
    } catch (error) {
      reportError(new AppError("whatsapp.donna_failed", "[whatsapp] the batch could not be given to Donna", { cause: error }), { tags: { operation: "whatsapp.batch.donna" } });
      outcome = { donna: "failed" };
    }
    await recordAudit(deps.db, {
      userId,
      orgId,
      action: "whatsapp.batch_written",
      surface: "organization",
      projectId: group.project_id,
      detail: {
        org_id: orgId,
        project_id: group.project_id,
        batch_id: batchId,
        messages: rows.length,
        files: files.length,
        document_id: latest!.documentId,
        ...outcome,
      },
    });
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
    latest: { documentId: string; versionId: string };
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

    const texts = batch.rows.filter((row) => row.kind === "text" || row.kind === "file");
    if (texts.length === 0) return { donna: "nothing_to_read" };
    const conversation = batch.conversation;
    const open = await listOpenIntakeRequests(deps.db, matter.id, MAX_OPEN_REQUESTS_SHOWN);
    if (!open.ok) throw open.kind === "error" ? open.error : new Error("open requests unreadable");
    const verdict: BatchVerdict = await classify(deps.db, { userId: batch.userId, orgId: batch.orgId, projectId: batch.projectId, matterId: matter.id }, { conversation, open: open.data });
    if (verdict.kind === "unavailable") return { donna: "classification_unavailable", reason: verdict.code };
    if (verdict.kind === "conversation") return { donna: "conversation" };

    const documents = [batch.latest, ...batch.files];
    if (verdict.kind === "new") {
      const first = texts.find((row) => !(row.body ?? "").startsWith("[")) ?? texts[0];
      const title = `${(first.body ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX)}` || "Mensaje de WhatsApp";
      const created = await createIntakeRequest(deps.db, { ...target, title, receivedOn: dayOf(batch.rows[0].sent_at), via: "whatsapp" });
      if (!created.ok) {
        if (created.kind === "error") throw created.error;
        return { donna: "request_refused", reason: created.kind };
      }
      // Marked at once: from here the request is Donna's channel work (the firm's model and key only).
      await deps.db.from("whatsapp_messages").update({ request_id: created.data.requestId, starts_request: true }).eq("batch_id", batch.batchId);
      const linked = await linkIntakeDocuments(deps.db, { ...target, requestId: created.data.requestId, documents, via: "whatsapp" });
      if (!linked.ok && linked.kind === "error") throw linked.error;
      triage(deps.db, { ...target, requestId: created.data.requestId, organizationId: created.data.organizationId });
      return { donna: "request_created", request_id: created.data.requestId };
    }

    // A follow-up: new material of an existing request, in its next round.
    const round = await nextIntakeRound(deps.db, verdict.requestId);
    const linked = await linkIntakeDocuments(deps.db, { ...target, requestId: verdict.requestId, documents, round, via: "whatsapp" });
    if (!linked.ok) {
      if (linked.kind === "error") throw linked.error;
      return { donna: "followup_refused", reason: linked.kind };
    }
    await deps.db.from("whatsapp_messages").update({ request_id: verdict.requestId }).eq("batch_id", batch.batchId);
    // Donna reads the new material again only on a request WhatsApp made: a person's request is re-read by a person.
    const { data: made } = await deps.db.from("whatsapp_messages").select("id").eq("request_id", verdict.requestId).eq("starts_request", true).limit(1);
    if (((made ?? []) as unknown[]).length > 0) documentTriage(deps.db, { ...target, requestId: verdict.requestId, organizationId: access.data.organizationId });
    return { donna: "followup_linked", request_id: verdict.requestId, round };
  }

  return {
    async tick() {
      await releaseStale();
      let closed = 0;
      for (const group of await dueGroups()) {
        try {
          if (await closeGroup(group.orgId, group.groupJid)) closed += 1;
        } catch (error) {
          reportError(new AppError("whatsapp.batch_failed", "[whatsapp] a batch could not be closed", { cause: error }), { tags: { operation: "whatsapp.batch" } });
        }
      }
      return { closed };
    },
  };
}
