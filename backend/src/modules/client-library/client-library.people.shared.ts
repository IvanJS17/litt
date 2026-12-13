/**
 * Vocabulary of the client's authorized people (docs/client-library.md): the
 * people of the client a lawyer of a retainer matter allows to ask the
 * assistant, and the rule that an authorization lasts 12 months. A person has
 * a WhatsApp number, an email, or both (never neither). Pure.
 */

/** A person has a number, an email, or both; one of them is required (400). */
export const CLIENT_PERSON_CONTACT_REQUIRED_CODE = "client_person_contact_required";
/** The email is not an address an invitation could be sent to (400). */
export const CLIENT_PERSON_EMAIL_INVALID_CODE = "client_person_email_invalid";
/** That email is already on the matter's list (409). */
export const CLIENT_PERSON_EMAIL_DUPLICATE_CODE = "client_person_email_duplicate";
/** The number is not one WhatsApp could deliver (400). */
export const CLIENT_PERSON_NUMBER_INVALID_CODE = "client_person_number_invalid";
/** That number is already on the matter's list (409); an expired person is reconfirmed, not added again. */
export const CLIENT_PERSON_DUPLICATE_CODE = "client_person_duplicate";
/** A matter's list holds up to CLIENT_PEOPLE_LIMIT people not removed (409). */
export const CLIENT_PEOPLE_LIMIT_CODE = "client_people_limit";
/** A removed person is not reconfirmed; they are added again (409). */
export const CLIENT_PERSON_REMOVED_CODE = "client_person_removed";

export const CLIENT_PEOPLE_LIMIT = 50;
export const CLIENT_PERSON_TEXT_MAX_CHARS = 120;
/** An authorization counts for this many calendar months from when it was added or last reconfirmed. */
export const CLIENT_AUTHORIZATION_MONTHS = 12;

export type PersonAction = "added" | "removed" | "reconfirmed";

export type PersonEvent = {
  id: string;
  seq: number;
  matter_id: string;
  person_id: string;
  action: PersonAction;
  person_name: string | null;
  role_title: string | null;
  phone_hashes: string[] | null;
  phone_last4: string | null;
  person_email: string | null;
  actor_user_id: string | null;
  created_at: string;
};

/** When an authorization given at `from` stops counting: the same moment, 12 months later (29 February answers 28 February). */
export function authorizationExpiresAt(from: Date): Date {
  const end = new Date(from.getTime());
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + CLIENT_AUTHORIZATION_MONTHS);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

export type DerivedPerson = {
  personId: string;
  name: string;
  roleTitle: string | null;
  /** The last four digits of the number; null for a person with no number. */
  last4: string | null;
  /** The WhatsApp hashes of the number; empty for a person with no number (they cannot ask by WhatsApp). */
  hashes: string[];
  /** The normalized email, when the person has one. */
  email: string | null;
  addedBy: string | null;
  addedAt: Date;
  confirmedBy: string | null;
  confirmedAt: Date;
  expiresAt: Date;
  /** Counts at the moment derived: not removed and not past `expiresAt`. */
  active: boolean;
};

/**
 * The people of a matter not removed, oldest first, worked out from its events and a moment. The newest
 * event decides: a removal is final (a later reconfirmation of a removed person changes nothing); the
 * authorization dates from the added event or the newest reconfirmation. An authorization is over at its
 * expiry instant: at `expiresAt` itself the person no longer counts.
 */
export function derivePeople(events: readonly PersonEvent[], now: Date): DerivedPerson[] {
  const people = new Map<string, DerivedPerson & { removed: boolean }>();
  for (const event of [...events].sort((a, b) => Number(a.seq) - Number(b.seq))) {
    const person = people.get(event.person_id);
    if (event.action === "added") {
      const hasNumber = Boolean(event.phone_hashes && event.phone_hashes.length > 0 && event.phone_last4);
      if (person || !event.person_name || (!hasNumber && !event.person_email)) continue;
      const at = new Date(event.created_at);
      people.set(event.person_id, {
        personId: event.person_id,
        name: event.person_name,
        roleTitle: event.role_title,
        last4: hasNumber ? event.phone_last4 : null,
        hashes: hasNumber ? event.phone_hashes! : [],
        email: event.person_email ?? null,
        addedBy: event.actor_user_id,
        addedAt: at,
        confirmedBy: event.actor_user_id,
        confirmedAt: at,
        expiresAt: authorizationExpiresAt(at),
        active: false,
        removed: false,
      });
    } else if (person && !person.removed) {
      if (event.action === "removed") person.removed = true;
      else {
        const at = new Date(event.created_at);
        person.confirmedBy = event.actor_user_id;
        person.confirmedAt = at;
        person.expiresAt = authorizationExpiresAt(at);
      }
    }
  }
  return [...people.values()]
    .filter((person) => !person.removed)
    .map(({ removed: _removed, ...person }) => ({ ...person, active: now.getTime() < person.expiresAt.getTime() }));
}
