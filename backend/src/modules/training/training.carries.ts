// Why the database refused to put somebody in training (LT005): they carry an
// asunto, or they are the Responsable of the TEAM of an iguala without carrying
// it. The two are solved in different places of the interface, so the answer
// says which one applies (and, for the iguala, which one). The refusal itself is
// the database's; this only reads, to word it. An iguala is a private matter
// (project_private_matter_denied), so the iguala's NAME is given to the actor
// (the mentor or owner/admin making the call) only if they can open it
// themselves — never to someone who is merely told a team they cannot see
// exists.

import { checkProjectAccess } from "../../lib/access";
import { failure, internalFailure, type ServiceFailure } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

export const TRAINEE_CARRIES_ASUNTO_CODE = "trainee_carries_asunto";
export const TRAINEE_OWNS_IGUALA_TEAM_CODE = "trainee_owns_iguala_team";

const CARRIES = failure(
    "conflict",
    "This person carries an asunto. Hand their asuntos to someone else first (Editar detalles > Quién lleva el asunto).",
    TRAINEE_CARRIES_ASUNTO_CODE,
);

/**
 * The failure for LT005. `actor` is whoever is making the call (a mentor in
 * assignPupil, or the pupil's current mentor in setStage): the iguala's name
 * only reaches the response when `actor` can open that project themselves.
 * A read failure while diagnosing is reported as an internal error (500),
 * never silently downgraded to this wording.
 */
export async function carriesFailure(
    db: Db,
    orgId: string,
    userId: string,
    actor: { actorId: string; actorEmail?: string | null },
): Promise<ServiceFailure> {
    try {
        const carried = await db
            .from("projects")
            .select("id")
            .eq("org_id", orgId)
            .eq("user_id", userId)
            .is("archived_at", null)
            .limit(1);
        if (carried.error) return internalFailure(carried.error);
        if ((carried.data ?? []).length > 0) return CARRIES;
        const seats = await db
            .from("matter_memberships")
            .select("matter_id")
            .eq("user_id", userId)
            .eq("role", "matter_owner")
            .eq("status", "active");
        if (seats.error) return internalFailure(seats.error);
        const matterIds = (seats.data ?? []).map((row: { matter_id: string }) => row.matter_id);
        if (matterIds.length === 0) return CARRIES;
        const matters = await db
            .from("matters")
            .select("project_id, is_retainer")
            .in("id", matterIds)
            .eq("is_retainer", true);
        if (matters.error) return internalFailure(matters.error);
        const projectIds = (matters.data ?? []).map((row: { project_id: string }) => row.project_id);
        if (projectIds.length === 0) return CARRIES;
        const projects = await db.from("projects").select("id, name").eq("org_id", orgId).in("id", projectIds).order("name").limit(1);
        if (projects.error) return internalFailure(projects.error);
        const project = (projects.data ?? [])[0] as { id: string; name: string } | undefined;
        if (!project || typeof project.name !== "string") return CARRIES;
        const access = await checkProjectAccess(project.id, actor.actorId, actor.actorEmail ?? null, db);
        return failure(
            "conflict",
            "This person is the Responsable of an iguala's team. Change the team's Responsable first (Editar detalles > Es iguala > Editar equipo).",
            TRAINEE_OWNS_IGUALA_TEAM_CODE,
            access.ok ? { iguala: project.name } : undefined,
        );
    } catch (error) {
        return internalFailure(error);
    }
}
