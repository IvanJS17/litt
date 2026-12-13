/**
 * The switch «Donna responde en este grupo» of a retainer matter (docs/client-library.md, docs/whatsapp.md).
 * It decides whether Donna may answer in the matter's WhatsApp group when she is mentioned or replied to. It is OFF
 * until a lawyer of the matter (an owner or editor seat who is not in training) or an administrator member turns it
 * on, because it changes who can reach the matter's «para el cliente» pieces: every member of the group reads what
 * Donna writes there.
 *
 * The state is NOT a column that is rewritten: each change is one insert-only row (`client_whatsapp_door_events`) naming
 * who and when, and the switch is on only when the matter's latest row says so. A matter with no row is off. Turning
 * it on or off when it already is changes nothing and writes nothing. Who may change it is the same rule as authorizing a person
 * of the client (client-library.access.ts); the route asks for the second factor.
 */

import type { ClientWhatsappDoorSwitch } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeLibrary } from "./client-library.access";
import { isRecord, type ClientLibraryActor } from "./client-library.shared";

type DoorRow = { enabled: boolean; created_at: string; actor_user_id: string | null };

/** The latest decision of the matter, or null when nobody ever changed it (that is: off). Throws on a failed read. */
export async function latestDoorDecision(db: Db, matterId: string): Promise<DoorRow | null> {
  const { data, error } = await db
    .from("client_whatsapp_door_events")
    .select("enabled, created_at, actor_user_id, seq")
    .eq("matter_id", matterId)
    .order("seq", { ascending: false })
    .limit(1);
  if (error) throw new Error("Client WhatsApp door read failed", { cause: error });
  return ((data ?? []) as DoorRow[])[0] ?? null;
}

/** Whether Donna may answer in the matter's group now. A failed read throws, so a caller that fails closed does. */
export async function isWhatsappDoorOn(db: Db, matterId: string): Promise<boolean> {
  return (await latestDoorDecision(db, matterId))?.enabled === true;
}

async function viewOf(db: Db, matterId: string, canWrite: boolean): Promise<ClientWhatsappDoorSwitch> {
  const last = await latestDoorDecision(db, matterId);
  return { retainer: true, can_write: canWrite, enabled: last?.enabled === true, changed_at: last?.created_at ?? null, changed_by: last?.actor_user_id ?? null };
}

/** The switch of the matter bound to `actor.projectId`, for a member who may open the library. A matter that is not a retainer has none. */
export async function getWhatsappDoorSwitch(db: Db, actor: ClientLibraryActor): Promise<ServiceResult<ClientWhatsappDoorSwitch>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: false });
    if (!access.ok) return access;
    if (!access.data.isRetainer) return ok({ retainer: false, can_write: false, enabled: false, changed_at: null, changed_by: null });
    return ok(await viewOf(db, access.data.matterId, access.data.canWrite && !access.data.archived));
  } catch (error) {
    return internalFailure(error);
  }
}

/** Turns the switch on or off. The row is written before the answer; a repeat of the current state writes nothing. */
export async function setWhatsappDoorSwitch(
  db: Db,
  actor: ClientLibraryActor & { body: unknown },
): Promise<ServiceResult<ClientWhatsappDoorSwitch & { changed: boolean }>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const body = isRecord(actor.body) ? actor.body : {};
    if (typeof body.enabled !== "boolean") return failure("validation", "enabled must be true or false.");
    const current = (await latestDoorDecision(db, access.data.matterId))?.enabled === true;
    if (current === body.enabled) return ok({ ...(await viewOf(db, access.data.matterId, true)), changed: false });
    const { error } = await db
      .from("client_whatsapp_door_events")
      .insert({ matter_id: access.data.matterId, enabled: body.enabled, actor_user_id: actor.userId });
    if (error) throw new Error("Client WhatsApp door write failed", { cause: error });
    return ok({ ...(await viewOf(db, access.data.matterId, true)), changed: true });
  } catch (error) {
    return internalFailure(error);
  }
}
