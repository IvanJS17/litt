/**
 * "Mis igualas": the private retainers of one organization where the caller is
 * the matter owner or an editor, each with the panel's figures of the last full
 * quarter and its observations (docs/retainer-panel.md). Nothing is read about a
 * matter the caller is not an active owner or editor of: the list starts from
 * the caller's own memberships, and each matter is then read through the very
 * gate of the panel, so a person in training gets the report's refusal and an
 * organization owner or admin without a membership gets an empty list, never a
 * way into a private matter. Computed on every read; nothing is stored.
 */

import type { MyRetainer, MyRetainers } from "@mike/contracts";
import { getOrgRole } from "../../lib/access";
import { queryFailureCause, selectAllByKey, selectInBatches } from "../../lib/batchedQuery";
import { mapWithConcurrency } from "../../lib/concurrency";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { getRetainerPanel } from "./retainer-report.panel.read";
import { REPORT_TIME_ZONE } from "./retainer-report.shared";

/** Retainers in the list; the rest are said to be left out. */
export const MAX_MY_RETAINERS = 50;

type MatterRow = { id: string; project_id: string; workspace_id: string; name: string | null; is_retainer: boolean; visibility: string };

export async function getMyRetainers(
  db: Db,
  input: { userId: string; userEmail?: string | null; orgId: unknown; now?: Date },
): Promise<ServiceResult<MyRetainers>> {
  const { orgId } = input;
  if (typeof orgId !== "string" || !isUuid(orgId)) return failure("not_found", "Not found");
  try {
    if (!(await getOrgRole(input.userId, orgId, db))) return failure("not_found", "Not found");
    const empty: MyRetainers = { time_zone: REPORT_TIME_ZONE, retainers: [], truncated: false };

    const memberships = await selectAllByKey<{ matter_id: string }>(
      "my retainers memberships",
      () =>
        db
          .from("matter_memberships")
          .select("matter_id")
          .eq("user_id", input.userId)
          .eq("status", "active")
          .in("role", ["matter_owner", "editor"]),
      "matter_id",
    );
    const matterIds = [...new Set(memberships.map((row) => row.matter_id))];
    if (matterIds.length === 0) return ok(empty);

    const matters = await selectInBatches<MatterRow>("my retainers matters", matterIds, (batch) =>
      db.from("matters").select("id, project_id, workspace_id, name, is_retainer, visibility").in("id", batch),
    );
    const retainers = matters.filter((row) => row.is_retainer === true && row.visibility === "private");
    const workspaces = await selectInBatches<{ id: string; organization_id: string }>(
      "my retainers workspaces",
      [...new Set(retainers.map((row) => row.workspace_id))],
      (batch) => db.from("workspaces").select("id, organization_id").in("id", batch),
    );
    const inOrg = new Set(workspaces.filter((row) => row.organization_id === orgId).map((row) => row.id));
    const candidates = retainers.filter((row) => inOrg.has(row.workspace_id)).sort((a, b) => a.id.localeCompare(b.id));
    const chosen = candidates.slice(0, MAX_MY_RETAINERS);

    const perMatter = await mapWithConcurrency(chosen, 3, async (matter): Promise<ServiceResult<MyRetainer | null>> => {
      const panel = await getRetainerPanel(db, {
        userId: input.userId,
        userEmail: input.userEmail,
        projectId: matter.project_id,
        matterId: matter.id,
        quarter: undefined,
        ...(input.now ? { now: input.now } : {}),
      });
      // A matter the caller can no longer open is simply not theirs to list.
      if (!panel.ok) return panel.kind === "not_found" ? ok(null) : panel;
      return ok({
        project_id: matter.project_id,
        matter_id: matter.id,
        name: matter.name,
        quarter: panel.data.selected.quarter,
        figures: panel.data.selected.figures,
        observations: panel.data.observations,
        upcoming_90_days: panel.data.watch.upcoming_90_days,
      });
    });
    const rows: MyRetainer[] = [];
    for (const result of perMatter) {
      if (!result.ok) return result;
      if (result.data) rows.push(result.data);
    }
    // Retainers with something to say come first, then by name.
    rows.sort(
      (a, b) =>
        Number(b.observations.length > 0) - Number(a.observations.length > 0) ||
        (a.name ?? "").localeCompare(b.name ?? "", "es") ||
        a.matter_id.localeCompare(b.matter_id),
    );
    return ok({ ...empty, retainers: rows, truncated: candidates.length > chosen.length });
  } catch (error) {
    return internalFailure(queryFailureCause(error));
  }
}
