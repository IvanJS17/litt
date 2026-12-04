/**
 * Capacity and practice areas of each person of a firm (docs/person-capacity.md):
 * how many open requests the person can carry at once and up to five of the
 * firm's practice areas. Requests, never hours.
 *
 * Who writes: the firm's owners and admins for anyone, and a pupil's current
 * mentor for that pupil. A member does not edit their own values; they read
 * them, with who changed them and when. Donna reads these values only in code
 * (they never go to a model); this slice stores and shows them.
 */

import type {
  PersonCapacityChange,
  PersonCapacityPerson,
  PersonCapacityValues,
  PersonCapacityView,
} from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { readOrgFirmProfile } from "../../lib/firmProfileStore";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { isUuid } from "../../lib/uuid";
import { INVALID_REQUEST_CODE, isRecord } from "./requests.shared";
import { teamMember } from "./requests.types";

type Actor = { userId: string; userEmail?: string | null; orgId: unknown };

export const CAPACITY_MIN = 1;
export const CAPACITY_MAX = 50;
export const CAPACITY_AREAS_MAX = 5;
const HISTORY_LIMIT = 20;
export const CAPACITY_AUDIT_ACTION = "person_capacity.set";
export const CAPACITY_OUT_OF_RANGE_CODE = "capacity_out_of_range";
export const CAPACITY_AREA_UNKNOWN_CODE = "capacity_area_unknown";
export const CAPACITY_TOO_MANY_AREAS_CODE = "capacity_too_many_areas";
export const CAPACITY_NOT_EDITABLE_CODE = "capacity_not_editable";

const NOT_FOUND = "Not found";
const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLocaleLowerCase("es-MX") === b.trim().replace(/\s+/g, " ").toLocaleLowerCase("es-MX");

type CapacityRow = { user_id: string; open_cap: number | null; practice_areas: string[] | null; updated_at: string | null };
const values = (row: CapacityRow | undefined): PersonCapacityValues & { updated_at: string | null } => ({
  open_cap: row?.open_cap ?? null,
  practice_areas: row?.practice_areas ?? [],
  updated_at: row?.updated_at ?? null,
});

/** The people this reader may change: everyone for an owner or admin, their pupils for a mentor. */
async function editableIds(db: Db, orgId: string, userId: string, admin: boolean): Promise<ServiceResult<string[]>> {
  if (admin) {
    const { data, error } = await db.from("org_members").select("user_id").eq("org_id", orgId);
    if (error) return internalFailure(error);
    return ok(((data ?? []) as { user_id: string }[]).map((row) => row.user_id));
  }
  const { data, error } = await db
    .from("training_pupils")
    .select("trainee_user_id")
    .eq("org_id", orgId)
    .eq("mentor_user_id", userId);
  if (error) return internalFailure(error);
  return ok(((data ?? []) as { trainee_user_id: string }[]).map((row) => row.trainee_user_id));
}

export async function getPersonCapacity(db: Db, actor: Actor): Promise<ServiceResult<PersonCapacityView>> {
  const who = await teamMember(db, actor);
  if (!who.ok) return who;
  const { orgId } = who.data;
  try {
    const [editable, mine, history, profile] = await Promise.all([
      editableIds(db, orgId, actor.userId, who.data.admin),
      db
        .from("person_capacity")
        .select("user_id, open_cap, practice_areas, updated_at")
        .eq("org_id", orgId)
        .eq("user_id", actor.userId)
        .maybeSingle(),
      db
        .from("person_capacity_history")
        .select("open_cap, practice_areas, changed_by, changed_at")
        .eq("org_id", orgId)
        .eq("user_id", actor.userId)
        .order("changed_at", { ascending: false })
        .limit(HISTORY_LIMIT),
      readOrgFirmProfile(db, orgId),
    ]);
    if (!editable.ok) return editable;
    if (mine.error) return internalFailure(mine.error);
    if (history.error) return internalFailure(history.error);

    const ids = editable.data;
    const rows =
      ids.length === 0
        ? { data: [] as CapacityRow[], error: null }
        : await db
            .from("person_capacity")
            .select("user_id, open_cap, practice_areas, updated_at")
            .eq("org_id", orgId)
            .in("user_id", ids);
    if (rows.error) return internalFailure(rows.error);
    const byUser = new Map(((rows.data ?? []) as unknown as CapacityRow[]).map((row) => [row.user_id, row]));

    const changes = (history.data ?? []) as unknown as {
      open_cap: number | null;
      practice_areas: string[] | null;
      changed_by: string | null;
      changed_at: string;
    }[];
    const profiles = await loadCreatorProfiles(db, [
      ...ids.map((user_id) => ({ user_id })),
      ...changes.map((change) => ({ user_id: change.changed_by })),
    ]);
    const label = (userId: string | null) => {
      const found = userId ? profiles.get(userId) : undefined;
      return found?.display_name ?? found?.email ?? null;
    };

    const people: PersonCapacityPerson[] = ids
      .map((user_id) => {
        const found = profiles.get(user_id);
        return {
          user_id,
          display_name: found?.display_name ?? null,
          email: found?.email ?? null,
          ...values(byUser.get(user_id)),
        };
      })
      .sort((a, b) => (a.display_name ?? a.email ?? "").localeCompare(b.display_name ?? b.email ?? ""));
    const historyOut: PersonCapacityChange[] = changes.map((change) => ({
      changed_at: change.changed_at,
      changed_by_name: label(change.changed_by),
      changed_by_self: change.changed_by === actor.userId,
      open_cap: change.open_cap,
      practice_areas: change.practice_areas ?? [],
    }));
    return ok({
      mine: values((mine.data ?? undefined) as unknown as CapacityRow | undefined),
      history: historyOut,
      practice_area_options: profile?.practice_areas ?? [],
      people,
    });
  } catch (error) {
    return internalFailure(error);
  }
}

