// LiTT training, «Tu postura», D3-C (docs/training.md, "Review marks"): who marks
// a matter or a type of request «revisión», and the list the settings read.
//
//   GET /orgs/:orgId/training/review-marks
//   PUT /orgs/:orgId/training/review-marks/projects/:projectId      { marked }
//   PUT /orgs/:orgId/training/review-marks/request-types/:typeId    { marked }
//
// Only a mentor, an owner or an admin of the organization marks; a pasante never
// does (403, nothing written), and neither does a person who is somebody's
// pupil, whatever else they are. The server writes the row and the audit row;
// what the mark does to a turn is lib/trainingReviewMarks.ts, in one place.
// The second factor is not asked: the mark changes who is asked for what in one
// matter, never who can reach it or who mentors whom (AGENTS rule 1), like a
// pupil's level, which only eases what a turn asks of them.

import { getOrgRole, isOrgAdmin, loadOpenableProjects } from "../../lib/access";
import { recordAudit } from "../../lib/audit";
import { isPersonalOrg } from "../../lib/personalOrgs";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";

export const REVIEW_MARK_FORBIDDEN_CODE = "training_review_mark_forbidden";
export const REVIEW_MARK_INVALID_CODE = "training_review_mark_invalid";
const NOT_FOUND = "Not found";
const UNIQUE_VIOLATION = "23505";

type Actor = { actorId: string; actorEmail?: string | null; orgId: unknown };

export type ReviewMarkList = { project_ids: string[]; request_type_ids: string[] };

/** The caller, when they may mark: an owner, an admin or a mentor of this team organization who is nobody's pupil. */
async function markerGate(db: Db, actor: Actor): Promise<ServiceResult<{ orgId: string }>> {
    if (typeof actor.orgId !== "string" || !isUuid(actor.orgId)) return failure("not_found", NOT_FOUND);
    const orgId = actor.orgId;
    try {
        if (await isPersonalOrg(db, orgId)) return failure("not_found", NOT_FOUND);
        const role = await getOrgRole(actor.actorId, orgId, db);
        if (!role) return failure("not_found", NOT_FOUND);
        const [mentor, pupil] = await Promise.all([
            db.from("training_mentors").select("user_id").eq("org_id", orgId).eq("user_id", actor.actorId).maybeSingle(),
            db.from("training_pupils").select("trainee_user_id").eq("org_id", orgId).eq("trainee_user_id", actor.actorId).maybeSingle(),
        ]);
        if (mentor.error) return internalFailure(mentor.error);
        if (pupil.error) return internalFailure(pupil.error);
        if (pupil.data || !(isOrgAdmin(role) || mentor.data))
            return failure("forbidden", "Solo una persona mentora, una persona dueña o una persona administradora marca el trabajo como revisión.", REVIEW_MARK_FORBIDDEN_CODE);
        return ok({ orgId });
    } catch (error) {
        return internalFailure(error);
    }
}

export async function listReviewMarks(db: Db, actor: Actor): Promise<ServiceResult<ReviewMarkList>> {
    const gate = await markerGate(db, actor);
    if (!gate.ok) return gate;
    const { data, error } = await db
        .from("training_review_marks")
        .select("scope, project_id, request_type_id")
        .eq("org_id", gate.data.orgId)
        .is("removed_at", null);
    if (error) return internalFailure(error);
    const rows = (data ?? []) as { scope: string; project_id: string | null; request_type_id: string | null }[];
    return ok({
        project_ids: rows.flatMap((row) => (row.scope === "project" && row.project_id ? [row.project_id] : [])),
        request_type_ids: rows.flatMap((row) => (row.scope === "request_type" && row.request_type_id ? [row.request_type_id] : [])),
    });
}

function readMarked(body: unknown): boolean | null {
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1) return null;
    const marked = (body as { marked?: unknown }).marked;
    return typeof marked === "boolean" ? marked : null;
}

/** PUT …/review-marks/projects/:projectId and …/request-types/:typeId. Idempotent; the audit row is written only when something changed. */
export async function setReviewMark(
    db: Db,
    actor: Actor & { scope: "project" | "request_type"; targetId: unknown; body: unknown },
): Promise<ServiceResult<{ marked: boolean }>> {
    const gate = await markerGate(db, actor);
    if (!gate.ok) return gate;
    const { orgId } = gate.data;
    const marked = readMarked(actor.body);
    if (marked === null) return failure("validation", "Indica si el trabajo se marca como revisión (marked: true o false).", REVIEW_MARK_INVALID_CODE);
    if (typeof actor.targetId !== "string" || !isUuid(actor.targetId)) return failure("not_found", NOT_FOUND);
    const targetId = actor.targetId;
    try {
        if (actor.scope === "project") {
            // A matter of this organization that the person can open: asking about another reveals nothing.
            const opened = await loadOpenableProjects(db, actor.actorId, actor.actorEmail, [targetId]);
            if (opened.get(targetId)?.orgId !== orgId) return failure("not_found", NOT_FOUND);
        } else {
            const { data, error } = await db.from("matter_request_types").select("id").eq("id", targetId).eq("organization_id", orgId).maybeSingle();
            if (error) return internalFailure(error);
            if (!data) return failure("not_found", NOT_FOUND);
        }
    } catch (error) {
        return internalFailure(error);
    }
    const column = actor.scope === "project" ? "project_id" : "request_type_id";
    const { data: live, error: readError } = await db
        .from("training_review_marks")
        .select("id")
        .eq("org_id", orgId)
        .eq(column, targetId)
        .is("removed_at", null)
        .maybeSingle();
    if (readError) return internalFailure(readError);
    if (!!live === marked) return ok({ marked });
    if (marked) {
        const { error } = await db.from("training_review_marks").insert({ org_id: orgId, scope: actor.scope, [column]: targetId, marked_by: actor.actorId });
        // Two people marking at once: the second finds it marked, which is what they asked for.
        if (error && (error as { code?: string }).code !== UNIQUE_VIOLATION) return internalFailure(error);
    } else {
        const { error } = await db
            .from("training_review_marks")
            .update({ removed_at: new Date().toISOString(), removed_by: actor.actorId })
            .eq("org_id", orgId)
            .eq(column, targetId)
            .is("removed_at", null);
        if (error) return internalFailure(error);
    }
    await recordAudit(db, {
        userId: actor.actorId,
        userEmail: actor.actorEmail ?? null,
        orgId,
        action: marked ? "training.review_mark_set" : "training.review_mark_removed",
        surface: "organization",
        detail: { org_id: orgId, scope: actor.scope, [column]: targetId },
    });
    return ok({ marked });
}
