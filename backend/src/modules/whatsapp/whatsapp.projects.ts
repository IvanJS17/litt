// Which matters a group may be assigned to (docs/whatsapp.md, «Which matters a group can go to»).
//
// For a person a matter is a PROJECT: that is what the app creates and lists. A row in `matters`
// exists only for the few projects bound to a private team (a retainer, a succession), so the
// choice cannot start from `matters`. One rule, one function: the page lists what `eligibleProjects`
// returns and `assignGroup` accepts only what it returns.
//
// Eligible: a project of the firm, not archived, that the person may EDIT by the same verdict the rest
// of LiTT uses (`checkProjectAccess` + `can(role, "content.edit")`: the creator, an owner of the firm
// on a project open to the firm, a member it was shared with, an override). Over that, a project
// bound to a private matter also needs the person's active owner or editor seat in that matter, and
// the matter to be open. A retainer is NOT required: what a message becomes is decided when it is
// delivered (docs/whatsapp.md), not when the group is assigned.

import type { WhatsappProject } from "@mike/contracts";
import { checkProjectAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

const WRITE_ROLES = new Set(["matter_owner", "editor"]);
/** The most projects of one firm looked at, and how many are asked about at once. */
const MAX_PROJECTS = 1000;
const PARALLEL = 8;

type ProjectRow = { id: string; name: string };
type MatterRow = { id: string; project_id: string; status: string; visibility: string };

export async function eligibleProjects(db: Db, orgId: string, userId: string, userEmail: string | null = null): Promise<ServiceResult<WhatsappProject[]>> {
  try {
    const { data, error } = await db.from("projects").select("id, name").eq("org_id", orgId).is("archived_at", null).limit(MAX_PROJECTS);
    if (error) return internalFailure(error);
    const projects = (data ?? []) as unknown as ProjectRow[];
    if (projects.length === 0) return ok([]);

    // Projects bound to a matter (a private team): which seat has the person there?
    const matterOf = new Map<string, MatterRow>();
    for (let start = 0; start < projects.length; start += 200) {
      const { data: rows, error: matterError } = await db
        .from("matters")
        .select("id, project_id, status, visibility")
        .in("project_id", projects.slice(start, start + 200).map((project) => project.id));
      if (matterError) return internalFailure(matterError);
      for (const row of (rows ?? []) as unknown as MatterRow[]) matterOf.set(row.project_id, row);
    }
    const matterIds = [...matterOf.values()].map((row) => row.id);
    const seats = new Set<string>();
    for (let start = 0; start < matterIds.length; start += 200) {
      const { data: rows, error: seatError } = await db
        .from("matter_memberships")
        .select("matter_id, role")
        .eq("user_id", userId)
        .eq("status", "active")
        .in("matter_id", matterIds.slice(start, start + 200));
      if (seatError) return internalFailure(seatError);
      for (const row of (rows ?? []) as { matter_id: string; role: string }[]) if (WRITE_ROLES.has(row.role)) seats.add(row.matter_id);
    }

    const result: WhatsappProject[] = [];
    for (let start = 0; start < projects.length; start += PARALLEL) {
      const verdicts = await Promise.all(
        projects.slice(start, start + PARALLEL).map(async (project) => {
          const matter = matterOf.get(project.id);
          if (matter && (matter.status !== "open" || !seats.has(matter.id))) return null;
          const access = await checkProjectAccess(project.id, userId, userEmail, db);
          if (!access.ok || !can(access.projectRole, "content.edit")) return null;
          return { project_id: project.id, matter_id: matter?.id ?? null, name: project.name };
        }),
      );
      for (const verdict of verdicts) if (verdict) result.push(verdict);
    }
    result.sort((a, b) => a.name.localeCompare(b.name));
    return ok(result);
  } catch (error) {
    return internalFailure(error);
  }
}
