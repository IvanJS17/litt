/**
 * What an owner or admin does with the firm's WhatsApp link (docs/whatsapp.md):
 * read its status, ask to link (a pairing code appears), unlink, and assign each
 * group to one matter. The connection itself is the worker's
 * (`whatsapp.manager.ts`); this file only reads and writes the rows it reads.
 * Every change is recorded in `audit_events` with ids only: never the number,
 * a group's name, a code or a message.
 */

import type { WhatsappGroup, WhatsappProject, WhatsappQr, WhatsappSession, WhatsappStatus } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { channelGap } from "../requests/requests.service";
import { eligibleProjects } from "./whatsapp.projects";
import { orgManager, type Actor } from "./whatsapp.access";
import { qrSvg } from "./whatsapp.qr";
import { open } from "./whatsapp.secrets";
import {
  MAX_GROUPS_PER_ORG,
  WHATSAPP_ALREADY_LINKED_CODE,
  WHATSAPP_GROUP_NOT_FOUND_CODE,
  WHATSAPP_MATTER_NOT_ELIGIBLE_CODE,
  WHATSAPP_UNAVAILABLE_CODE,
  WHATSAPP_UNLINKING_CODE,
  GROUP_REQUEST_MIN_MS,
  WORKER_STALE_MS,
  whatsappEnabled,
  type SessionRow,
} from "./whatsapp.shared";

const NOT_FOUND = "Not found";
const SESSION_COLUMNS =
  "org_id, status, closed_reason, last_error, wanted, qr_encrypted, qr_iv, qr_tag, qr_expires_at, account_tail, linked_by, linked_at, last_seen_at, closed_at, lease_holder, lease_expires_at, updated_at, groups_requested_at, intake_problem";
const CLEARED = {
  creds_encrypted: null,
  creds_iv: null,
  creds_tag: null,
  qr_encrypted: null,
  qr_iv: null,
  qr_tag: null,
  qr_expires_at: null,
};

export type SettingsDeps = { now?: () => number };
const nowOf = (deps: SettingsDeps) => (deps.now ?? Date.now)();

async function loadSession(db: Db, orgId: string): Promise<SessionRow | null> {
  const { data, error } = await db.from("whatsapp_sessions").select(SESSION_COLUMNS).eq("org_id", orgId).maybeSingle();
  if (error) throw error;
  return (data as unknown as SessionRow | null) ?? null;
}

/** The firm's link as the browser reads it: a row whose owner unlinked it is not a link. */
function toSession(row: SessionRow, now: number): WhatsappSession {
  const leaseAlive = row.lease_expires_at !== null && Date.parse(row.lease_expires_at) > now;
  const needsWorker = row.status === "starting" || row.status === "waiting_qr" || row.status === "connected" || (row.status === "disconnected" && row.last_error === "connection");
  // No process holds the connection, and none did for a couple of minutes (or, if none ever did, the request is that old).
  const lastHeld = row.lease_expires_at ?? row.updated_at;
  const lapsed = lastHeld !== null && lastHeld !== undefined && now - Date.parse(lastHeld) > WORKER_STALE_MS;
  return {
    status: row.status,
    closed_reason: row.closed_reason,
    last_error: row.last_error,
    account_tail: row.account_tail,
    linked_at: row.linked_at,
    last_seen_at: row.last_seen_at,
    closed_at: row.closed_at,
    worker_stale: needsWorker && !leaseAlive && lapsed,
    intake_problem: row.intake_problem ?? null,
  };
}

