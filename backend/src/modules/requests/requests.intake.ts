/**
 * What the email intake (docs/email-intake.md) asks of the requests module: a
 * request made from a received email, and the documents of that email linked to
 * it. The request is a draft for a lawyer to review: type "other", complexity
 * "standard", received, nobody assigned. Donna then reads it exactly as she
 * reads one made by hand (the project's switch, the month's cap, the egress
 * record), through `scheduleAutoTriage`.
 *
 * The person the work is done for must still be able to write in the matter
 * (an active `matter_owner` or `editor` of a private retainer) when the request
 * is made: access is read here, not remembered by the caller.
 */

import { resolveDonnaChannelRoute } from "../client-profile/client-profile.service";
import { authorizeMatterMember, type MatterAccess } from "../matters/matters.service";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { recordRequestEvent } from "./requests.events";
import { NOT_A_RETAINER_CODE, TITLE_MAX, today } from "./requests.shared";
import { notRunReason, type DonnaNotRunReason } from "./requests.triage.channel";
import { donnaEnabled, scheduleAutoTriage, scheduleDocumentTriage } from "./requests.triage.run";
import { loadTypes } from "./requests.types";

const UNIQUE_VIOLATION = "23505";
/** Every document of one email is round 1: the email is one round, not several. */
const INTAKE_ROUND = 1;

/** Where an intake request came from; the request's history says so. */
export type IntakeChannel = "email" | "whatsapp" | "client_donna" | "client_mcp";

/** The question of a client that the assistant handed to the lawyer (docs/client-library.md, "Escalation"). */
export type ClientQuestionIntake = {
  text: string;
  reason: string;
  urgent: boolean;
  /** The W-3 hash of the person who asked, when the question came through WhatsApp (never their number). */
  senderHash?: string | null;
  /** The WhatsApp group and message of the client (ids, never a number), so an answer a lawyer approves can be sent back quoting it. */
  waGroupJid?: string;
  waMessageId?: string;
};

/** What a request's detail says of a client's question: the question itself, and who asked as the last digits of an authorized number. */
export type ClientQuestionView = { text: string; reason: string; urgent: boolean; asked_by_last4: string | null };

export type IntakeTarget = {
  matterId: string;
  projectId: string;
  userId: string;
  userEmail?: string | null;
};

async function writable(db: Db, target: IntakeTarget): Promise<ServiceResult<MatterAccess>> {
  const access = await authorizeMatterMember(db, {
    userId: target.userId,
    userEmail: target.userEmail,
    projectId: target.projectId,
    matterId: target.matterId,
    write: true,
  });
  if (!access.ok) return access;
  if (!access.data.isRetainer) return failure("conflict", "The matter is not a retainer.", NOT_A_RETAINER_CODE);
  return access;
}

/** The matter's access for the person, or why the matter cannot take the email now. */
export async function checkIntakeTarget(db: Db, target: IntakeTarget): Promise<ServiceResult<{ organizationId: string }>> {
  const access = await writable(db, target);
  if (!access.ok) return access;
  return ok({ organizationId: access.data.organizationId });
}

/** Whether any document is linked to the request (a request made for a draft whose document was never linked is finished, not repeated). */
export async function requestHasDocuments(db: Db, requestId: string): Promise<boolean> {
  const { data, error } = await db.from("matter_request_rounds").select("id").eq("request_id", requestId).limit(1);
  if (error) throw error;
  return ((data ?? []) as unknown[]).length > 0;
}

/** The request made for an intake key in a matter, if any. */
export async function findIntakeRequest(db: Db, matterId: string, intakeKey: string): Promise<string | null> {
  const { data } = await db.from("matter_requests").select("id").eq("matter_id", matterId).eq("intake_key", intakeKey).limit(1);
  return ((data ?? []) as { id: string }[])[0]?.id ?? null;
}

