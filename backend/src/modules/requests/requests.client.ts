/**
 * What the client of a retainer may know of its requests (docs/client-accounts.md, C7-5b; docs/matter-requests.md): the KIND, the DATE
 * it was received and a four-value STATE of each request that came in through a door of the client. Nothing else of a request leaves
 * here: not its title, the question, the reason it was handed over, urgency, who has it or their level, notes, rounds, documents,
 * playbooks or who created it. The columns read are the closed list below and the shape returned is built field by field, so a column
 * added to a request tomorrow reaches no client.
 *
 * Which requests are the client's: the ones that came in through a door of the client, told by structured data and never by text:
 *   - `origin = 'client_donna'`: a question the assistant handed to the lawyers (WhatsApp group or portal);
 *   - an `intake_key` that starts with `whatsapp:`: a request the assigned WhatsApp group made (the batch's key, W-3);
 *   - an `intake_key` that starts with `client_mcp:`: a draft the client sent to the lawyer through their own AI (C7-6).
 * Left out on purpose: the ones that came in by email (the sender may be anyone, with no structured link to an authorized person) and
 * the ones the firm made by hand.
 */

import type { ClientPortalRequest, ClientPortalRequestStatus, ClientPortalRequests } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

export const CLIENT_REQUESTS_PAGE_SIZE = 20;
export const CLIENT_REQUESTS_BAD_PAGE_CODE = "client_requests_bad_page";

/** The intake key of a request the assigned WhatsApp group made (whatsapp.batch.ts). */
const WHATSAPP_KEY_PREFIX = "whatsapp:";

/** The intake key of a draft the client sent through their own AI (`send_draft_to_lawyer`, C7-6; requests.intake.ts). */
export const CLIENT_MCP_KEY_PREFIX = "client_mcp:";

/** The doors of the client, told by structured data: an assistant escalation, the assigned WhatsApp group's batch, a draft sent through the client's own AI. */
const CLIENT_DOOR_FILTER = `origin.eq.client_donna,intake_key.like.${WHATSAPP_KEY_PREFIX}*,intake_key.like.${CLIENT_MCP_KEY_PREFIX}*`;

const COLUMNS = "id, type_id, status, received_on, closed_on";

type Row = { id: string; type_id: string; status: string; received_on: string; closed_on: string | null };
type TypeRow = { id: string; seed_key: ClientPortalRequest["type_seed_key"]; name: string | null };

/** The firm's six states, told to the client as four. An unknown state is the least that is true: the request is received. */
export function clientStatusOf(status: string): ClientPortalRequestStatus {
  switch (status) {
    case "in_review":
    case "with_client":
    case "with_counterparty":
      return "in_progress";
    case "closed":
      return "answered";
    case "cancelled":
      return "cancelled";
    default:
      return "received";
  }
}

const CURSOR = /^(\d{4}-\d{2}-\d{2})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** A calendar day that exists (`2026-99-99` and `2026-02-30` match the shape and are refused here, before the database sees them). */
function isRealDate(day: string): boolean {
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day);
}

/** The cursor of a page: the received date and id of the last request shown (it goes into a filter, so only this exact shape is accepted). */
function pageCursor(before: unknown): { ok: true; date: string; id: string } | { ok: true; date: null } | { ok: false } {
  if (before === undefined || before === null || before === "") return { ok: true, date: null };
  const match = typeof before === "string" ? CURSOR.exec(before) : null;
  return match && isRealDate(match[1]) ? { ok: true, date: match[1], id: match[2] } : { ok: false };
}

/** One page of the retainer's requests that came in through a door of the client, newest first, 20 at a time. */
export async function listClientDoorRequests(db: Db, input: { matterId: string; before?: unknown }): Promise<ServiceResult<ClientPortalRequests>> {
  try {
    const page = pageCursor(input.before);
    if (!page.ok) return failure("validation", "The page is not valid.", CLIENT_REQUESTS_BAD_PAGE_CODE);
    let query = db
      .from("matter_requests")
      .select(COLUMNS)
      .eq("matter_id", input.matterId)
      // Two lists ANDed: the doors of the client, and (when there is a cursor) the rows older than it.
      .or(CLIENT_DOOR_FILTER);
    if (page.date !== null) query = query.or(`received_on.lt.${page.date},and(received_on.eq.${page.date},id.lt.${page.id})`);
    const { data, error } = await query
      .order("received_on", { ascending: false })
      .order("id", { ascending: false })
      .limit(CLIENT_REQUESTS_PAGE_SIZE + 1);
    if (error) return internalFailure(error);
    const found = (data ?? []) as Row[];
    const rows = found.slice(0, CLIENT_REQUESTS_PAGE_SIZE);
    if (rows.length === 0) return ok({ requests: [], next_before: null });
    const last = rows[rows.length - 1];
    const nextBefore = found.length > CLIENT_REQUESTS_PAGE_SIZE ? `${last.received_on}.${last.id}` : null;

    const built = await clientRequestsOf(db, rows);
    if (!built.ok) return built;
    return ok({ requests: built.data, next_before: nextBefore });
  } catch (error) {
    return internalFailure(error);
  }
}

/** The closed list of what the client sees of each row, built field by field (a column added to a request tomorrow reaches no client). */
async function clientRequestsOf(db: Db, rows: Row[]): Promise<ServiceResult<ClientPortalRequest[]>> {
  const typeIds = [...new Set(rows.map((row) => row.type_id))];
  const types = await db.from("matter_request_types").select("id, seed_key, name").in("id", typeIds);
  if (types.error) return internalFailure(types.error);
  const typeById = new Map(((types.data ?? []) as TypeRow[]).map((one) => [one.id, one]));
  return ok(
    rows.map(
      (row): ClientPortalRequest => ({
        id: row.id,
        type_name: typeById.get(row.type_id)?.name ?? null,
        type_seed_key: typeById.get(row.type_id)?.seed_key ?? null,
        received_on: row.received_on,
        status: clientStatusOf(row.status),
        closed_on: row.closed_on ?? null,
      }),
    ),
  );
}

/** One request of the retainer that came in through a door of the client, as the client sees it; null when it is not one of those. */
export async function getClientDoorRequest(db: Db, input: { matterId: string; requestId: string }): Promise<ServiceResult<ClientPortalRequest | null>> {
  try {
    const { data, error } = await db
      .from("matter_requests")
      .select(COLUMNS)
      .eq("matter_id", input.matterId)
      .eq("id", input.requestId)
      .or(CLIENT_DOOR_FILTER)
      .limit(1);
    if (error) return internalFailure(error);
    const rows = (data ?? []) as Row[];
    if (rows.length === 0) return ok(null);
    const built = await clientRequestsOf(db, rows);
    return built.ok ? ok(built.data[0] ?? null) : built;
  } catch (error) {
    return internalFailure(error);
  }
}