export async function getWhatsappStatus(db: Db, actor: Actor, deps: SettingsDeps = {}): Promise<ServiceResult<WhatsappStatus>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (!whatsappEnabled()) return ok({ available: false, session: null, groups: [], projects: [] });
  try {
    const row = await loadSession(db, who.data.orgId);
    if (!row || !row.wanted) return ok({ available: true, session: null, groups: [], projects: await projectsOrEmpty(db, actor, who.data.orgId) });
    const projects = await eligibleProjects(db, who.data.orgId, actor.userId, actor.userEmail ?? null);
    if (!projects.ok) return projects;
    const byProject = new Map(projects.data.map((project) => [project.project_id, project]));
    const { data, error } = await db
      .from("whatsapp_groups")
      .select("id, subject, participant_count, project_id, matter_id, assigned_at, last_message_at")
      .eq("org_id", who.data.orgId)
      .order("subject", { ascending: true })
      .limit(MAX_GROUPS_PER_ORG);
    if (error) return internalFailure(error);
    const rows = (data ?? []) as { id: string; subject: string; participant_count: number; project_id: string | null; matter_id: string | null; assigned_at: string | null; last_message_at: string | null }[];
    const notice = await donnaNotice(db, who.data.orgId, actor.userId, rows.map((row) => row.project_id).filter((one): one is string => !!one));
    const groups: WhatsappGroup[] = rows.map((group) => {
      // The name only for a reader who may use that project; the id alone says nothing.
      const project = group.project_id ? byProject.get(group.project_id) : undefined;
      return {
        id: group.id,
        subject: group.subject,
        participant_count: group.participant_count,
        project_id: group.project_id,
        matter_id: group.matter_id,
        matter_name: project?.name ?? null,
        assigned_at: group.assigned_at,
        last_message_at: group.last_message_at,
        donna_not_run: group.project_id && notice.projects.has(group.project_id) ? notice.reason : null,
      };
    });
    return ok({ available: true, session: toSession(row, nowOf(deps)), groups, projects: projects.data });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Why Donna cannot read the groups assigned to an iguala (the firm has not chosen her model, or has no key for it):
 * the same two reasons the email intake shows. Null when she can, or when no group goes to an iguala. A failure to
 * find out says nothing rather than something wrong.
 */
async function donnaNotice(db: Db, orgId: string, userId: string, projectIds: string[]): Promise<{ projects: Set<string>; reason: "donna_model_missing" | "donna_key_missing" | null }> {
  const none = { projects: new Set<string>(), reason: null };
  if (projectIds.length === 0) return none;
  try {
    const { data, error } = await db.from("matters").select("project_id").in("project_id", projectIds).eq("is_retainer", true);
    if (error) return none;
    const projects = new Set(((data ?? []) as { project_id: string }[]).map((row) => row.project_id));
    if (projects.size === 0) return none;
    const gap = await channelGap(db, { userId, orgId });
    return gap.ok && gap.data ? { projects, reason: gap.data } : none;
  } catch {
    return none;
  }
}

async function projectsOrEmpty(db: Db, actor: Actor, orgId: string): Promise<WhatsappProject[]> {
  const projects = await eligibleProjects(db, orgId, actor.userId, actor.userEmail ?? null);
  return projects.ok ? projects.data : [];
}

/**
 * Asks the worker to link a number: it will show a pairing code. Allowed when
 * nothing is linked, or the session was closed or its code expired. A link that
 * works (or is only reconnecting) is never replaced from here: unlink it first.
 */
export async function startLink(db: Db, actor: Actor): Promise<ServiceResult<{ status: WhatsappSession["status"] }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (!whatsappEnabled()) return failure("unavailable", "The server does not offer the WhatsApp link.", WHATSAPP_UNAVAILABLE_CODE);
  try {
    const row = await loadSession(db, who.data.orgId);
    if (row && !row.wanted) return failure("conflict", "The number is being unlinked. Try again in a few seconds.", WHATSAPP_UNLINKING_CODE);
    if (row && (row.status === "starting" || row.status === "waiting_qr")) return ok({ status: row.status });
    if (row && (row.status === "connected" || (row.status === "disconnected" && row.last_error !== "qr_expired")))
      return failure("conflict", "A number is already linked.", WHATSAPP_ALREADY_LINKED_CODE);
    const now = new Date().toISOString();
    const { error } = await db.from("whatsapp_sessions").upsert(
      {
        org_id: who.data.orgId,
        status: "starting",
        closed_reason: null,
        last_error: null,
        wanted: true,
        ...CLEARED,
        account_tail: null,
        linked_by: actor.userId,
        linked_at: null,
        last_seen_at: null,
        closed_at: null,
        updated_at: now,
      },
      { onConflict: "org_id" },
    );
    if (error) return internalFailure(error);
    return ok({ status: "starting" as const });
  } catch (error) {
    return internalFailure(error);
  }
}

/** The pairing code, while it is valid, as an image. Nothing else about the session. */
export async function getQr(db: Db, actor: Actor, deps: SettingsDeps = {}): Promise<ServiceResult<WhatsappQr>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (!whatsappEnabled()) return failure("unavailable", "The server does not offer the WhatsApp link.", WHATSAPP_UNAVAILABLE_CODE);
  try {
    const row = await loadSession(db, who.data.orgId);
    if (!row || !row.wanted) return ok({ status: "closed", qr_svg: null, expires_at: null });
    const valid = row.status === "waiting_qr" && row.qr_expires_at !== null && Date.parse(row.qr_expires_at) > nowOf(deps);
    const text = valid ? open({ encrypted: row.qr_encrypted, iv: row.qr_iv, tag: row.qr_tag }) : null;
    return ok({ status: row.status, qr_svg: text ? qrSvg(text) : null, expires_at: text ? row.qr_expires_at : null });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Unlinks the number: the saved session and the code are deleted at once, the
 * groups are forgotten, and the worker that holds the connection logs the device
 * out at WhatsApp and deletes the row. With no worker holding it, the row is
 * deleted here (the device stays in the phone's «Linked devices» until removed there).
 */
export async function unlink(db: Db, actor: Actor, deps: SettingsDeps = {}): Promise<ServiceResult<{ unlinked: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  try {
    const row = await loadSession(db, who.data.orgId);
    if (!row || !row.wanted) return ok({ unlinked: true as const });
    const { error } = await db
      .from("whatsapp_sessions")
      .update({ wanted: false, ...CLEARED, updated_at: new Date().toISOString() })
      .eq("org_id", who.data.orgId);
    if (error) return internalFailure(error);
    const groups = await db.from("whatsapp_groups").delete().eq("org_id", who.data.orgId);
    if (groups.error) return internalFailure(groups.error);
    const held = row.lease_expires_at !== null && Date.parse(row.lease_expires_at) > nowOf(deps);
    if (!held) {
      const gone = await db.from("whatsapp_sessions").delete().eq("org_id", who.data.orgId).eq("wanted", false);
      if (gone.error) return internalFailure(gone.error);
    }
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "whatsapp.unlinked",
      surface: "organization",
      detail: { org_id: who.data.orgId },
    });
    return ok({ unlinked: true as const });
  } catch (error) {
    return internalFailure(error);
  }
}

