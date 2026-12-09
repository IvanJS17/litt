// LiTT training (docs/training.md): which stage a person is in when they work
// in a given place, and what that asks of a chat turn.
//
// A stage (`pasante` or `junior`) belongs to a person, an organization and a
// practice area; a stage with no practice area covers all of them. Without
// a stage the person is a lawyer and nothing here changes their experience.
// The rows are written by modules/training; this file only reads them, so
// every surface that needs the effective stage resolves it the same way.

import type { TrainingStage } from "@mike/contracts";
import { AppError } from "./appError";
import type { Db } from "./supabase";

export type { TrainingStage };

export const TRAINING_STAGES: readonly TrainingStage[] = ["pasante", "junior"];

/** The shortest attempt a pasante may send, after trimming. */
export const TRAINING_ATTEMPT_MIN_CHARS = 60;
/** The longest attempt kept in a note (matches the column check). */
export const TRAINING_ATTEMPT_MAX_CHARS = 4000;
/** The longest practice-area label (matches the column check). */
export const TRAINING_PRACTICE_MAX_CHARS = 200;

export const TRAINING_ATTEMPT_REQUIRED_CODE = "training_attempt_required";

export function isTrainingStage(value: unknown): value is TrainingStage {
    return value === "pasante" || value === "junior";
}

/**
 * A practice area as stored and compared, and the only place it is
 * normalized: every run of whitespace (spaces, tabs, line breaks, NBSP, any
 * Unicode space) becomes one space, the ends are trimmed and the text is
 * lowercased; accents stay as typed. The result is also a fixed point of
 * SQL's lower(btrim(...)), which the column check requires. Blank or
 * non-string input gives null.
 */
export function normalizePractice(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const normalized = value.replace(/[\s\u00a0\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/gu, " ").trim().toLowerCase();
    return normalized ? normalized : null;
}

/**
 * Whether a practice label, as typed, may be stored: no control characters
 * (whitespace such as a tab is normalized away instead), and no
 * character whose lowercase form is more than one character (e.g. "İ"),
 * where JS and PostgreSQL lowercase differently.
 */
export function isStorablePractice(value: string): boolean {
    for (const char of value) {
        if (/\p{Cc}/u.test(char) && !/\s/u.test(char)) return false;
        if ([...char.toLowerCase()].length !== 1) return false;
    }
    return true;
}

export type TrainingStageRow = { practice: string | null; stage: string };

/**
 * The stage row that applies to a practice area: the exact practice area
 * first, then the stage that covers every practice area, otherwise none.
 */
function pickEffectiveRow<Row extends TrainingStageRow>(rows: readonly Row[], practice: string | null): Row | null {
    const wanted = normalizePractice(practice);
    if (wanted) {
        const exact = rows.find((row) => normalizePractice(row.practice) === wanted);
        if (exact && isTrainingStage(exact.stage)) return exact;
    }
    const general = rows.find((row) => row.practice === null);
    return general && isTrainingStage(general.stage) ? general : null;
}

/**
 * The effective stage for a practice area: the exact practice area first,
 * then the stage that covers every practice area, otherwise none.
 */
export function pickEffectiveStage(
    rows: readonly TrainingStageRow[],
    practice: string | null,
): TrainingStage | null {
    return (pickEffectiveRow(rows, practice)?.stage as TrainingStage | undefined) ?? null;
}

/**
 * Where a turn happens. `orgId` null is the personal space, where nobody has
 * a stage. (Word has no organization or project: see resolveWordTrainingStage.)
 */
/**
 * The people of an organization who are in training: THE one definition,
 * mirrored in SQL by public.matter_member_in_training. Someone is in training
 * when they hold a stage (any practice area) OR have a mentor assigned
 * (training_pupils), stage or not. They are never offered, and never
 * accepted, as the one who carries an asunto or as a mentor, and they do not
 * write the firm's content. `userIds` narrows the question. A read failure
 * throws, so a failed read never reads as "not in training".
 */
export async function listTrainingMemberIds(db: Db, orgId: string, userIds?: string[]): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const table of ["training_stages", "training_pupils"] as const) {
        let query = db.from(table).select("trainee_user_id").eq("org_id", orgId);
        if (userIds) query = query.in("trainee_user_id", userIds);
        const { data, error } = await query;
        if (error) throw readFailure(error);
        for (const row of (data ?? []) as { trainee_user_id: string }[]) ids.add(row.trainee_user_id);
    }
    return ids;
}

/**
 * The same definition on the other axis: of `orgIds`, the organizations in
 * which this person is in training (a stage or a mentor assigned). A read
 * failure throws, so the caller fails closed.
 */
export async function listTrainingOrgIds(db: Db, userId: string, orgIds: string[]): Promise<Set<string>> {
    const ids = new Set<string>();
    if (orgIds.length === 0) return ids;
    for (const table of ["training_stages", "training_pupils"] as const) {
        const { data, error } = await db.from(table).select("org_id").eq("trainee_user_id", userId).in("org_id", orgIds);
        if (error) throw readFailure(error);
        for (const row of (data ?? []) as { org_id: string }[]) ids.add(row.org_id);
    }
    return ids;
}

/** Whether one person is in training in the organization (see listTrainingMemberIds). */
export async function isTrainingMember(db: Db, userId: string, orgId: string): Promise<boolean> {
    return (await listTrainingMemberIds(db, orgId, [userId])).has(userId);
}

export type TrainingScope = { orgId: string | null; projectId?: string | null };

/**
 * The one resolver of a person's effective stage in an organization and,
 * optionally, a project. A read failure throws: answering "no stage" would let
 * a pasante's turn skip what it requires.
 */
