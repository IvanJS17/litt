/**
 * The groups a firm's number is in, kept as little as assigning them needs: the
 * group id, its name and how many people it has. Nothing about a member or a
 * message. Unassigned groups are listed so an owner or admin can assign them;
 * the connection ignores their messages (`whatsapp.ingest.ts`).
 */

import type { Db } from "../../lib/supabase";
import { MAX_GROUPS_PER_ORG, MAX_SUBJECT_CHARS, type WaGroupInfo } from "./whatsapp.shared";

const clean = (group: WaGroupInfo) => ({
  group_jid: group.jid.slice(0, 128),
  subject: group.subject.slice(0, MAX_SUBJECT_CHARS),
  participant_count: Math.max(0, Math.trunc(group.participantCount) || 0),
});

/** Adds the groups, or refreshes their name and size; an assignment already made is left as it is. */
export async function upsertGroups(db: Db, orgId: string, groups: WaGroupInfo[], now: Date): Promise<void> {
  if (groups.length === 0) return;
  const rows = groups.slice(0, MAX_GROUPS_PER_ORG).map((group) => ({ org_id: orgId, ...clean(group), last_seen_at: now.toISOString() }));
  const { error } = await db.from("whatsapp_groups").upsert(rows, { onConflict: "org_id,group_jid" });
  if (error) throw error;
}

/**
 * Makes the stored groups the ones the number is in now: the new ones are added,
 * the ones it is no longer in are deleted (and with them their assignment).
 * Returns the assigned groups that went away, so the loss is recorded.
 */
export async function syncGroups(db: Db, orgId: string, groups: WaGroupInfo[], now: Date): Promise<{ lostAssigned: string[] }> {
  await upsertGroups(db, orgId, groups, now);
  const present = new Set(groups.map((group) => group.jid.slice(0, 128)));
  const { data, error } = await db.from("whatsapp_groups").select("id, group_jid, project_id").eq("org_id", orgId).limit(MAX_GROUPS_PER_ORG + 100);
  if (error) throw error;
  const gone = ((data ?? []) as { id: string; group_jid: string; project_id: string | null }[]).filter((row) => !present.has(row.group_jid));
  if (gone.length === 0) return { lostAssigned: [] };
  const { error: deleteError } = await db.from("whatsapp_groups").delete().eq("org_id", orgId).in("id", gone.map((row) => row.id));
  if (deleteError) throw deleteError;
  return { lostAssigned: gone.filter((row) => row.project_id).map((row) => row.id) };
}

/** The number left, or was removed from, one group. Returns the group's id if it was assigned. */
export async function removeGroup(db: Db, orgId: string, jid: string): Promise<{ lostAssigned: string | null }> {
  const { data, error } = await db.from("whatsapp_groups").delete().eq("org_id", orgId).eq("group_jid", jid).select("id, project_id");
  if (error) throw error;
  const row = ((data ?? []) as { id: string; project_id: string | null }[])[0];
  return { lostAssigned: row?.project_id ? row.id : null };
}