function invalid(detail: string, code = INVALID_REQUEST_CODE) {
  return failure("validation", detail, code);
}

export async function setPersonCapacity(
  db: Db,
  actor: Actor & { targetUserId: unknown; body: unknown },
): Promise<ServiceResult<PersonCapacityPerson>> {
  const who = await teamMember(db, actor);
  if (!who.ok) return who;
  const { orgId } = who.data;
  const target = actor.targetUserId;
  if (typeof target !== "string" || !isUuid(target)) return failure("not_found", NOT_FOUND);

  // The firm's owners and admins write anyone's; a mentor writes their pupil's;
  // nobody else writes. Somebody who may not write is told so only about
  // their own values; another person's stay a 404.
  let allowed = who.data.admin;
  try {
    if (!allowed) {
      const { data, error } = await db
        .from("training_pupils")
        .select("trainee_user_id")
        .eq("org_id", orgId)
        .eq("trainee_user_id", target)
        .eq("mentor_user_id", actor.userId)
        .maybeSingle();
      if (error) return internalFailure(error);
      allowed = !!data;
    }
  } catch (error) {
    return internalFailure(error);
  }
  if (!allowed) {
    return target === actor.userId
      ? failure("forbidden", "Your capacity is set by an owner, an admin or your mentor.", CAPACITY_NOT_EDITABLE_CODE)
      : failure("not_found", NOT_FOUND);
  }

  const { data: member, error: memberError } = await db
    .from("org_members")
    .select("user_id")
    .eq("org_id", orgId)
    .eq("user_id", target)
    .maybeSingle();
  if (memberError) return internalFailure(memberError);
  if (!member) return failure("not_found", NOT_FOUND);

  if (!isRecord(actor.body)) return invalid("A JSON object is required.");
  const { open_cap: cap, practice_areas: areas } = actor.body;
  if (cap !== null && (typeof cap !== "number" || !Number.isInteger(cap) || cap < CAPACITY_MIN || cap > CAPACITY_MAX))
    return invalid(`open_cap must be null or a whole number from ${CAPACITY_MIN} to ${CAPACITY_MAX}.`, CAPACITY_OUT_OF_RANGE_CODE);
  if (!Array.isArray(areas) || areas.some((area) => typeof area !== "string"))
    return invalid("practice_areas must be a list of text.");

  let catalog: string[];
  try {
    catalog = (await readOrgFirmProfile(db, orgId))?.practice_areas ?? [];
  } catch (error) {
    return internalFailure(error);
  }
  const chosen: string[] = [];
  for (const area of areas as string[]) {
    const official = catalog.find((entry) => same(entry, area));
    if (!official) return invalid("A practice area must be one of the firm's.", CAPACITY_AREA_UNKNOWN_CODE);
    if (!chosen.includes(official)) chosen.push(official);
  }
  if (chosen.length > CAPACITY_AREAS_MAX)
    return invalid(`At most ${CAPACITY_AREAS_MAX} practice areas.`, CAPACITY_TOO_MANY_AREAS_CODE);

  const { data: changed, error } = await db.rpc("set_person_capacity", {
    p_org_id: orgId,
    p_user_id: target,
    p_open_cap: cap,
    p_practice_areas: chosen,
    p_changed_by: actor.userId,
  });
  if (error) return internalFailure(error);
  if (changed === true)
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId,
      action: CAPACITY_AUDIT_ACTION,
      surface: "organization",
      detail: { org_id: orgId, target_user_id: target },
    });

  const profiles = await loadCreatorProfiles(db, [{ user_id: target }]);
  const profile = profiles.get(target);
  return ok({
    user_id: target,
    display_name: profile?.display_name ?? null,
    email: profile?.email ?? null,
    open_cap: cap as number | null,
    practice_areas: chosen,
    updated_at: new Date().toISOString(),
  });
}
