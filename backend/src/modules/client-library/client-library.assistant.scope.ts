/**
 * The matter the client's assistant works on: a private retainer matter of a firm. Shared by the assistant and by the
 * escalation, which both need the same answer and neither may import the other.
 */

import type { Db } from "../../lib/supabase";

export type AssistantScope = { matterId: string; orgId: string; archived: boolean };

/** The matter of a project when it is a private retainer matter (the only kind with a library), else null. */
export async function loadAssistantScope(db: Db, projectId: string): Promise<AssistantScope | null> {
  const { data, error } = await db
    .from("matters")
    .select("id, status, is_retainer, visibility, workspace_id")
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw new Error("Client assistant read failed", { cause: error });
  const matter = data as { id?: string; status?: string; is_retainer?: boolean; visibility?: string; workspace_id?: string } | null;
  if (!matter?.id || matter.is_retainer !== true || matter.visibility !== "private" || !matter.workspace_id) return null;
  const { data: workspace, error: workspaceError } = await db
    .from("workspaces")
    .select("organization_id")
    .eq("id", matter.workspace_id)
    .maybeSingle();
  if (workspaceError) throw new Error("Client assistant read failed", { cause: workspaceError });
  const orgId = (workspace as { organization_id?: string } | null)?.organization_id;
  if (!orgId) return null;
  return { matterId: matter.id, orgId, archived: matter.status === "archived" };
}
