/**
 * Donna's conversations of a retainer matter (docs/client-library.md, «Conversaciones con Donna»): every question Donna received and
 * what she did with it, read from the insert-only record (`client_assistant_events`, and `client_assistant_deliveries` for what became of
 * a WhatsApp reply), newest first, a page at a time.
 *
 * Who reads it: the same people who read the client library (an active member of the matter who is not in training; `authorizeLibrary`).
 * The question and the answer are what the matter's team is meant to see, so they are shown as recorded. What is COMPUTED from documents
 * is not: the pieces an answer cited are read now, and one the reader cannot open now is left out of the row (rule 2,
 * `keepReadableDerived`), the same as the library does.
 *
 * Who asked: a member of the firm for the lawyer's test; for the client's door, the authorized person the sender's hash belongs to,
 * shown by the name and role the library shows them under (the hash never leaves, and neither does a phone number). A person who left
 * the list is still named: the record of what they asked outlives the list.
 */

import type {
  ClientDonnaCitation,
  ClientDonnaConversation,
  ClientDonnaConversations,
  ClientDonnaDelivery,
} from "@mike/contracts";
import { keepReadableDerived } from "../../lib/access";
import { selectInBatches } from "../../lib/batchedQuery";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeLibrary } from "./client-library.access";
import { isClientAccountDoor } from "./client-library.assistant.shared";
import { namesOf } from "./client-library.names";
import { personEvents } from "./client-library.people.read";
import type { PersonEvent } from "./client-library.people.shared";
import { isRecord, type ClientLibraryActor } from "./client-library.shared";

export const CONVERSATIONS_DEFAULT_LIMIT = 25;
export const CONVERSATIONS_MAX_LIMIT = 100;
export const CLIENT_CONVERSATIONS_BAD_PAGE_CODE = "client_conversations_bad_page";

type EventRow = {
  id: string;
  seq: number;
  door: "prueba" | "whatsapp" | "portal" | "mcp";
  client_account_id: string | null;
  asked_by_user_id: string | null;
  result: "answered" | "escalated";
  reason: string | null;
  key_issue: string | null;
  urgent: boolean;
  cited: unknown;
  request_id: string | null;
  sender_hash: string | null;
  recorded_texts: boolean;
  question_text: string | null;
  answer_text: string | null;
  created_at: string;
};
const EVENT_COLUMNS =
  "id, seq, door, client_account_id, asked_by_user_id, result, reason, key_issue, urgent, cited, request_id, sender_hash, recorded_texts, question_text, answer_text, created_at";

type DeliveryRow = { seq: number; event_id: string; status: "sent" | "not_sent"; reason: string | null; reply_text: string; created_at: string };

type StoredCite = { document_id?: unknown; version_id?: unknown; version_number?: unknown; answer_id?: unknown };

/** The name and role of the client's person a sender hash belongs to, from the record of the people (a removed person included). */
function clientPeopleByHash(events: readonly PersonEvent[]): Map<string, { name: string; roleTitle: string | null }> {
  const byHash = new Map<string, { name: string; roleTitle: string | null }>();
  for (const event of [...events].sort((a, b) => Number(a.seq) - Number(b.seq))) {
    if (event.action !== "added" || !event.person_name) continue;
    for (const hash of event.phone_hashes ?? []) byHash.set(hash, { name: event.person_name, roleTitle: event.role_title });
  }
  return byHash;
}

/** The name and role of the client's person by id, from the record of the people (a removed person included). */
function clientPeopleById(events: readonly PersonEvent[]): Map<string, { name: string; roleTitle: string | null }> {
  const byId = new Map<string, { name: string; roleTitle: string | null }>();
  for (const event of [...events].sort((a, b) => Number(a.seq) - Number(b.seq)))
    if (event.action === "added" && event.person_name) byId.set(event.person_id, { name: event.person_name, roleTitle: event.role_title });
  return byId;
}

function deliveryOf(row: EventRow, delivery: DeliveryRow | undefined): ClientDonnaDelivery {
  if (row.door !== "whatsapp") return { state: "not_applicable" };
  if (!delivery) return { state: "unconfirmed" };
  return delivery.status === "sent"
    ? { state: "sent", at: delivery.created_at, text: delivery.reply_text }
    : { state: "not_sent", reason: delivery.reason ?? "unknown", at: delivery.created_at, text: delivery.reply_text };
}

/**
 * One page of the matter's conversations, newest first. `before` is the `next_before` of the page before (the sequence number of its
 * last row); `limit` is clamped to 1..100.
 */
