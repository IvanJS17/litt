/**
 * The ingestion boundary: the one place a message the number receives is judged.
 *
 * What it decides, from the chat id alone and before anything is read:
 *  - a chat that is not a group (a person's own conversation, status updates,
 *    broadcast lists, channels) is dropped;
 *  - a group that is not assigned to a matter (project) is dropped;
 *  - only a message of an assigned group reaches the sink.
 *
 * Nothing is stored here, and the default sink stores nothing either: in this
 * slice the message of an assigned group is dropped too. The next slice (messages
 * to Donna) plugs in by passing its own sink to `createIngest`, which is the one
 * place that changes (docs/whatsapp.md).
 */

import type { Db } from "../../lib/supabase";
import { ASSIGNMENT_CACHE_MS, MAX_GROUPS_PER_ORG, isGroupJid, type WaIncoming } from "./whatsapp.shared";

export type IngestDrop = "not_group" | "unassigned";
export type IngestDecision = { kind: "dropped"; reason: IngestDrop } | { kind: "assigned"; orgId: string; groupJid: string; projectId: string };

/** Where a message of an assigned group goes. The default drops it. */
export type AssignedMessageSink = (target: { orgId: string; groupJid: string; projectId: string }, message: WaIncoming["raw"]) => Promise<void>;

export const dropAssignedMessage: AssignedMessageSink = async () => {};

export type Ingest = {
  handle(orgId: string, message: WaIncoming): Promise<IngestDecision>;
  /** Forget what is known about a firm's assignments (an assignment just changed). */
  forget(orgId: string): void;
};

export function createIngest(deps: { db: Db; sink?: AssignedMessageSink; now?: () => number }): Ingest {
  const sink = deps.sink ?? dropAssignedMessage;
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { at: number; assigned: Map<string, string> }>();

  async function assignments(orgId: string): Promise<Map<string, string>> {
    const hit = cache.get(orgId);
    if (hit && now() - hit.at < ASSIGNMENT_CACHE_MS) return hit.assigned;
    const { data, error } = await deps.db.from("whatsapp_groups").select("group_jid, project_id").eq("org_id", orgId).not("project_id", "is", null).limit(MAX_GROUPS_PER_ORG);
    if (error) throw error;
    const assigned = new Map(((data ?? []) as { group_jid: string; project_id: string }[]).map((row) => [row.group_jid, row.project_id]));
    cache.set(orgId, { at: now(), assigned });
    return assigned;
  }

  return {
    async handle(orgId, message) {
      if (!isGroupJid(message.chatJid)) return { kind: "dropped", reason: "not_group" };
      const projectId = (await assignments(orgId)).get(message.chatJid);
      if (!projectId) return { kind: "dropped", reason: "unassigned" };
      const target = { orgId, groupJid: message.chatJid, projectId };
      await sink(target, message.raw);
      return { kind: "assigned", ...target };
    },
    forget(orgId) {
      cache.delete(orgId);
    },
  };
}
