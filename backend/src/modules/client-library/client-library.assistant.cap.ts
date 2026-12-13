/**
 * The monthly cap of ANSWERS of the client's assistant, per retainer matter (docs/client-library.md, «Tope de respuestas de
 * Donna»). It is the assistant's OWN cap: an answer never counts toward the retainer's cap of requests, and an escalation (which
 * is a request) never counts toward this one.
 *
 * The cap is not a column that is rewritten: each change is one insert-only row (`client_assistant_cap_events`) naming who,
 * when and the value, and the cap in force is the matter's latest row. A matter with no row has the default below; 0 means the
 * assistant never answers (every question goes to the lawyer). The month is the calendar month of America/Mexico_City.
 *
 * The core (`answerClientQuestion`) enforces it before any model call through `reserveAnswer`, which asks the database function
 * `reserve_client_assistant_answer`: one atomic step that counts the month's answers plus the places still held by questions
 * in flight and takes a place, so a burst cannot pass the cap (see the migration 20261213_02).
 *
 * Who may change it: the same people who may authorize the client's people or turn the group switch on (an owner or editor
 * seat of the open retainer matter who is not in training, or an administrator member; a person in training never). It does
 * not change who can reach anything, so the route does not ask for the second factor; the server still authorizes every call
 * and each change is one insert-only row and one audit record.
 */

import type { ClientAssistantCap } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { authorizeLibrary } from "./client-library.access";
import { namesOf } from "./client-library.read";
import { isRecord, type ClientLibraryActor } from "./client-library.shared";

/** What a matter that never set a cap has: answers a month. */
export const DEFAULT_MONTHLY_ANSWER_CAP = 50;
export const MAX_MONTHLY_ANSWER_CAP = 2_000;
export const CLIENT_ASSISTANT_CAP_INVALID_CODE = "client_assistant_cap_invalid";
/** How long a place held by a question in flight counts if its result never arrives (the model times out at 60 s). */
export const ANSWER_HOLD_SECONDS = 300;
const TIME_ZONE = "America/Mexico_City";
const HISTORY_LIMIT = 50;

// ─── The month, in Mexico City ─────────────────────────────────────────────

const zoneParts = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

function partsAt(ms: number): { year: number; month: number; local: number } {
  const get: Record<string, number> = {};
  for (const part of zoneParts.formatToParts(new Date(ms))) if (part.type !== "literal") get[part.type] = Number(part.value);
  return { year: get.year!, month: get.month!, local: Date.UTC(get.year!, get.month! - 1, get.day!, get.hour!, get.minute!, get.second!) };
}

/** The instant at which the local calendar of Mexico City reads the first of `month` (1-12), midnight. */
function monthStartMs(year: number, month: number): number {
  const wall = Date.UTC(year, month - 1, 1);
  let guess = wall - (partsAt(wall).local - wall);
  guess = wall - (partsAt(guess).local - guess);
  return guess;
}

export type CapMonth = { start: Date; end: Date; label: string };

/** The calendar month of Mexico City that holds `now`: `[start, end)` and its `YYYY-MM` label. */
export function mexicoCityMonth(now: Date): CapMonth {
  const { year, month } = partsAt(now.getTime());
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return {
    start: new Date(monthStartMs(year, month)),
    end: new Date(monthStartMs(next.year, next.month)),
    label: `${year}-${String(month).padStart(2, "0")}`,
  };
}

// ─── The count ─────────────────────────────────────────────────────────────

export type AnswerPlace = { allowed: boolean; used: number; cap: number; reservationId: string | null };

type PlaceRow = { o_allowed: boolean; o_used: number; o_cap: number; o_reservation_id: string | null };

/**
 * Asks for a place for one answer. With `reserve` the place is taken in the same atomic step (the question that gets it must end
 * in a result row that names it); without it nothing is written (the panel, the lawyer's test). A failed call throws: a caller
 * that cannot tell must not ask the model.
 */
