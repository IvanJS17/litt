// The sweep's reads and writes, behind one small interface so the sweep's rules
// can be tested with a memory store and this file against the real database.
// Every read that fails THROWS: a failed read is never "nothing there".

import { getOrgRole } from "../../lib/access";
import type { Db } from "../../lib/supabase";
import { listTrainingMemberIds } from "../../lib/training";
import type { DofNotice } from "./lawAlerts.shared";
import type { AlertClassification, ClientProfile, LawAlertMateria, SweepFailureCode } from "./lawAlerts.sweepShared";

export type EnabledSetting = { matterId: string; projectId: string | null; titularUserId: string; sinceDate: string };
/** Whether the titular may still run a review: a member of the firm and not in training. */
export type Standing = "ok" | "not_member" | "training";

export type SweepRecord = {
  orgId: string;
  userId: string;
  sweepDay: string;
  startedAt: Date;
  querySince: string;
  pages: number;
  noticesCount: number;
  mattersCount: number;
  failureCode: SweepFailureCode | null;
};

export type AlertInsert = {
  orgId: string;
  noticeId: string;
  matterId: string;
  materia: LawAlertMateria | null;
  outsideMaterias: boolean;
  classification: AlertClassification;
};

export interface SweepStore {
  enabledSettings(orgId: string): Promise<EnabledSetting[]>;
  /** The giro and materias the lawyer wrote; null for an iguala that has not got both. */
  profiles(matterIds: string[]): Promise<Map<string, ClientProfile | null>>;
  standing(orgId: string, userIds: string[]): Promise<Map<string, Standing>>;
  lastOkDay(orgId: string, userId: string): Promise<string | null>;
  recordSweep(record: SweepRecord): Promise<void>;
  /** Stores each notice once per firm; returns the id of every one by event key (new or already there). */
  storeNotices(orgId: string, notices: readonly DofNotice[]): Promise<Map<string, string>>;
  /** The `${noticeId}:${matterId}` pairs that already have an alert. */
  existingPairs(orgId: string, noticeIds: string[], matterIds: string[]): Promise<Set<string>>;
  insertAlert(alert: AlertInsert): Promise<"created" | "exists">;
}

const CHUNK = 100;
function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += CHUNK) out.push(items.slice(at, at + CHUNK));
  return out;
}

function must<T>(result: { data: T | null; error: unknown }, what: string): T {
  if (result.error) throw new Error(`law-alerts store: ${what} failed`, { cause: result.error });
  return (result.data ?? ([] as unknown)) as T;
}

export function dbSweepStore(db: Db): SweepStore {
  return {
    async enabledSettings(orgId) {
      const settings = must(
        await db
          .from("matter_law_alert_settings")
          .select("matter_id, titular_user_id, since_date")
          .eq("org_id", orgId)
          .eq("enabled", true)
          .limit(5000),
        "read settings",
      ) as unknown as { matter_id: string; titular_user_id: string; since_date: string }[];
      const projects = new Map<string, string | null>();
      for (const part of chunks(settings.map((row) => row.matter_id))) {
        const rows = must(await db.from("matters").select("id, project_id").in("id", part), "read matters") as unknown as {
          id: string;
          project_id: string | null;
        }[];
        for (const row of rows) projects.set(row.id, row.project_id);
      }
      return settings.map((row) => ({
        matterId: row.matter_id,
        projectId: projects.get(row.matter_id) ?? null,
        titularUserId: row.titular_user_id,
        sinceDate: row.since_date,
      }));
    },

    async profiles(matterIds) {
      const out = new Map<string, ClientProfile | null>(matterIds.map((id) => [id, null]));
      for (const part of chunks(matterIds)) {
        const rows = must(
          await db.from("matter_client_line_of_business").select("matter_id, giro, materias").in("matter_id", part),
          "read profiles",
        ) as unknown as { matter_id: string; giro: string | null; materias: string[] | null }[];
        for (const row of rows) {
          const materias = row.materias ?? [];
          out.set(row.matter_id, row.giro && row.giro.length > 0 && materias.length > 0 ? { giro: row.giro, materias } : null);
        }
      }
      return out;
    },

    async standing(orgId, userIds) {
      const out = new Map<string, Standing>();
      const training = await listTrainingMemberIds(db, orgId, userIds);
      for (const userId of userIds) {
        if ((await getOrgRole(userId, orgId, db)) === null) out.set(userId, "not_member");
        else out.set(userId, training.has(userId) ? "training" : "ok");
      }
      return out;
    },

    async lastOkDay(orgId, userId) {
      const rows = must(
        await db
          .from("law_alert_sweeps")
          .select("sweep_day")
          .eq("org_id", orgId)
          .eq("user_id", userId)
          .eq("outcome", "ok")
          .order("sweep_day", { ascending: false })
          .limit(1),
        "read last sweep",
      ) as unknown as { sweep_day: string }[];
      return rows[0]?.sweep_day ?? null;
    },

    async recordSweep(record) {
      const { error } = await db.from("law_alert_sweeps").insert({
        org_id: record.orgId,
        user_id: record.userId,
        sweep_day: record.sweepDay,
        started_at: record.startedAt.toISOString(),
        finished_at: new Date().toISOString(),
        query_since: record.querySince,
        pages: record.pages,
        notices_count: record.noticesCount,
        matters_count: record.mattersCount,
        outcome: record.failureCode ? "failed" : "ok",
        failure_code: record.failureCode,
      });
      if (error) throw new Error("law-alerts store: record sweep failed", { cause: error });
    },

    async storeNotices(orgId, notices) {
      const ids = new Map<string, string>();
      for (const part of chunks(notices)) {
        const { error } = await db.from("law_alert_notices").upsert(
          part.map((notice) => ({
            org_id: orgId,
            event_key: notice.event_key,
            title: notice.title,
            published_at: notice.published_at,
            effective_from: notice.effective_from,
            effective_rule: notice.effective_rule,
            work: notice.work,
            official_title: notice.official_title,
            notice_url: notice.notice_url,
            official: notice.official,
            status: notice.status,
          })),
          { onConflict: "org_id,event_key", ignoreDuplicates: true },
        );
        if (error) throw new Error("law-alerts store: store notices failed", { cause: error });
        const rows = must(
          await db
            .from("law_alert_notices")
            .select("id, event_key")
            .eq("org_id", orgId)
            .in(
              "event_key",
              part.map((notice) => notice.event_key),
            ),
          "read notices",
        ) as unknown as { id: string; event_key: string }[];
        for (const row of rows) ids.set(row.event_key, row.id);
      }
      return ids;
    },

    async existingPairs(orgId, noticeIds, matterIds) {
      const pairs = new Set<string>();
      for (const part of chunks(noticeIds)) {
        const rows = must(
          await db.from("law_alerts").select("notice_id, matter_id").eq("org_id", orgId).in("notice_id", part).in("matter_id", matterIds),
          "read alerts",
        ) as unknown as { notice_id: string; matter_id: string }[];
        for (const row of rows) pairs.add(`${row.notice_id}:${row.matter_id}`);
      }
      return pairs;
    },

    async insertAlert(alert) {
      const { error } = await db.from("law_alerts").insert({
        org_id: alert.orgId,
        notice_id: alert.noticeId,
        matter_id: alert.matterId,
        materia: alert.materia,
        outside_materias: alert.outsideMaterias,
        classification: alert.classification,
      });
      if (!error) return "created";
      if ((error as { code?: string }).code === "23505") return "exists";
      throw new Error("law-alerts store: insert alert failed", { cause: error });
    },
  };
}