/** The draft request of one received email. The title is its subject, shortened. */
export async function createIntakeRequest(
  db: Db,
  target: IntakeTarget & { title: string; receivedOn?: string; via?: IntakeChannel; /** One request per key and matter: asking again returns the one that exists (`existing`). */ intakeKey?: string; /** Set when the request is a question of the client handed over by Donna: it carries the question, the reason and the urgent flag. */ clientQuestion?: ClientQuestionIntake; /** File the request under «Consulta del cliente» when the firm has it open (otherwise «Otro»), without being a question: a draft the client sent. */ preferClientQuery?: boolean },
): Promise<ServiceResult<{ requestId: string; organizationId: string; existing?: boolean }>> {
  try {
    const access = await writable(db, target);
    if (!access.ok) return access;
    const types = await loadTypes(db, access.data.organizationId);
    if (!types.ok) return types;
    const open = types.data.filter((row) => !row.archived_at);
    // A question of the client goes under «Consulta del cliente» when the firm has it open; otherwise «Otro» like the other intakes.
    const type = (target.clientQuestion || target.preferClientQuery ? open.find((row) => row.seed_key === "client_query") : undefined) ?? open.find((row) => row.seed_key === "other") ?? open[0];
    if (!type) return failure("conflict", "The firm has no request type to file the email under.", "request_type_missing");
    const title = target.title.trim().slice(0, TITLE_MAX).trim();
    if (!title) return failure("validation", "The request needs a title.");
    const { data, error } = await db
      .from("matter_requests")
      .insert({
        matter_id: access.data.matterId,
        type_id: type.id,
        title,
        complexity: "standard",
        status: "received",
        version: 1,
        received_on: target.receivedOn ?? today(),
        created_by: target.userId,
        ...(target.intakeKey ? { intake_key: target.intakeKey } : {}),
        ...(target.clientQuestion
          ? {
              origin: "client_donna",
              client_question: target.clientQuestion.text,
              escalation_reason: target.clientQuestion.reason,
              urgent: target.clientQuestion.urgent,
              ...(target.clientQuestion.senderHash ? { client_sender_hash: target.clientQuestion.senderHash } : {}),
              ...(target.clientQuestion.waGroupJid && target.clientQuestion.waMessageId
                ? { client_wa_group_jid: target.clientQuestion.waGroupJid, client_wa_message_id: target.clientQuestion.waMessageId }
                : {}),
            }
          : {}),
      })
      .select("id")
      .single();
    if (target.intakeKey && error && (error as { code?: string }).code === UNIQUE_VIOLATION) {
      // A request for this key was made before (a run that died after making it): it is the one.
      const found = await findIntakeRequest(db, access.data.matterId, target.intakeKey);
      if (found) return ok({ requestId: found, organizationId: access.data.organizationId, existing: true });
    }
    if (error || !data) return internalFailure(error);
    const requestId = (data as { id: string }).id;
    await recordRequestEvent(db, {
      requestId,
      matterId: access.data.matterId,
      actorUserId: target.userId,
      action: "created",
      detail: {
        type_id: type.id,
        complexity: "standard",
        status: "received",
        channel: target.via ?? "email",
        ...(target.clientQuestion ? { urgent: target.clientQuestion.urgent, reason: target.clientQuestion.reason } : {}),
      },
    });
    return ok({ requestId, organizationId: access.data.organizationId });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Links the documents of the email (its text and its attachments) to the
 * request, all as round 1, then lets Donna read the request. A document that is
 * already linked (a retried delivery) is left as it is.
 */
export async function linkIntakeDocuments(
  db: Db,
  target: IntakeTarget & { requestId: string; documents: { documentId: string; versionId: string }[]; round?: number; via?: IntakeChannel },
): Promise<ServiceResult<null>> {
  try {
    const access = await writable(db, target);
    if (!access.ok) return access;
    for (const document of target.documents) {
      const { error } = await db.from("matter_request_rounds").insert({
        request_id: target.requestId,
        matter_id: access.data.matterId,
        round_number: target.round ?? INTAKE_ROUND,
        round_date: today(),
        document_id: document.documentId,
        version_id: document.versionId,
        created_by: target.userId,
      });
      if (error && (error as { code?: string }).code === UNIQUE_VIOLATION) continue;
      if (error) return internalFailure(error);
      await recordRequestEvent(db, {
        requestId: target.requestId,
        matterId: access.data.matterId,
        actorUserId: target.userId,
        action: "round_linked",
        detail: { round_number: target.round ?? INTAKE_ROUND, document_id: document.documentId, version_id: document.versionId, channel: target.via ?? "email" },
      });
    }
    return ok(null);
  } catch (error) {
    return internalFailure(error);
  }
}

/** Donna reads the request in the background, as for a request made by hand. */
export function startIntakeTriage(
  db: Db,
  target: IntakeTarget & { requestId: string; organizationId: string },
): void {
  scheduleAutoTriage(db, {
    userId: target.userId,
    userEmail: target.userEmail,
    orgId: target.organizationId,
    projectId: target.projectId,
    matterId: target.matterId,
    requestId: target.requestId,
  });
}

/**
 * New material reached a request that already exists (a follow-up in a WhatsApp group): Donna reads it
 * again, coalesced with any other material that arrives within moments. Skipped by the run itself when
 * nothing new was linked, and refused (no run, no place in the cap) when the firm has no Donna model.
 */
export function startIntakeDocumentTriage(db: Db, target: IntakeTarget & { requestId: string; organizationId: string }): void {
  scheduleDocumentTriage(db, {
    userId: target.userId,
    userEmail: target.userEmail,
    orgId: target.organizationId,
    projectId: target.projectId,
    matterId: target.matterId,
    requestId: target.requestId,
  });
}

/** The matter's requests still open, newest first, as a short list (id and title) for a classifier. */
export async function listOpenIntakeRequests(db: Db, matterId: string, limit: number): Promise<ServiceResult<{ id: string; title: string }[]>> {
  const { data, error } = await db
    .from("matter_requests")
    .select("id, title, status")
    .eq("matter_id", matterId)
    .in("status", ["received", "in_review", "with_client", "with_counterparty"])
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return internalFailure(error);
  return ok(((data ?? []) as { id: string; title: string }[]).map((row) => ({ id: row.id, title: row.title })));
}

/** The highest negotiation round the request has, so new material can go in the next one. */
export async function nextIntakeRound(db: Db, requestId: string): Promise<number> {
  const { data } = await db.from("matter_request_rounds").select("round_number").eq("request_id", requestId).order("round_number", { ascending: false }).limit(1);
  const top = ((data ?? []) as { round_number: number }[])[0]?.round_number ?? 0;
  return Math.min(top + 1, 99);
}

/**
 * For a message a direct rule sends: can Donna's channel work run? With Donna on in the
 * matter's project it needs the firm's «Modelo de Donna» on a key the firm saved. When it
 * cannot, the request is still made, Donna does not read it and the reason is recorded
 * (no silent fallback to the creator's own model or key).
 */
export async function checkChannelRoute(
  db: Db,
  args: { orgId: string; userId: string; projectId: string },
): Promise<{ ok: true } | { ok: false; code: DonnaNotRunReason }> {
  const enabled = await donnaEnabled(db, args.projectId);
  if (!enabled.ok) throw enabled.kind === "error" ? enabled.error : new Error("could not read the project's Donna switch");
  if (!enabled.data) return { ok: true };
  const routed = await resolveDonnaChannelRoute(db, { userId: args.userId, orgId: args.orgId });
  if (routed.ok) return { ok: true };
  if (routed.kind === "error") throw routed.error;
  return { ok: false, code: notRunReason(routed.code) };
}

/**
 * Where each request came from, when a WhatsApp group made it: the group's name as the firm saw it. Read at the
 * moment, so a renamed group shows its new name; a request made any other way has no source.
 */
export async function loadRequestSources(db: Db, requestIds: string[]): Promise<Map<string, { kind: "whatsapp"; group: string }>> {
  const sources = new Map<string, { kind: "whatsapp"; group: string }>();
  if (requestIds.length === 0) return sources;
  const { data } = await db.from("whatsapp_messages").select("request_id, org_id, group_jid").in("request_id", requestIds).eq("starts_request", true).limit(2_000);
  const made = (data ?? []) as { request_id: string; org_id: string; group_jid: string }[];
  if (made.length === 0) return sources;
  const { data: groups } = await db.from("whatsapp_groups").select("org_id, group_jid, subject").in("group_jid", [...new Set(made.map((row) => row.group_jid))]);
  const names = new Map(((groups ?? []) as { org_id: string; group_jid: string; subject: string }[]).map((row) => [`${row.org_id}|${row.group_jid}`, row.subject]));
  for (const row of made) if (!sources.has(row.request_id)) sources.set(row.request_id, { kind: "whatsapp", group: (names.get(`${row.org_id}|${row.group_jid}`) ?? "").slice(0, 200) });
  return sources;
}

/**
 * The question, the reason, the urgent flag and who asked of the requests a client's question made (none for any other
 * request). Who asked is the last four digits of the number of the authorized person whose hash the request carries: it is
 * found in the matter's authorized people (the record keeps every addition, so a person since removed still shows); null when
 * the request has no hash or it matches nobody.
 */
export async function loadClientQuestions(db: Db, requestIds: string[]): Promise<Map<string, ClientQuestionView>> {
  const found = new Map<string, ClientQuestionView>();
  if (requestIds.length === 0) return found;
  const { data } = await db
    .from("matter_requests")
    .select("id, matter_id, origin, client_question, escalation_reason, urgent, client_sender_hash")
    .in("id", requestIds)
    .eq("origin", "client_donna")
    .limit(2_000);
  const rows = (data ?? []) as { id: string; matter_id: string; client_question: string | null; escalation_reason: string | null; urgent: boolean | null; client_sender_hash: string | null }[];
  const matters = [...new Set(rows.filter((row) => row.client_sender_hash).map((row) => row.matter_id))];
  const last4 = new Map<string, string>();
  if (matters.length > 0) {
    const { data: added } = await db.from("client_authorized_events").select("matter_id, phone_hashes, phone_last4").in("matter_id", matters).eq("action", "added").limit(5_000);
    for (const event of (added ?? []) as { matter_id: string; phone_hashes: string[] | null; phone_last4: string | null }[])
      if (event.phone_last4) for (const hash of event.phone_hashes ?? []) last4.set(`${event.matter_id}|${hash}`, event.phone_last4);
  }
  for (const row of rows)
    if (row.client_question)
      found.set(row.id, {
        text: row.client_question,
        reason: row.escalation_reason ?? "no_piece",
        urgent: row.urgent === true,
        asked_by_last4: row.client_sender_hash ? (last4.get(`${row.matter_id}|${row.client_sender_hash}`) ?? null) : null,
      });
  return found;
}
