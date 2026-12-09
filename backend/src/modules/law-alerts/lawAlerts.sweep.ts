// The daily «Cambios de ley» sweep of one firm.
//
// Each iguala with the radar on is reviewed ONLY with the ContextLex MX
// connection of its titular (the person who turned it on). The sweep groups
// the firm's igualas by titular and asks ContextLex MX ONCE per titular, then
// shares the notices among that titular's igualas. A titular who is no longer
// a member, or is in training, is not asked at all: their igualas are paused
// (the status says «sin cuenta que lo revise»); nobody else's connection is
// borrowed. A fetch that fails is recorded as a failed sweep (law_alert_sweeps
// and law_alert_runs) and stores nothing: it is never read as «no changes».
//
// For each stored notice and each of the titular's igualas whose radar was on
// when it was published (published on or after the iguala's since_date; there
// is no backfill) one alert is made: its materia tag, whether it falls outside
// the client's materias (kept either way, never dropped) and Jev's closed
// answer. Alerts are created once (notice × iguala is unique), so a repeated
// sweep adds nothing. Nothing here sends a message to anyone.

import type { Db } from "../../lib/supabase";
import { addCalendarDays, mexicoCityDay } from "./lawAlerts.days";
import { fetchDofNotices } from "./lawAlerts.dofNotices";
import { classifyNotice, type Classify } from "./lawAlerts.classify";
import { coverageMateria, type MateriaLookup } from "./lawAlerts.materia";
import type { DofNotice } from "./lawAlerts.shared";
import { dbSweepStore, type EnabledSetting, type SweepStore } from "./lawAlerts.store";
import {
  SWEEP_MAX_JEV_CALLS,
  SWEEP_MAX_PAGES,
  SWEEP_PAGE_SIZE,
  type LawAlertMateria,
  type SweepFailureCode,
} from "./lawAlerts.sweepShared";

export type SweepDeps = {
  store?: SweepStore;
  fetchNotices?: typeof fetchDofNotices;
  lookupMateria?: MateriaLookup;
  classify?: Classify;
  now?: () => Date;
  /** The day recorded for this sweep (YYYY-MM-DD); default today in Mexico City. */
  day?: string;
};

export type TitularOutcome =
  | { userId: string; status: "ok"; matters: number; notices: number; alertsCreated: number }
  | { userId: string; status: "failed"; code: SweepFailureCode; matters: number }
  | { userId: string; status: "paused"; reason: "not_member" | "training"; matters: number };

export type SweepSummary = { orgId: string; day: string; titulars: TitularOutcome[] };

type Iguala = EnabledSetting & { profile: { giro: string; materias: readonly string[] } };

function groupByTitular(igualas: Iguala[]): Map<string, Iguala[]> {
  const groups = new Map<string, Iguala[]>();
  for (const iguala of igualas) groups.set(iguala.titularUserId, [...(groups.get(iguala.titularUserId) ?? []), iguala]);
  return groups;
}

/** Where this titular's query starts: the iguala's day, or a day before the last review (a day's overlap catches late notices; storage dedupes). */
export function sweepSince(sinceDates: readonly string[], lastOkDay: string | null): string {
  const earliest = [...sinceDates].sort()[0];
  if (!lastOkDay) return earliest;
  const overlap = addCalendarDays(lastOkDay, -1);
  return overlap > earliest ? overlap : earliest;
}

type Fetched = { ok: true; notices: DofNotice[]; pages: number } | { ok: false; code: SweepFailureCode; pages: number };

async function fetchAll(
  db: Db,
  orgId: string,
  userId: string,
  since: string,
  fetchNotices: typeof fetchDofNotices,
): Promise<Fetched> {
  const notices: DofNotice[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < SWEEP_MAX_PAGES; page += 1) {
    const result = await fetchNotices({ db, orgId, userId, since, limit: SWEEP_PAGE_SIZE, offset: page * SWEEP_PAGE_SIZE });
    if (!result.ok) return { ok: false, code: "not_recorded", pages: page };
    if (result.data.status === "failed") return { ok: false, code: result.data.code, pages: page + 1 };
    for (const notice of result.data.notices) {
      if (seen.has(notice.event_key)) continue;
      seen.add(notice.event_key);
      notices.push(notice);
    }
    if (!result.data.has_more) return { ok: true, notices, pages: page + 1 };
  }
  // More than the bound: never cut in silence.
  return { ok: false, code: "too_many_notices", pages: SWEEP_MAX_PAGES };
}

