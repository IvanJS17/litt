// Why the database refused to put somebody in training (LT005): they carry an
// asunto, or they are the Responsable of the TEAM of an iguala without carrying
// it. The two are solved in different places of the interface, so the answer
// says which one applies (and, for the iguala, which one). The refusal itself is
// the database's; this only reads, to word it.

import { failure, internalFailure, type ServiceFailure } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";

export const TRAINEE_CARRIES_ASUNTO_CODE = "trainee_carries_asunto";
export const TRAINEE_OWNS_IGUALA_TEAM_CODE = "trainee_owns_iguala_team";

const CARRIES = failure(
    "conflict",
    "This person carries an asunto. Hand their asuntos to someone else first (Editar detalles > Quién lleva el asunto).",
    TRAINEE_CARRIES_ASUNTO_CODE,
);

/** The failure for LT005. A read failure while diagnosing falls back to the carrier wording. */
export async function carriesFailure(db: Db, orgId: string, userId: string): Promise<ServiceFailure> {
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
        const projects = await db.from("projects").select("name").eq("org_id", orgId).in("id", projectIds).order("name").limit(1);
        if (projects.error) return internalFailure(projects.error);
        const name = (projects.data ?? [])[0]?.name;
        if (typeof name !== "string") return CARRIES;
        return failure(
            "conflict",
            "This person is the Responsable of an iguala's team. Change the team's Responsable first (Editar detalles > Es iguala > Editar equipo).",
            TRAINEE_OWNS_IGUALA_TEAM_CODE,
            { iguala: name },
        );
    } catch (error) {
        return internalFailure(error);
    }
}
