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

import { DONNA_MODEL_REQUIRED_CODE } from "../../lib/firmModelDefaults";
import { resolveDonnaChannelRoute } from "../client-profile/client-profile.service";
import { authorizeMatterMember, type MatterAccess } from "../matters/matters.service";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { recordRequestEvent } from "./requests.events";
import { NOT_A_RETAINER_CODE, TITLE_MAX, today } from "./requests.shared";
import { donnaEnabled, scheduleAutoTriage } from "./requests.triage.run";
import { loadTypes } from "./requests.types";

const UNIQUE_VIOLATION = "23505";
/** Every document of one email is round 1: the email is one round, not several. */
const INTAKE_ROUND = 1;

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

/** The draft request of one received email. The title is its subject, shortened. */
export async function createIntakeRequest(
  db: Db,
  target: IntakeTarget & { title: string; receivedOn?: string },
): Promise<ServiceResult<{ requestId: string; organizationId: string }>> {
  try {
    const access = await writable(db, target);
    if (!access.ok) return access;
    const types = await loadTypes(db, access.data.organizationId);
    if (!types.ok) return types;
    const open = types.data.filter((row) => !row.archived_at);
    const type = open.find((row) => row.seed_key === "other") ?? open[0];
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
      })
      .select("id")
      .single();
    if (error || !data) return internalFailure(error);
    const requestId = (data as { id: string }).id;
    await recordRequestEvent(db, {
      requestId,
      matterId: access.data.matterId,
      actorUserId: target.userId,
      action: "created",
      detail: { type_id: type.id, complexity: "standard", status: "received", channel: "email" },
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
  target: IntakeTarget & { requestId: string; documents: { documentId: string; versionId: string }[] },
): Promise<ServiceResult<null>> {
  try {
    const access = await writable(db, target);
    if (!access.ok) return access;
    for (const document of target.documents) {
      const { error } = await db.from("matter_request_rounds").insert({
        request_id: target.requestId,
        matter_id: access.data.matterId,
        round_number: INTAKE_ROUND,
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
        detail: { round_number: INTAKE_ROUND, document_id: document.documentId, version_id: document.versionId, channel: "email" },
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
  target: IntakeTarget & { requestId: string; organizationId: string; channel?: boolean },
): void {
  scheduleAutoTriage(db, {
    ...(target.channel ? { channel: true } : {}),
    userId: target.userId,
    userEmail: target.userEmail,
    orgId: target.organizationId,
    projectId: target.projectId,
    matterId: target.matterId,
    requestId: target.requestId,
  });
}

/**
 * Before a message a direct rule sends is stored: can Donna's channel work run?
 * With Donna on in the matter's project it needs the firm's «Modelo de Donna»
 * on a key the firm saved; otherwise the message goes back to the inbox with
 * the reason (no silent fallback to the creator's own model or key).
 */
export async function checkChannelRoute(
  db: Db,
  args: { orgId: string; userId: string; projectId: string },
): Promise<{ ok: true } | { ok: false; code: "donna_model_missing" | "donna_key_missing" }> {
  const enabled = await donnaEnabled(db, args.projectId);
  if (!enabled.ok) throw enabled.kind === "error" ? enabled.error : new Error("could not read the project's Donna switch");
  if (!enabled.data) return { ok: true };
  const routed = await resolveDonnaChannelRoute(db, { userId: args.userId, orgId: args.orgId });
  if (routed.ok) return { ok: true };
  if (routed.kind === "error") throw routed.error;
  return { ok: false, code: routed.code === DONNA_MODEL_REQUIRED_CODE ? "donna_model_missing" : "donna_key_missing" };
}
