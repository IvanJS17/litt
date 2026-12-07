// LiTT training, «Tu postura», D3-C (docs/training.md, "Review marks"): the one
// place that says whether a pasante's work is marked «revisión» where a turn
// runs. A mentor, owner or admin marks a matter, or a type of request, and the
// fixed default of a turn there becomes a review task (no position asked). The
// assistant, the matter chat, the tabular chat, the connected apps' chat tools
// and GET /training/stage all read it from here; nothing else decides it.
//
//   - a matter mark applies to every turn in that matter;
//   - a request-type mark applies in a matter where the pupil holds at least
//     one open request assigned to them and ALL of those are of marked types
//     (a chat belongs to a matter, not to a request, so «the pupil is working
//     on a marked type» is read from the requests they hold; when they also
//     hold an open request of an unmarked type, the turn keeps its default).
//
// A read failure throws: answering «not marked» would silently ask for a
// position the mentor chose not to ask for, and the other way round would
// skip one.

import type { Db } from "./supabase";

export type ReviewMark = {
    /** The mark's row; recorded with the turn (training_turn_kinds.scope_id). */
    id: string;
    scope: "project" | "request_type";
};

type MarkRow = { id: string; scope: string; project_id: string | null; request_type_id: string | null };

/** Live marks of one organization: a firm marks a handful, so one bounded read is enough. */
const MARKS_LIMIT = 1000;

export async function resolveReviewMark(
    db: Db,
    args: { orgId: string | null; projectId: string | null | undefined; userId: string },
): Promise<ReviewMark | null> {
    if (!args.orgId || !args.projectId) return null;
    const { data, error } = await db
        .from("training_review_marks")
        .select("id, scope, project_id, request_type_id")
        .eq("org_id", args.orgId)
        .is("removed_at", null)
        .limit(MARKS_LIMIT);
    if (error) throw error;
    const marks = Array.isArray(data) ? (data as MarkRow[]) : [];
    const onMatter = marks.find((mark) => mark.scope === "project" && mark.project_id === args.projectId);
    if (onMatter) return { id: onMatter.id, scope: "project" };
    const byType = new Map(
        marks.flatMap((mark) => (mark.scope === "request_type" && mark.request_type_id ? [[mark.request_type_id, mark.id] as const] : [])),
    );
    if (byType.size === 0) return null;
    const { data: matter, error: matterError } = await db.from("matters").select("id").eq("project_id", args.projectId).limit(1);
    if (matterError) throw matterError;
    const matterId = (Array.isArray(matter) ? (matter as { id: string }[]) : [])[0]?.id;
    if (!matterId) return null;
    const { data: held, error: heldError } = await db
        .from("matter_requests")
        .select("type_id")
        .eq("matter_id", matterId)
        .eq("assignee_user_id", args.userId)
        .is("closed_on", null)
        .limit(MARKS_LIMIT);
    if (heldError) throw heldError;
    const types = (Array.isArray(held) ? (held as { type_id: string }[]) : []).map((row) => row.type_id);
    if (types.length === 0 || !types.every((type) => byType.has(type))) return null;
    return { id: byType.get(types[0])!, scope: "request_type" };
}