export async function runLawAlertSweep(db: Db, orgId: string, deps: SweepDeps = {}): Promise<SweepSummary> {
  const store = deps.store ?? dbSweepStore(db);
  const fetchNotices = deps.fetchNotices ?? fetchDofNotices;
  const lookupMateria = deps.lookupMateria ?? coverageMateria;
  const classify = deps.classify ?? classifyNotice;
  const now = deps.now ?? (() => new Date());
  const day = deps.day ?? mexicoCityDay(now());
  const summary: SweepSummary = { orgId, day, titulars: [] };

  const settings = await store.enabledSettings(orgId);
  if (settings.length === 0) return summary;
  const profiles = await store.profiles(settings.map((setting) => setting.matterId));
  // An iguala without giro and materias does not run: nothing is guessed about the client.
  const igualas: Iguala[] = [];
  for (const setting of settings) {
    const profile = profiles.get(setting.matterId) ?? null;
    if (profile) igualas.push({ ...setting, profile });
  }
  const groups = groupByTitular(igualas);
  const standing = await store.standing(orgId, [...groups.keys()]);
  const errors: unknown[] = [];
  // The bound on Jev is the firm's for the whole sweep, not each titular's.
  const jev = { left: SWEEP_MAX_JEV_CALLS };

  for (const [userId, mine] of groups) {
    const state = standing.get(userId) ?? "not_member";
    if (state !== "ok") {
      summary.titulars.push({ userId, status: "paused", reason: state, matters: mine.length });
      continue;
    }
    try {
      summary.titulars.push(await sweepTitular({ db, store, orgId, userId, mine, day, now, fetchNotices, lookupMateria, classify, jev }));
    } catch (error) {
      errors.push(error);
      // An error nobody expected still leaves a failed row, so the status says «sin revisar» and never keeps the last good review.
      try {
        await store.recordSweep({
          orgId, userId, sweepDay: day, startedAt: now(), querySince: sweepSince(mine.map((iguala) => iguala.sinceDate), null), pages: 0,
          noticesCount: 0, mattersCount: mine.length, failureCode: "internal",
        });
      } catch (recordError) {
        errors.push(recordError);
      }
    }
  }
  // The job runs again (the work is idempotent) rather than reading a failed read as «nothing new».
  if (errors.length > 0) throw new AggregateError(errors, "law alerts sweep failed for a titular");
  return summary;
}

async function sweepTitular(input: {
  db: Db;
  store: SweepStore;
  orgId: string;
  userId: string;
  mine: Iguala[];
  day: string;
  now: () => Date;
  fetchNotices: typeof fetchDofNotices;
  lookupMateria: MateriaLookup;
  classify: Classify;
  /** What is left of the firm's bound on Jev for this sweep. */
  jev: { left: number };
}): Promise<TitularOutcome> {
  const { db, store, orgId, userId, mine, day } = input;
  const startedAt = input.now();
  const since = sweepSince(
    mine.map((iguala) => iguala.sinceDate),
    await store.lastOkDay(orgId, userId),
  );
  // ONE fetch for the titular, with the titular's connection, shared by their igualas.
  const fetched = await fetchAll(db, orgId, userId, since, input.fetchNotices);
  if (!fetched.ok) {
    await store.recordSweep({
      orgId, userId, sweepDay: day, startedAt, querySince: since, pages: fetched.pages,
      noticesCount: 0, mattersCount: mine.length, failureCode: fetched.code,
    });
    return { userId, status: "failed", code: fetched.code, matters: mine.length };
  }

  const noticeIds = await store.storeNotices(orgId, fetched.notices);
  const existing = await store.existingPairs(orgId, [...noticeIds.values()], mine.map((iguala) => iguala.matterId));
  const materiaCache = new Map<string, LawAlertMateria | null>();
  let created = 0;

  for (const notice of fetched.notices) {
    const noticeId = noticeIds.get(notice.event_key);
    if (!noticeId) continue;
    // Only igualas whose radar was on when the notice came out, and that have no alert for it yet.
    const wanted = mine.filter((iguala) => notice.published_at >= iguala.sinceDate && !existing.has(`${noticeId}:${iguala.matterId}`));
    if (wanted.length === 0) continue;
    let materia: LawAlertMateria | null = null;
    if (notice.work) {
      if (!materiaCache.has(notice.work)) materiaCache.set(notice.work, await input.lookupMateria({ db, orgId, userId, notice }));
      materia = materiaCache.get(notice.work) ?? null;
    }
    for (const iguala of wanted) {
      // Outside the client's materias is a mark, never a reason to drop the notice.
      const outsideMaterias = materia !== null && !iguala.profile.materias.includes(materia);
      let classification: Awaited<ReturnType<Classify>> = "unclassified";
      if (input.jev.left > 0) {
        input.jev.left -= 1;
        classification = await input.classify(
          db,
          { userId, orgId, projectId: iguala.projectId, matterId: iguala.matterId },
          {
            title: notice.title,
            publishedAt: notice.published_at,
            lawName: notice.official_title,
            materia,
            giro: iguala.profile.giro,
            materias: iguala.profile.materias,
          },
        );
      }
      const result = await store.insertAlert({ orgId, noticeId, matterId: iguala.matterId, materia, outsideMaterias, classification });
      if (result === "created") created += 1;
    }
  }
  await store.recordSweep({
    orgId, userId, sweepDay: day, startedAt, querySince: since, pages: fetched.pages,
    noticesCount: fetched.notices.length, mattersCount: mine.length, failureCode: null,
  });
  return { userId, status: "ok", matters: mine.length, notices: fetched.notices.length, alertsCreated: created };
}
