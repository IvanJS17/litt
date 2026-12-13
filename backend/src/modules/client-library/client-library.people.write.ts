/**
 * Authorizing a person of the client to ask the assistant, removing them, and
 * confirming them again. Each is one insert-only event written before anything
 * answers success: the row is the record. The number a lawyer types is turned
 * into the hashes the WhatsApp module gives that sender (lib/whatsappSender.ts)
 * and is never stored or logged. Who may do this is the same rule as marking a
 * document (client-library.access.ts).
 */

import { randomUUID } from "node:crypto";
import type { ClientAuthorizedPerson, ClientAuthorizedRemoveResult } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { whatsappNumberKeys } from "../../lib/whatsappSender";
import { authorizeLibrary, type LibraryAccess } from "./client-library.access";
import { closeAccountOfRemovedPerson, normalizeClientEmail } from "./client-library.accounts";
import {
  CLIENT_PEOPLE_LIMIT,
  CLIENT_PEOPLE_LIMIT_CODE,
  CLIENT_PERSON_CONTACT_REQUIRED_CODE,
  CLIENT_PERSON_DUPLICATE_CODE,
  CLIENT_PERSON_EMAIL_DUPLICATE_CODE,
  CLIENT_PERSON_EMAIL_INVALID_CODE,
  CLIENT_PERSON_NUMBER_INVALID_CODE,
  CLIENT_PERSON_REMOVED_CODE,
  CLIENT_PERSON_TEXT_MAX_CHARS,
  derivePeople,
  type PersonAction,
} from "./client-library.people.shared";
import { personEvents, viewPeople } from "./client-library.people.read";
import { isRecord, type ClientLibraryActor } from "./client-library.shared";

const NOT_FOUND = "Not found";

/** One line of text as typed: control characters out, runs of spaces as one, trimmed. Null when nothing is left. */
function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  return text || null;
}

type Row = {
  person_id: string;
  action: PersonAction;
  person_name?: string;
  role_title?: string | null;
  phone_hashes?: string[];
  phone_last4?: string;
  person_email?: string;
};

async function record(db: Db, access: LibraryAccess, actor: ClientLibraryActor, row: Row) {
  const { error } = await db.from("client_authorized_events").insert({ matter_id: access.matterId, actor_user_id: actor.userId, ...row });
  if (error) throw new Error("Client authorized people write failed", { cause: error });
}

/** The person as the list shows them now, read back from the record. */
async function viewOf(db: Db, access: LibraryAccess, personId: string): Promise<ClientAuthorizedPerson> {
  const person = derivePeople(await personEvents(db, access.matterId), new Date()).find((candidate) => candidate.personId === personId);
  if (!person) throw new Error("Client authorized people write was not found afterwards");
  return (await viewPeople(db, access.matterId, [person]))[0]!;
}

/** A field the lawyer may leave empty: absent, null, or only spaces. */
const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/**
 * Authorizes a person of the client, with a WhatsApp number, an email, or both (one is required). The number is hashed
 * here; only its last four digits are kept in the clear. The email is kept normalized. A person with no number cannot ask
 * by WhatsApp (isAuthorizedClientSender needs a number match); a person with no email cannot be invited to the portal.
 */
