// «Hoy»: the pending alerts a lawyer is asked to look at, across the igualas of
// one firm where they are an ACTIVE member. Only «probablemente» and «tal vez»
// that are within the client's materias: the filtered ones stay in the folded
// list of their iguala. Each matter is read only through the same gate as its
// own screen (authorizeMatterMember).

import type { LawAlertToday, LawAlertTodayItem } from "@mike/contracts";
import { getOrgRole } from "../../lib/access";
import { queryFailureCause, selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember } from "../matters/matters.service";

/** The most pending alerts «Hoy» lists; more is said, never cut silently. */
export const LAW_ALERTS_TODAY_MAX = 100;

type MatterRow = { id: string; project_id: string; workspace_id: string; name: string | null; is_retainer: boolean; visibility: string };
type AlertRow = { id: string; notice_id: string; matter_id: string; classification: "probablemente" | "tal_vez" };
type NoticeRow = { id: string; title: string; published_at: string };

export async function getLawAlertsToday(
  db: Db,
  input: { userId: string; userEmail?: string | null; orgId: unknown },
): Promise<ServiceResult<LawAlertToday>> {
  const { orgId } = input;
  if (typeof orgId !== "string" || !isUuid(orgId)) return failure("not_found", "Not found");
  try {
    if (!(await getOrgRole(input.userId, orgId, db))) return failure("not_found", "Not found");
    const empty: LawAlertToday = { items: [], truncated: false };
    const memberships = await selectAllByKey<{ matter_id: string }>(
      "law-alerts memberships",
      () => db.from("matter_memberships").select("matter_id").eq("user_id", input.userId).eq("status", "active"),
      "matter_id",
    );
    const matterIds = [...new Set(memberships.map((row) => row.matter_id))];
    if (matterIds.length === 0) return ok(empty);

    const matters = await selectInBatches<MatterRow>("law-alerts matters", matterIds, (batch) =>
      db.from("matters").select("id, project_id, workspace_id, name, is_retainer, visibility").in("id", batch),
    );
    const retainers = matters.filter((row) => row.is_retainer === true && row.visibility === "private");
    const workspaces = await selectInBatches<{ id: string; organization_id: string }>(
      "law-alerts workspaces",
      [...new Set(retainers.map((row) => row.workspace_id))],
      (batch) => db.from("workspaces").select("id, organization_id").in("id", batch),
    );
    const inOrg = new Set(workspaces.filter((row) => row.organization_id === orgId).map((row) => row.id));
    const mine = new Map(retainers.filter((row) => inOrg.has(row.workspace_id)).map((row) => [row.id, row] as const));
    if (mine.size === 0) return ok(empty);

    const pending = await selectInBatches<AlertRow>("law-alerts pending", [...mine.keys()], (batch) =>
      db
        .from("law_alerts")
        .select("id, notice_id, matter_id, classification")
        .in("matter_id", batch)
        .eq("org_id", orgId)
        .eq("status", "pending")
        .eq("outside_materias", false)
        .in("classification", ["probablemente", "tal_vez"]),
    );
    if (pending.length === 0) return ok(empty);

    // A matter the caller can no longer open is simply not theirs to see.
    const allowed = new Set<string>();
    for (const matterId of new Set(pending.map((row) => row.matter_id))) {
      const matter = mine.get(matterId);
      if (!matter) continue;
      const access = await authorizeMatterMember(db, { userId: input.userId, userEmail: input.userEmail, projectId: matter.project_id, matterId });
      if (access.ok) {
        if (access.data.isRetainer) allowed.add(matterId);
      } else if (access.kind !== "not_found" && access.kind !== "forbidden") return access;
    }
    const visible = pending.filter((row) => allowed.has(row.matter_id));
    const notices = new Map(
      (
        await selectInBatches<NoticeRow>("law-alerts notices", visible.map((row) => row.notice_id), (batch) =>
          db.from("law_alert_notices").select("id, title, published_at").in("id", batch),
        )
      ).map((notice) => [notice.id, notice] as const),
    );
    const items: LawAlertTodayItem[] = [];
    for (const row of visible) {
      const notice = notices.get(row.notice_id);
      const matter = mine.get(row.matter_id);
      if (!notice || !matter) continue;
      items.push({
        id: row.id,
        project_id: matter.project_id,
        matter_id: matter.id,
        matter_name: matter.name,
        title: notice.title,
        published_at: notice.published_at,
        classification: row.classification,
      });
    }
    items.sort(
      (a, b) =>
        (a.classification === b.classification ? 0 : a.classification === "probablemente" ? -1 : 1) ||
        b.published_at.localeCompare(a.published_at) ||
        a.id.localeCompare(b.id),
    );
    return ok({ items: items.slice(0, LAW_ALERTS_TODAY_MAX), truncated: items.length > LAW_ALERTS_TODAY_MAX });
  } catch (error) {
    return internalFailure(queryFailureCause(error));
  }
}
