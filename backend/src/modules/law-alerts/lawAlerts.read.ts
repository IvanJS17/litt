// What the screen of «Cambios de ley» reads for one iguala: the status, the
// alerts and the query the last review sent. A read on top of the N3 stores; it
// writes nothing and sends nothing. Access is the matter's (team members only,
// 404 outside); people in training read it too, and cannot decide.

import type { LawAlertItem, LawAlertMateria, LawAlertStats, LawAlertStatus, LawAlertSweepQuery, MatterLawAlerts, ProfilePerson } from "@mike/contracts";
import { getOrgRole } from "../../lib/access";
import { selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { CONTEXTLEX_SOURCE_ID, configuredLegalSources, isCanonicalSourceUrl, legalSourcesEnabledFor } from "../../lib/legalSources";
import { listUserMcpConnectors } from "../../lib/mcpConnectors";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isTrainingMember } from "../../lib/training";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { authorizeMatterMember } from "../matters/matters.service";
import { dbSweepStore } from "./lawAlerts.store";
import type { LawAlertActor } from "./lawAlerts.settings";
import { lawAlertStatusFor } from "./lawAlerts.status";
import type { AlertClassification } from "./lawAlerts.sweepShared";

/** The most alerts one screen holds; more is said, never cut silently. */
export const LAW_ALERTS_SCREEN_MAX = 500;

type AlertRow = {
  id: string;
  notice_id: string;
  materia: LawAlertMateria | null;
  outside_materias: boolean;
  classification: AlertClassification;
  status: "pending" | "accepted" | "dismissed";
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
};
type NoticeRow = {
  id: string;
  title: string;
  published_at: string;
  effective_from: string | null;
  effective_rule: string | null;
  work: string | null;
  notice_url: string | null;
  official: boolean;
};

const RANK: Record<AlertClassification, number> = { probablemente: 0, tal_vez: 1, unclassified: 2, no: 3 };

/** The alerts the lawyer is shown first (Jev did not say no, and the notice is within the client's materias). */
export const isFiltered = (alert: Pick<AlertRow, "classification" | "outside_materias">) =>
  alert.classification === "no" || alert.outside_materias;

function order(a: LawAlertItem, b: LawAlertItem): number {
  if ((a.status === "pending") !== (b.status === "pending")) return a.status === "pending" ? -1 : 1;
  if (a.status === "pending") {
    return RANK[a.classification] - RANK[b.classification] || b.published_at.localeCompare(a.published_at) || a.id.localeCompare(b.id);
  }
  return (b.decided_at ?? "").localeCompare(a.decided_at ?? "") || a.id.localeCompare(b.id);
}

async function namePeople(db: Db, ids: readonly (string | null)[]): Promise<ProfilePerson[]> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (unique.length === 0) return [];
  const profiles = await loadCreatorProfiles(db, unique.map((user_id) => ({ user_id })));
  return unique.map((user_id) => {
    const profile = profiles.get(user_id);
    return { user_id, name: profile?.display_name ?? profile?.email ?? null };
  });
}

/** Whether the caller can start a review today: the firm's switch, then their own ContextLex MX connection. */
async function connectionOf(db: Db, userId: string, orgId: string): Promise<NonNullable<MatterLawAlerts["connection"]>> {
  const source = configuredLegalSources().find((candidate) => candidate.id === CONTEXTLEX_SOURCE_ID);
  if (!source || !(await legalSourcesEnabledFor(db, userId, orgId))) return "switch_off";
  const connectors = await listUserMcpConnectors({ userId, orgId }, db, { includeTools: false });
  return connectors.some((connector) => connector.enabled && connector.oauthConnected && isCanonicalSourceUrl(connector.serverUrl, source.url))
    ? "connected"
    : "not_connected";
}

async function lastQuery(db: Db, orgId: string, titular: string | null): Promise<LawAlertSweepQuery | null> {
  if (!titular) return null;
  const { data, error } = await db
    .from("law_alert_sweeps")
    .select("query_since, finished_at")
    .eq("org_id", orgId)
    .eq("user_id", titular)
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) throw new Error("law-alerts read: sweeps failed", { cause: error });
  const row = ((data ?? []) as unknown as { query_since: string; finished_at: string }[])[0];
  return row ? { since: row.query_since, consulted_at: row.finished_at } : null;
}

const NO_STATS: LawAlertStats = { accepted: 0, dismissed: 0, pending: 0, filtered_out: 0, unclassified: 0 };

/** Counts of all the iguala's alerts (not only the listed ones), each in one bucket. Counts only: it decides nothing. */
export function tallyAlerts(rows: readonly Pick<AlertRow, "status" | "classification" | "outside_materias">[]): LawAlertStats {
  const stats = { ...NO_STATS };
  for (const row of rows) {
    if (row.status === "accepted") stats.accepted += 1;
    else if (row.status === "dismissed") stats.dismissed += 1;
    else if (isFiltered(row)) stats.filtered_out += 1;
    else if (row.classification === "unclassified") stats.unclassified += 1;
    else stats.pending += 1;
  }
  return stats;
}