export async function listDonnaConversations(
  db: Db,
  input: { projectId: unknown; actor: { userId: string; userEmail?: string | null }; limit?: number; before?: number | null },
): Promise<ServiceResult<ClientDonnaConversations>> {
  try {
    const actor: ClientLibraryActor = { userId: input.actor.userId, userEmail: input.actor.userEmail, projectId: input.projectId };
    const access = await authorizeLibrary(db, actor, { write: false });
    if (!access.ok) return access;
    if (!access.data.isRetainer) return ok({ retainer: false, conversations: [], next_before: null });
    const limit = Math.min(CONVERSATIONS_MAX_LIMIT, Math.max(1, Math.floor(input.limit ?? CONVERSATIONS_DEFAULT_LIMIT)));
    if (input.before !== undefined && input.before !== null && !(Number.isSafeInteger(input.before) && input.before > 0))
      return failure("validation", "The page is not valid.", CLIENT_CONVERSATIONS_BAD_PAGE_CODE);

    let query = db.from("client_assistant_events").select(EVENT_COLUMNS).eq("matter_id", access.data.matterId);
    if (typeof input.before === "number") query = query.lt("seq", input.before);
    // One more than asked for: its presence says there is another page.
    const { data, error } = await query.order("seq", { ascending: false }).limit(limit + 1);
    if (error) return internalFailure(error);
    const found = (data ?? []) as EventRow[];
    const rows = found.slice(0, limit);
    const nextBefore = found.length > limit && rows.length > 0 ? Number(rows[rows.length - 1].seq) : null;
    if (rows.length === 0) return ok({ retainer: true, conversations: [], next_before: null });

    // What became of each WhatsApp reply (the newest row wins, should there ever be two).
    const deliveries = new Map<string, DeliveryRow>();
    const whatsappIds = rows.filter((row) => row.door === "whatsapp").map((row) => row.id);
    if (whatsappIds.length > 0) {
      const sent = await selectInBatches<DeliveryRow>("client assistant deliveries", whatsappIds, (batch) =>
        db
          .from("client_assistant_deliveries")
          .select("seq, event_id, status, reason, reply_text, created_at")
          .eq("matter_id", access.data.matterId)
          .in("event_id", batch),
      );
      for (const row of [...sent].sort((a, b) => Number(a.seq) - Number(b.seq))) deliveries.set(row.event_id, row);
    }

    // Who asked.
    const members = await namesOf(db, rows.filter((row) => row.door === "prueba").map((row) => row.asked_by_user_id));
    // A portal question names the client ACCOUNT; the person it belongs to is read from the matter's record of people, never an email.
    const needsPeople = rows.some((row) => (row.door === "whatsapp" && row.sender_hash) || (isClientAccountDoor(row.door) && row.client_account_id));
    const people = needsPeople ? await personEvents(db, access.data.matterId) : [];
    const clientPeople = clientPeopleByHash(people);
    const portalAccountIds = [...new Set(rows.flatMap((row) => (isClientAccountDoor(row.door) && row.client_account_id ? [row.client_account_id] : [])))];
    const accountPersons = new Map(
      (
        await selectInBatches<{ id: string; person_id: string }>("client assistant portal accounts", portalAccountIds, (batch) =>
          db.from("client_accounts").select("id, person_id").eq("matter_id", access.data.matterId).in("id", batch),
        )
      ).map((account) => [account.id, account.person_id]),
    );
    const peopleById = clientPeopleById(people);

    // What an answer cited, read now: a document's version needs the reader to be able to open the document (rule 2); a lawyer's answer
    // saved as a piece needs only the reader's seat in the matter, which was just checked.
    const cites = rows.map((row) => (Array.isArray(row.cited) ? (row.cited as unknown[]).filter(isRecord) as StoredCite[] : []));
    const documentCites = cites.flat().filter((one) => typeof one.document_id === "string" && typeof one.version_id === "string");
    const reader = { userId: input.actor.userId, userEmail: input.actor.userEmail ?? null };
    const readableDocuments = new Set(
      (await keepReadableDerived(db, reader, documentCites, (one) => [one.document_id as string])).map((one) => one.document_id as string),
    );
    const versionIds = [...new Set(documentCites.filter((one) => readableDocuments.has(one.document_id as string)).map((one) => one.version_id as string))];
    const versions = new Map(
      (
        await selectInBatches<{ id: string; filename: string | null }>("client assistant cited versions", versionIds, (batch) =>
          db.from("document_versions").select("id, filename").in("id", batch),
        )
      ).map((version) => [version.id, version.filename]),
    );
    const answerIds = [...new Set(cites.flat().flatMap((one) => (typeof one.answer_id === "string" ? [one.answer_id] : [])))];
    const answers = new Map(
      (
        await selectInBatches<{ id: string; title: string | null; approved_at: string | null }>("client assistant cited answers", answerIds, (batch) =>
          db.from("client_answers").select("id, title, approved_at").eq("matter_id", access.data.matterId).in("id", batch),
        )
      ).map((answer) => [answer.id, answer]),
    );

    const conversations = rows.map((row, index): ClientDonnaConversation => {
      const citations: ClientDonnaCitation[] = [];
      for (const one of cites[index]) {
        if (typeof one.answer_id === "string") {
          const answer = answers.get(one.answer_id);
          citations.push({ kind: "answer", answer_id: one.answer_id, title: answer?.title ?? null, approved_at: answer?.approved_at ?? null });
        } else if (typeof one.document_id === "string" && typeof one.version_id === "string" && readableDocuments.has(one.document_id)) {
          citations.push({
            kind: "document",
            document_id: one.document_id,
            version_id: one.version_id,
            version_number: typeof one.version_number === "number" ? one.version_number : null,
            title: versions.get(one.version_id) ?? null,
          });
        }
      }
      const person =
        isClientAccountDoor(row.door)
          ? peopleById.get(accountPersons.get(row.client_account_id ?? "") ?? "")
          : row.sender_hash
            ? clientPeople.get(row.sender_hash)
            : undefined;
      return {
        id: row.id,
        seq: Number(row.seq),
        at: row.created_at,
        door: row.door,
        asker:
          row.door === "whatsapp" || isClientAccountDoor(row.door)
            ? { kind: "client_person", name: person?.name ?? null, role_title: person?.roleTitle ?? null }
            : { kind: "member", name: row.asked_by_user_id ? (members.get(row.asked_by_user_id) ?? null) : null, role_title: null },
        recorded_texts: row.recorded_texts === true,
        question: row.recorded_texts === true ? row.question_text : null,
        answer: row.recorded_texts === true ? row.answer_text : null,
        result: row.result,
        reason: row.reason,
        key_issue: row.key_issue,
        urgent: row.urgent === true,
        request_id: row.request_id,
        citations,
        delivery: deliveryOf(row, deliveries.get(row.id)),
      };
    });
    return ok({ retainer: true, conversations, next_before: nextBefore });
  } catch (error) {
    return internalFailure(error);
  }
}