async function groupOf(db: Db, orgId: string, groupId: unknown): Promise<ServiceResult<{ id: string; project_id: string | null }>> {
  if (typeof groupId !== "string" || !isUuid(groupId)) return failure("not_found", NOT_FOUND, WHATSAPP_GROUP_NOT_FOUND_CODE);
  const { data, error } = await db.from("whatsapp_groups").select("id, project_id").eq("org_id", orgId).eq("id", groupId).maybeSingle();
  if (error) return internalFailure(error);
  if (!data) return failure("not_found", NOT_FOUND, WHATSAPP_GROUP_NOT_FOUND_CODE);
  return ok(data as { id: string; project_id: string | null });
}

/** Assigns a group to one matter (a project) of the firm that the person may edit (`eligibleProjects`). Replaces a previous assignment. */
export async function assignGroup(db: Db, actor: Actor & { groupId: unknown; body: unknown }): Promise<ServiceResult<{ assigned: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  const body = actor.body as Record<string, unknown> | null;
  const projectId = body?.project_id;
  if (typeof projectId !== "string" || !isUuid(projectId)) return failure("validation", "project_id is required.", WHATSAPP_MATTER_NOT_ELIGIBLE_CODE);
  try {
    const group = await groupOf(db, who.data.orgId, actor.groupId);
    if (!group.ok) return group;
    // The very list the page shows: what it offers is what is accepted, nothing else.
    const eligible = await eligibleProjects(db, who.data.orgId, actor.userId, actor.userEmail ?? null);
    if (!eligible.ok) return eligible;
    const project = eligible.data.find((candidate) => candidate.project_id === projectId);
    if (!project) return failure("unprocessable", "That matter cannot receive WhatsApp groups.", WHATSAPP_MATTER_NOT_ELIGIBLE_CODE);
    const now = new Date().toISOString();
    const { error } = await db
      .from("whatsapp_groups")
      .update({ project_id: projectId, matter_id: project.matter_id, assigned_by: actor.userId, assigned_at: now })
      .eq("org_id", who.data.orgId)
      .eq("id", group.data.id);
    if (error) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "whatsapp.group_assigned",
      surface: "organization",
      projectId,
      detail: { org_id: who.data.orgId, group_id: group.data.id, project_id: projectId, previous_project_id: group.data.project_id },
    });
    return ok({ assigned: true as const });
  } catch (error) {
    return internalFailure(error);
  }
}

/** The group is ignored again. Its messages are not kept, and nothing already made from them is touched. */
export async function unassignGroup(db: Db, actor: Actor & { groupId: unknown }): Promise<ServiceResult<{ unassigned: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  try {
    const group = await groupOf(db, who.data.orgId, actor.groupId);
    if (!group.ok) return group;
    if (!group.data.project_id) return ok({ unassigned: true as const });
    const { error } = await db
      .from("whatsapp_groups")
      .update({ project_id: null, matter_id: null, assigned_by: null, assigned_at: null })
      .eq("org_id", who.data.orgId)
      .eq("id", group.data.id);
    if (error) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "whatsapp.group_unassigned",
      surface: "organization",
      detail: { org_id: who.data.orgId, group_id: group.data.id, project_id: group.data.project_id, by: "person" },
    });
    return ok({ unassigned: true as const });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * The page asks the worker to read the group list again (it was opened, or the person pressed the
 * button). Only the request is recorded; the worker reads, at most once every
 * `GROUP_REQUEST_MIN_MS`, so no number of clicks reaches WhatsApp more often. Nothing to do (and
 * `requested: false`) when no number is connected.
 */
export async function requestGroupRefresh(db: Db, actor: Actor, deps: SettingsDeps = {}): Promise<ServiceResult<{ requested: boolean }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (!whatsappEnabled()) return ok({ requested: false });
  try {
    const row = await loadSession(db, who.data.orgId);
    if (!row || !row.wanted || row.status !== "connected") return ok({ requested: false });
    const now = nowOf(deps);
    // A request still waiting for the worker, or made a moment ago, is the same request.
    const last = row.groups_requested_at ? Date.parse(row.groups_requested_at) : 0;
    if (now - last < GROUP_REQUEST_MIN_MS) return ok({ requested: true });
    const { error } = await db.from("whatsapp_sessions").update({ groups_requested_at: new Date(now).toISOString() }).eq("org_id", who.data.orgId);
    if (error) return internalFailure(error);
    return ok({ requested: true });
  } catch (error) {
    return internalFailure(error);
  }
}
