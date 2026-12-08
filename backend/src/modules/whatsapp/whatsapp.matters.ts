// Which matters a group may be assigned to (docs/whatsapp.md, «Which matters a group can go to»).
//
// One rule, one function: the page lists exactly what `assignGroup` accepts, because both ask
// `eligibleMatters`. A group may go to any open matter of the firm the person belongs to as owner
// or editor of that matter (the same seat `authorizeMatterMember` asks of every write in a matter:
// a private matter exists only for its team, and a public one still needs a seat to change what it
// holds). A viewer, a stranger to a private matter, a closed or archived matter, and any matter of
// another firm are not offered and not accepted. Being a retainer is NOT required: what a message
// becomes is decided when it is delivered (docs/whatsapp.md), not when the group is assigned.

import type { EmailIntakeMatter } from "@mike/contracts";
import { internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

const WRITE_ROLES = ["matter_owner", "editor"];
const CHUNK = 200;

type MatterRow = { id: string; name: string; project_id: string; workspace_id: string };

export async function eligibleMatters(db: Db, orgId: string, userId: string): Promise<ServiceResult<EmailIntakeMatter[]>> {
  try {
    const { data: memberships, error } = await db
      .from("matter_memberships")
      .select("matter_id")
      .eq("user_id", userId)
      .eq("status", "active")
      .in("role", WRITE_ROLES)
      .limit(5000);
    if (error) return internalFailure(error);
    const ids = ((memberships ?? []) as { matter_id: string }[]).map((row) => row.matter_id);
    const matters: EmailIntakeMatter[] = [];
    for (let start = 0; start < ids.length; start += CHUNK) {
      const { data, error: matterError } = await db
        .from("matters")
        .select("id, name, project_id, workspace_id")
        .in("id", ids.slice(start, start + CHUNK))
        .eq("status", "open")
        .not("project_id", "is", null);
      if (matterError) return internalFailure(matterError);
      const rows = (data ?? []) as unknown as MatterRow[];
      if (rows.length === 0) continue;
      const { data: spaces, error: spaceError } = await db
        .from("workspaces")
        .select("id")
        .in("id", [...new Set(rows.map((row) => row.workspace_id))])
        .eq("organization_id", orgId);
      if (spaceError) return internalFailure(spaceError);
      const ofFirm = new Set(((spaces ?? []) as { id: string }[]).map((space) => space.id));
      const inFirm = rows.filter((row) => ofFirm.has(row.workspace_id));
      if (inFirm.length === 0) continue;
      // An archived project is gone for everyone, whatever the seat.
      const { data: live, error: projectError } = await db
        .from("projects")
        .select("id")
        .in("id", inFirm.map((row) => row.project_id))
        .is("archived_at", null);
      if (projectError) return internalFailure(projectError);
      const open = new Set(((live ?? []) as { id: string }[]).map((project) => project.id));
      for (const row of inFirm) if (open.has(row.project_id)) matters.push({ matter_id: row.id, project_id: row.project_id, name: row.name });
    }
    matters.sort((a, b) => a.name.localeCompare(b.name));
    return ok(matters);
  } catch (error) {
    return internalFailure(error);
  }
}
