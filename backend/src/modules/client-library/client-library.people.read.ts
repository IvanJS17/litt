/**
 * The client's authorized people of a retainer matter, derived when read. The
 * stored record is only the lawyers' decisions (`client_authorized_events`,
 * insert-only); who counts NOW is computed from it and from the moment: a
 * removed person never counts, and neither does one whose authorization is
 * more than 12 months old (client-library.people.shared.ts). Nothing is
 * cached: a removal takes effect for the next question.
 */

import type { ClientAuthorizedPeople, ClientAuthorizedPerson } from "@mike/contracts";
import { selectAllByKey } from "../../lib/batchedQuery";
import { isClientAccountsEnabled } from "../../lib/clientAccountsSwitch";
import { clientInvitationMailAvailable } from "../../lib/clientInvitationMail";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeLibrary } from "./client-library.access";
import { viewInvitations } from "./client-library.invitations.read";
import { namesOf } from "./client-library.read";
import { derivePeople, type DerivedPerson, type PersonEvent } from "./client-library.people.shared";
import type { ClientLibraryActor } from "./client-library.shared";

const EVENT_COLUMNS = "id, seq, matter_id, person_id, action, person_name, role_title, phone_hashes, phone_last4, person_email, actor_user_id, created_at";

/** Every event of the matter's authorized people. Throws on a failed read, so a failed read never reads as an empty list. */
export async function personEvents(db: Db, matterId: string): Promise<PersonEvent[]> {
  return selectAllByKey<PersonEvent>("client authorized events", () =>
    db.from("client_authorized_events").select(EVENT_COLUMNS).eq("matter_id", matterId),
  );
}

export async function viewPeople(
  db: Db,
  matterId: string,
  people: readonly DerivedPerson[],
  now: Date = new Date(),
): Promise<ClientAuthorizedPerson[]> {
  const invitations = await viewInvitations(db, matterId, people.map((person) => person.personId), now);
  const names = await namesOf(db, people.flatMap((person) => [person.addedBy, person.confirmedBy]));
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  return people.map((person) => ({
    person_id: person.personId,
    name: person.name,
    role_title: person.roleTitle,
    phone_last4: person.last4,
    email: person.email,
    invitation: invitations.get(person.personId)!,
    status: person.active ? "active" : "expired",
    added_by: person.addedBy,
    added_by_name: name(person.addedBy),
    added_at: person.addedAt.toISOString(),
    confirmed_by: person.confirmedBy,
    confirmed_by_name: name(person.confirmedBy),
    confirmed_at: person.confirmedAt.toISOString(),
    expires_at: person.expiresAt.toISOString(),
  }));
}

/**
 * The people of the matter bound to `actor.projectId`, for an active member who is
 * not in training. A matter that is not a retainer has none. An archived matter shows its list
 * (read-only); nobody on it counts (see isAuthorizedClientSender).
 */
export async function getClientAuthorizedPeople(
  db: Db,
  actor: ClientLibraryActor,
  now: Date = new Date(),
): Promise<ServiceResult<ClientAuthorizedPeople>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: false });
    if (!access.ok) return access;
    const closedOff = { enabled: false, mail_available: false };
    if (!access.data.isRetainer) return ok({ retainer: false, can_write: false, people: [], client_accounts: closedOff });
    const people = derivePeople(await personEvents(db, access.data.matterId), now);
    return ok({
      retainer: true,
      can_write: access.data.canWrite && !access.data.archived,
      people: await viewPeople(db, access.data.matterId, people, now),
      client_accounts: {
        enabled: await isClientAccountsEnabled(db, access.data.organizationId),
        mail_available: clientInvitationMailAvailable(),
      },
    });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Whether the sender whose W-3 hash is `senderHash` (lib/whatsappSender.ts, the hash the WhatsApp module keeps
 * of every sender of an assigned group) is an authorized person of the matter bound to `projectId` at `now`.
 * The one question the client's assistant asks before answering a person. It is true only when:
 *   - the project's matter is a private retainer matter that is not archived;
 *   - the sender's hash is one of the hashes of a person of that matter who was not removed;
 *   - that person's authorization is less than 12 months old (an expired person counts as not authorized).
 * It checks nothing about who asks: it is for the server's own use, never reachable from a request. A read
 * failure THROWS, so a caller that treats an exception as «not authorized» fails closed.
 */
export async function isAuthorizedClientSender(
  db: Db,
  projectId: string,
  senderHash: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (typeof projectId !== "string" || !isUuid(projectId)) return false;
  if (typeof senderHash !== "string" || !/^[0-9a-f]{32}$/.test(senderHash)) return false;
  const { data, error } = await db
    .from("matters")
    .select("id, status, is_retainer, visibility")
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw new Error("Client authorized people read failed", { cause: error });
  const matter = data as { id?: string; status?: string; is_retainer?: boolean; visibility?: string } | null;
  if (!matter?.id || matter.is_retainer !== true || matter.visibility !== "private" || matter.status === "archived") return false;
  return derivePeople(await personEvents(db, matter.id), now).some(
    (person) => person.active && person.hashes.includes(senderHash),
  );
}