async function alertStats(db: Db, matterId: string): Promise<LawAlertStats> {
  // Keyset-paged on the primary key: the total is exact whatever the gateway's max_rows.
  const rows = await selectAllByKey<Pick<AlertRow, "id" | "status" | "classification" | "outside_materias">>("law-alerts stats", () =>
    db.from("law_alerts").select("id, status, classification, outside_materias").eq("matter_id", matterId),
  );
  return tallyAlerts(rows);
}

/** What a matter that is not an iguala shows: nothing is read for it. */
const offStatus = (matterId: string): LawAlertStatus => ({
  matter_id: matterId, state: "off", titular_user_id: null, enabled_at: null, since_date: null,
  last_ok_day: null, unreviewed_since: null, last_failure: null, paused_reason: null,
});

export async function getMatterLawAlerts(db: Db, actor: LawAlertActor): Promise<ServiceResult<MatterLawAlerts>> {
  try {
    const access = await authorizeMatterMember(db, actor);
    if (!access.ok) return access;
    const { matterId, organizationId, role, isRetainer } = access.data;
    const trainee = await isTrainingMember(db, actor.userId, organizationId);
    const orgRole = await getOrgRole(actor.userId, organizationId, db);
    const base = {
      retainer: isRetainer,
      can_write: isRetainer && access.data.canWrite && !trainee,
      in_training: trainee,
      profile_ready: isRetainer && (await dbSweepStore(db).profiles([matterId])).get(matterId) != null,
      can_switch: isRetainer && !trainee && (role === "matter_owner" || orgRole === "owner" || orgRole === "admin"),
    };
    if (!isRetainer) {
      return ok({ ...base, status: offStatus(matterId), titular_name: null, connection: null, last_query: null, people: [], alerts: [], filtered: [], stats: NO_STATS, truncated: false });
    }

    const status = await lawAlertStatusFor(db, matterId);
    const { data, error } = await db
      .from("law_alerts")
      .select("id, notice_id, materia, outside_materias, classification, status, decision_reason, decided_by, decided_at")
      .eq("matter_id", matterId)
      .order("created_at", { ascending: false })
      .limit(LAW_ALERTS_SCREEN_MAX + 1);
    if (error) throw new Error("law-alerts read: alerts failed", { cause: error });
    const all = (data ?? []) as unknown as AlertRow[];
    const rows = all.slice(0, LAW_ALERTS_SCREEN_MAX);
    const notices = new Map(
      (
        await selectInBatches<NoticeRow>("law-alerts notices", rows.map((row) => row.notice_id), (batch) =>
          db.from("law_alert_notices").select("id, title, published_at, effective_from, effective_rule, work, notice_url, official").in("id", batch),
        )
      ).map((notice) => [notice.id, notice] as const),
    );
    const items: { item: LawAlertItem; filtered: boolean }[] = [];
    for (const row of rows) {
      const notice = notices.get(row.notice_id);
      if (!notice) continue;
      items.push({
        filtered: isFiltered(row),
        item: {
          id: row.id,
          title: notice.title,
          published_at: notice.published_at,
          effective_from: notice.effective_from,
          effective_rule: notice.effective_rule,
          work: notice.work,
          // A link is shown as official only when the notice is: the database ties the two together.
          notice_url: notice.official ? notice.notice_url : null,
          official: notice.official === true && notice.notice_url !== null,
          materia: row.materia,
          outside_materias: row.outside_materias,
          classification: row.classification,
          status: row.status,
          decision_reason: row.decision_reason,
          decided_by: row.decided_by,
          decided_at: row.decided_at,
        },
      });
    }
    const people = await namePeople(db, [status.titular_user_id, ...items.map(({ item }) => item.decided_by)]);
    return ok({
      ...base,
      status,
      titular_name: people.find((person) => person.user_id === status.titular_user_id)?.name ?? null,
      connection: base.can_switch ? await connectionOf(db, actor.userId, organizationId) : null,
      last_query: await lastQuery(db, organizationId, status.titular_user_id),
      people,
      // Status first, then the filter: a reviewed alert stays with the decided ones (still marked outside the
      // materias if it is), and the folder holds only what is still undecided: the same partition as the counts.
      alerts: items.filter((entry) => !entry.filtered || entry.item.status !== "pending").map((entry) => entry.item).sort(order),
      filtered: items.filter((entry) => entry.filtered && entry.item.status === "pending").map((entry) => entry.item).sort(order),
      stats: await alertStats(db, matterId),
      truncated: all.length > LAW_ALERTS_SCREEN_MAX,
    });
  } catch (error) {
    return internalFailure(error);
  }
}