export async function addClientAuthorizedPerson(
  db: Db,
  actor: ClientLibraryActor & { body: unknown },
): Promise<ServiceResult<ClientAuthorizedPerson>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const body = isRecord(actor.body) ? actor.body : {};
    const name = cleanText(body.name);
    if (!name || name.length > CLIENT_PERSON_TEXT_MAX_CHARS)
      return failure("validation", `name is required and up to ${CLIENT_PERSON_TEXT_MAX_CHARS} characters.`);
    const roleTitle = body.role_title === undefined || body.role_title === null ? null : cleanText(body.role_title);
    if (roleTitle !== null && roleTitle.length > CLIENT_PERSON_TEXT_MAX_CHARS)
      return failure("validation", `role_title is up to ${CLIENT_PERSON_TEXT_MAX_CHARS} characters.`);
    if (body.role_title !== undefined && body.role_title !== null && typeof body.role_title !== "string")
      return failure("validation", "role_title must be text.");
    const withNumber = !isBlank(body.whatsapp_number);
    const withEmail = !isBlank(body.email);
    if (!withNumber && !withEmail)
      return failure("validation", "A WhatsApp number or an email is required.", CLIENT_PERSON_CONTACT_REQUIRED_CODE);
    const keys = withNumber ? whatsappNumberKeys(access.data.organizationId, body.whatsapp_number) : null;
    if (withNumber && !keys) return failure("validation", "whatsapp_number is not a valid number.", CLIENT_PERSON_NUMBER_INVALID_CODE);
    const email = withEmail ? normalizeClientEmail(body.email) : null;
    if (withEmail && !email) return failure("validation", "email is not a valid address.", CLIENT_PERSON_EMAIL_INVALID_CODE);

    const people = derivePeople(await personEvents(db, access.data.matterId), new Date());
    if (keys && people.some((person) => person.hashes.some((hash) => keys.hashes.includes(hash))))
      return failure("conflict", "That number is already on the list.", CLIENT_PERSON_DUPLICATE_CODE);
    if (email && people.some((person) => person.email === email))
      return failure("conflict", "That email is already on the list.", CLIENT_PERSON_EMAIL_DUPLICATE_CODE);
    if (people.length >= CLIENT_PEOPLE_LIMIT)
      return failure("conflict", `A matter's list holds up to ${CLIENT_PEOPLE_LIMIT} people.`, CLIENT_PEOPLE_LIMIT_CODE);

    const personId = randomUUID();
    await record(db, access.data, actor, {
      person_id: personId,
      action: "added",
      person_name: name,
      role_title: roleTitle,
      ...(keys ? { phone_hashes: keys.hashes, phone_last4: keys.last4 } : {}),
      ...(email ? { person_email: email } : {}),
    });
    return ok(await viewOf(db, access.data, personId));
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * Removes a person. It takes effect at once. Removing someone already removed changes nothing in the list. The person's
 * client account, if any, is closed explicitly (an insert-only record) together with its open invitation, and asking again
 * to remove someone already removed finishes that if an earlier attempt stopped half way.
 */
export async function removeClientAuthorizedPerson(
  db: Db,
  actor: ClientLibraryActor & { personId: unknown },
): Promise<ServiceResult<ClientAuthorizedRemoveResult>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const { personId } = actor;
    if (typeof personId !== "string" || !isUuid(personId)) return failure("not_found", NOT_FOUND);
    const events = await personEvents(db, access.data.matterId);
    if (!events.some((event) => event.person_id === personId && event.action === "added")) return failure("not_found", NOT_FOUND);
    const present = derivePeople(events, new Date()).some((person) => person.personId === personId);
    if (present) await record(db, access.data, actor, { person_id: personId, action: "removed" });
    const closed = await closeAccountOfRemovedPerson(db, { matterId: access.data.matterId, personId, actor: { userId: actor.userId } });
    if (!closed.ok) return closed;
    return ok({ person_id: personId, removed: true, changed: present });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Confirms a person for another 12 months from now: the one click that renews an expired authorization too. */
export async function reconfirmClientAuthorizedPerson(
  db: Db,
  actor: ClientLibraryActor & { personId: unknown },
): Promise<ServiceResult<ClientAuthorizedPerson>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const { personId } = actor;
    if (typeof personId !== "string" || !isUuid(personId)) return failure("not_found", NOT_FOUND);
    const events = await personEvents(db, access.data.matterId);
    if (!events.some((event) => event.person_id === personId && event.action === "added")) return failure("not_found", NOT_FOUND);
    if (!derivePeople(events, new Date()).some((person) => person.personId === personId))
      return failure("conflict", "The person was removed; add them again.", CLIENT_PERSON_REMOVED_CODE);
    await record(db, access.data, actor, { person_id: personId, action: "reconfirmed" });
    return ok(await viewOf(db, access.data, personId));
  } catch (error) {
    return internalFailure(error);
  }
}