export async function resolveTrainingStage(
    db: Db,
    userId: string,
    scope: TrainingScope,
): Promise<TrainingStage | null> {
    if (!scope.orgId) return null;
    const { data, error } = await db
        .from("training_stages")
        .select("practice, stage")
        .eq("org_id", scope.orgId)
        .eq("trainee_user_id", userId);
    if (error) throw readFailure(error);
    const rows = (data ?? []) as TrainingStageRow[];
    if (rows.length === 0) return null;
    const practice = scope.projectId
        ? await projectPractice(db, scope.projectId)
        : null;
    return pickEffectiveStage(rows, practice);
}

/**
 * A pasante's level (1 or 2) where a turn would run: the level of the very row
 * that gives the effective stage, so the practice area of the project decides
 * it as it decides the stage. Anybody who is not a pasante, and a level the
 * column should not hold, read as 1. A read failure throws, as the stage's.
 */
export async function resolveTrainingLevel(
    db: Db,
    userId: string,
    scope: TrainingScope,
): Promise<1 | 2> {
    if (!scope.orgId) return 1;
    const { data, error } = await db
        .from("training_stages")
        .select("practice, stage, level")
        .eq("org_id", scope.orgId)
        .eq("trainee_user_id", userId);
    if (error) throw readFailure(error);
    const rows = Array.isArray(data) ? (data as (TrainingStageRow & { level?: unknown })[]) : [];
    if (rows.length === 0) return 1;
    const practice = scope.projectId ? await projectPractice(db, scope.projectId) : null;
    const row = pickEffectiveRow(rows, practice);
    return row?.stage === "pasante" && row.level === 2 ? 2 : 1;
}

export type WordTrainingStage = { stage: TrainingStage | null; orgId: string | null };

/**
 * The stage that applies to a Word turn. A Word chat has no project or
 * practice area, so only the stage that covers every practice area
 * (`practice` null) can apply, and the person may hold one in several
 * organizations: the most junior wins (`pasante` before `junior`), so Word is
 * no shortcut around the requirement. Deleted organizations do not count.
 * `orgId` is the organization whose stage was applied; a note about the turn
 * belongs to it. Ties between organizations go to the lowest org id, so the
 * answer is stable. A read failure throws, as in resolveTrainingStage.
 */
export async function resolveWordTrainingStage(
    db: Db,
    userId: string,
): Promise<WordTrainingStage> {
    const { data, error } = await db
        .from("training_stages")
        .select("org_id, stage")
        .eq("trainee_user_id", userId)
        .is("practice", null);
    if (error) throw readFailure(error);
    const rows = (data ?? []) as { org_id: string; stage: string }[];
    if (rows.length === 0) return { stage: null, orgId: null };
    const { data: orgs, error: orgError } = await db
        .from("organizations")
        .select("id")
        .in("id", rows.map((row) => row.org_id))
        .eq("kind", "team")
        .is("deleted_at", null);
    if (orgError) throw readFailure(orgError);
    const active = new Set(((orgs ?? []) as { id: string }[]).map((org) => org.id));
    const live = rows
        .filter((row) => active.has(row.org_id) && isTrainingStage(row.stage))
        .sort((a, b) => (a.org_id < b.org_id ? -1 : a.org_id > b.org_id ? 1 : 0));
    const pick =
        live.find((row) => row.stage === "pasante") ??
        live.find((row) => row.stage === "junior");
    return pick
        ? { stage: pick.stage as TrainingStage, orgId: pick.org_id }
        : { stage: null, orgId: null };
}

/** The project's practice area, or failing that its linked matter's. */
export async function projectPractice(db: Db, projectId: string): Promise<string | null> {
    const { data: project, error } = await db
        .from("projects")
        .select("practice")
        .eq("id", projectId)
        .maybeSingle();
    if (error) throw readFailure(error);
    const own = normalizePractice((project as { practice?: unknown } | null)?.practice);
    if (own) return own;
    const { data: matter, error: matterError } = await db
        .from("matters")
        .select("practice")
        .eq("project_id", projectId)
        .maybeSingle();
    if (matterError) throw readFailure(matterError);
    return normalizePractice((matter as { practice?: unknown } | null)?.practice);
}

function readFailure(cause: unknown): AppError {
    return new AppError("db.query_failed", "Failed to read the training stage", { cause });
}

export const TRAINING_ATTEMPT_TOO_LONG_DETAIL = `Tu postura es demasiado larga (máximo ${TRAINING_ATTEMPT_MAX_CHARS} caracteres).`;

export type TrainingTurnCheck =
    | { ok: true; attempt: string | null }
    | { ok: false; status: 400; code: typeof TRAINING_ATTEMPT_REQUIRED_CODE; detail: string };

/**
 * What a user turn needs given the author's effective stage. A pasante's
 * turn carries their own attempt first; anybody else's `attempt` is ignored.
 * Length counts characters (code points), the way the column check does.
 */
export function checkTrainingTurn(
    stage: TrainingStage | null,
    attempt: unknown,
): TrainingTurnCheck {
    if (stage !== "pasante") return { ok: true, attempt: null };
    const text = typeof attempt === "string" ? attempt.trim() : "";
    const length = [...text].length;
    if (length > TRAINING_ATTEMPT_MAX_CHARS)
        return {
            ok: false,
            status: 400,
            code: TRAINING_ATTEMPT_REQUIRED_CODE,
            detail: TRAINING_ATTEMPT_TOO_LONG_DETAIL,
        };
    if (length < TRAINING_ATTEMPT_MIN_CHARS)
        return {
            ok: false,
            status: 400,
            code: TRAINING_ATTEMPT_REQUIRED_CODE,
            detail: `Escribe tu postura antes de preguntar (mínimo ${TRAINING_ATTEMPT_MIN_CHARS} caracteres).`,
        };
    return { ok: true, attempt: text };
}
