/**
 * Open requests per person (docs/person-capacity.md, "Load"). The count is made
 * by the database function `person_open_load`, which returns numbers and a
 * status and nothing else: no request text, title, matter name or id. A load
 * counts the requests assigned to a person, never hours.
 *
 *   own load         any member of the firm reads their own number.
 *   team load        an owner or admin reads everybody's number (1 and 2 are
 *                    hidden: "fewer than 3"). The read is recorded BEFORE the
 *                    numbers are handed over; if it cannot be recorded the
 *                    read fails.
 *   assignee status  somebody who assigns work in a matter sees, for that
 *                    matter's candidates only, "within" or "near" capacity,
 *                    never a number.
 *
 * None of this goes to a model: Jev is sent an opaque key and a role, as before.
 */

import type {
  PersonLoadStatus,
  PersonOwnLoad,
  PersonTeamLoad,
  PersonTeamLoadRow,
} from "@mike/contracts";
import { insertAuditEvent } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { isRecord } from "./requests.shared";
import { teamMember } from "./requests.types";

type Actor = { userId: string; userEmail?: string | null; orgId: unknown };

export const LOAD_AUDIT_ACTION = "person_load.read";

type LoadRow = {
  user_id: string;
  open_count: number | null;
  count_hidden: boolean;
  open_cap: number | null;
  status: string | null;
};

const status = (value: unknown): PersonLoadStatus | null =>
  value === "within" || value === "near" ? value : null;

function isLoadRow(value: unknown): value is LoadRow {
  return (
    isRecord(value) &&
    typeof value.user_id === "string" &&
    (value.open_count === null || Number.isInteger(value.open_count)) &&
    typeof value.count_hidden === "boolean"
  );
}

async function readLoad(
  db: Db,
  orgId: string,
  userId: string,
  scope: "self" | "status" | "all",
  userIds?: string[],
): Promise<ServiceResult<LoadRow[]>> {
  const { data, error } = await db.rpc("person_open_load", {
    p_org_id: orgId,
    p_user_id: userId,
    p_scope: scope,
    p_user_ids: userIds ?? null,
  });
  if (error) return internalFailure(error);
  if (!Array.isArray(data) || !data.every(isLoadRow)) return internalFailure(new Error("Malformed person load"));
  return ok(data);
}

/** The reader's own open requests and where they stand against their capacity. */
export async function getOwnLoad(db: Db, actor: Actor): Promise<ServiceResult<PersonOwnLoad>> {
  const who = await teamMember(db, actor);
  if (!who.ok) return who;
  const rows = await readLoad(db, who.data.orgId, actor.userId, "self");
  if (!rows.ok) return rows;
  const mine = rows.data.find((row) => row.user_id === actor.userId);
  return ok({
    open_count: mine?.open_count ?? 0,
    open_cap: mine?.open_cap ?? null,
    status: status(mine?.status),
  });
}

/** Everybody's open requests, for the firm's owners and admins, recorded before it is handed over. */
export async function getTeamLoad(db: Db, actor: Actor): Promise<ServiceResult<PersonTeamLoad>> {
  const who = await teamMember(db, actor);
  if (!who.ok) return who;
  if (!who.data.admin)
    return failure("forbidden", "Only an owner or admin reads the firm's load.", "org_admin_required");
  const { orgId } = who.data;
  const rows = await readLoad(db, orgId, actor.userId, "all");
  if (!rows.ok) return rows;

  try {
    await insertAuditEvent(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId,
      action: LOAD_AUDIT_ACTION,
      surface: "organization",
      detail: { org_id: orgId },
    });
  } catch (auditError) {
    return internalFailure(auditError);
  }

  const profiles = await loadCreatorProfiles(db, rows.data.map((row) => ({ user_id: row.user_id })));
  const people: PersonTeamLoadRow[] = rows.data
    .map((row) => {
      const profile = profiles.get(row.user_id);
      return {
        user_id: row.user_id,
        display_name: profile?.display_name ?? null,
        email: profile?.email ?? null,
        open_count: row.open_count,
        count_hidden: row.count_hidden,
        open_cap: row.open_cap,
        status: status(row.status),
      };
    })
    .sort((a, b) => (a.display_name ?? a.email ?? "").localeCompare(b.display_name ?? b.email ?? ""));
  return ok({ people });
}

/**
 * Where each of `userIds` stands against their capacity, for somebody who
 * assigns work. The caller has already shown they can assign in the matter the
 * ids come from; the function itself answers no number.
 */
export async function getAssigneeStatuses(
  db: Db,
  orgId: string,
  actorUserId: string,
  userIds: string[],
): Promise<ServiceResult<Map<string, PersonLoadStatus | null>>> {
  if (userIds.length === 0) return ok(new Map());
  const rows = await readLoad(db, orgId, actorUserId, "status", userIds);
  if (!rows.ok) return rows;
  return ok(new Map(rows.data.map((row) => [row.user_id, status(row.status)])));
}