export async function reserveAnswer(
  db: Db,
  input: { matterId: string; door: string; now: Date; reserve: boolean },
): Promise<AnswerPlace> {
  const month = mexicoCityMonth(input.now);
  const { data, error } = await db.rpc("reserve_client_assistant_answer", {
    p_matter_id: input.matterId,
    p_door: input.door,
    p_month_start: month.start.toISOString(),
    p_month_end: month.end.toISOString(),
    p_now: input.now.toISOString(),
    p_default_cap: DEFAULT_MONTHLY_ANSWER_CAP,
    p_hold_seconds: ANSWER_HOLD_SECONDS,
    p_reserve: input.reserve,
  });
  const row = (Array.isArray(data) ? data[0] : data) as PlaceRow | null | undefined;
  if (error || !row || typeof row.o_allowed !== "boolean") throw new Error("Client assistant answer cap read failed", { cause: error });
  return { allowed: row.o_allowed, used: Number(row.o_used), cap: Number(row.o_cap), reservationId: row.o_reservation_id ?? null };
}

// ─── The record of changes ─────────────────────────────────────────────────

type CapRow = { monthly_cap: number; actor_user_id: string | null; created_at: string; seq: number };

async function capHistory(db: Db, matterId: string): Promise<CapRow[]> {
  const { data, error } = await db
    .from("client_assistant_cap_events")
    .select("monthly_cap, actor_user_id, created_at, seq")
    .eq("matter_id", matterId)
    .order("seq", { ascending: false })
    .limit(HISTORY_LIMIT);
  if (error) throw new Error("Client assistant cap read failed", { cause: error });
  return (data ?? []) as CapRow[];
}

async function viewOf(db: Db, matterId: string, canWrite: boolean, now: Date): Promise<ClientAssistantCap> {
  const [history, place] = await Promise.all([capHistory(db, matterId), reserveAnswer(db, { matterId, door: "whatsapp", now, reserve: false })]);
  const names = await namesOf(db, history.map((row) => row.actor_user_id));
  return {
    retainer: true,
    can_write: canWrite,
    monthly_cap: place.cap,
    is_default: history.length === 0,
    default_cap: DEFAULT_MONTHLY_ANSWER_CAP,
    month: mexicoCityMonth(now).label,
    used: place.used,
    history: history.map((row) => ({
      monthly_cap: row.monthly_cap,
      changed_at: row.created_at,
      changed_by: row.actor_user_id,
      changed_by_name: row.actor_user_id ? (names.get(row.actor_user_id) ?? null) : null,
    })),
  };
}

/** The cap of the matter bound to `actor.projectId`, with this month's count, for a member who may open the library. */
export async function getAnswerCap(db: Db, actor: ClientLibraryActor, now: Date = new Date()): Promise<ServiceResult<ClientAssistantCap>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: false });
    if (!access.ok) return access;
    if (!access.data.isRetainer)
      return ok({ retainer: false, can_write: false, monthly_cap: 0, is_default: true, default_cap: DEFAULT_MONTHLY_ANSWER_CAP, month: mexicoCityMonth(now).label, used: 0, history: [] });
    return ok(await viewOf(db, access.data.matterId, access.data.canWrite && !access.data.archived, now));
  } catch (error) {
    return internalFailure(error);
  }
}

/** Sets the cap: a whole number from 0 to 2000. One insert-only row and one audit record; the same value as now writes nothing. */
export async function setAnswerCap(
  db: Db,
  actor: ClientLibraryActor & { body: unknown },
  now: Date = new Date(),
): Promise<ServiceResult<ClientAssistantCap & { changed: boolean }>> {
  try {
    const access = await authorizeLibrary(db, actor, { write: true });
    if (!access.ok) return access;
    const value = isRecord(actor.body) ? actor.body.monthly_cap : undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_MONTHLY_ANSWER_CAP)
      return failure("validation", `monthly_cap must be a whole number from 0 to ${MAX_MONTHLY_ANSWER_CAP}.`, CLIENT_ASSISTANT_CAP_INVALID_CODE);
    const previous = (await capHistory(db, access.data.matterId))[0]?.monthly_cap ?? null;
    if ((previous ?? DEFAULT_MONTHLY_ANSWER_CAP) === value && previous !== null) return ok({ ...(await viewOf(db, access.data.matterId, true, now)), changed: false });
    const { error } = await db
      .from("client_assistant_cap_events")
      .insert({ matter_id: access.data.matterId, monthly_cap: value, actor_user_id: actor.userId });
    if (error) throw new Error("Client assistant cap write failed", { cause: error });
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: access.data.organizationId,
      action: "client_assistant.cap_changed",
      surface: "matter",
      projectId: access.data.projectId,
      detail: { matter_id: access.data.matterId, monthly_cap: value, previous_cap: previous },
    });
    return ok({ ...(await viewOf(db, access.data.matterId, true, now)), changed: true });
  } catch (error) {
    return internalFailure(error);
  }
}
