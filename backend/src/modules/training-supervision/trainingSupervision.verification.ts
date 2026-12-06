// The mentor's side of verification work (docs/training.md, "Verification
// tasks"): a chat with verification turns is a work even without notes, what
// the pupil decided on LiTT's findings is counted for the mentor's list, and
// the current mentor gives a verdict on each finding the pupil dismissed
// («Bien descartado» / «Sí era error»).
//
// Same gate as the rest of supervision: only the pupil's CURRENT mentor, the
// same uniform 404 for everyone else, and the matter rule asked again on every
// read and write (security rule 2: a finding is text of the matter's documents).
// The audit trail records ids only.

import type {
    TrainingFindingVerdictBody,
    TrainingMentorFinding,
    TrainingVerificationDecision,
    TrainingWorkFindings,
    TrainingWorkVerification,
} from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { TURN_NOTE_CHAT_COLUMN, type TurnNoteSurface } from "../../lib/trainingNotes";
import { judgeWork } from "../../lib/trainingWork";
import { isUuid } from "../../lib/uuid";
import { assertCurrentMentor, LEARNING_NOT_FOUND } from "./trainingSupervision.access";
import { selectIn, surfaceOf } from "./trainingSupervision.signals";

export const FINDINGS_PENDING_CODE = "training_findings_pending";
export const VERDICT_INVALID_CODE = "training_verdict_invalid";
export const VERIFICATION_ALLOWED_INVALID_CODE = "training_verification_allowed_invalid";
export const VERDICT_NOTE_MAX_CHARS = 1000;
/** «Confirmó todo en segundos»: every finding «Correcto», less than this between one decision and the next. */
export const QUICK_CONFIRM_GAP_MS = 3000;

export type KindRow = {
    id: string;
    chat_id?: string | null;
    word_chat_id?: string | null;
    tabular_chat_id?: string | null;
    proposed_kind: string;
    created_at?: string;
    mentor_reviewed_at: string | null;
};
export type FindingState = {
    turn_kind_id: string;
    decision: TrainingVerificationDecision | null;
    decided_at: string | null;
    mentor_verdict: "agree" | "disagree" | null;
};
type FindingRow = FindingState & {
    id: string;
    org_id: string;
    trainee_user_id: string;
    chat_id: string | null;
    word_chat_id: string | null;
    tabular_chat_id: string | null;
    ordinal: number;
    location: string;
    finding: string;
    source: string;
    note: string | null;
    mentor_note: string | null;
};

const KIND_COLUMNS =
    "id, chat_id, word_chat_id, tabular_chat_id, proposed_kind, created_at, mentor_reviewed_at";
const STATE_COLUMNS = "turn_kind_id, decision, decided_at, mentor_verdict";
const FINDING_COLUMNS =
    "id, turn_kind_id, org_id, trainee_user_id, chat_id, word_chat_id, tabular_chat_id, ordinal, location, finding, source, decision, note, decided_at, mentor_verdict, mentor_note";

type Actor = { actorId: string; actorEmail: string | null; orgId: unknown; traineeId: unknown };
const notFound = () => failure("not_found", LEARNING_NOT_FOUND);

/** A turn is a quick confirmation when every finding is «Correcto» and no two decisions are 3 s or more apart. */
export function isQuickConfirm(findings: readonly FindingState[]): boolean {
    if (findings.length < 2) return false;
    const at: number[] = [];
    for (const item of findings) {
        if (item.decision !== "correct" || !item.decided_at) return false;
        at.push(Date.parse(item.decided_at));
    }
    at.sort((a, b) => a - b);
    return at.every((time, i) => Number.isFinite(time) && (i === 0 || time - at[i - 1] < QUICK_CONFIRM_GAP_MS));
}

/**
 * The counts the mentor's list rests on, for one work's verification turns.
 * Counted from the pupil's decisions; never a grade and never compared.
 */
export function summarizeVerification(
    kinds: readonly Pick<KindRow, "id" | "proposed_kind" | "mentor_reviewed_at">[],
    findings: readonly FindingState[],
): TrainingWorkVerification {
    const count = (match: (item: FindingState) => boolean) => findings.filter(match).length;
    const decided = count((item) => item.decision !== null);
    const dismissed = count((item) => item.decision === "not_error");
    const dismissedPending = count((item) => item.decision === "not_error" && item.mentor_verdict === null);
    const mistakes = count((item) => item.mentor_verdict === "disagree");
    const quickConfirm = kinds.some((kind) => isQuickConfirm(findings.filter((item) => item.turn_kind_id === kind.id)));
    const selfMarked = kinds.some((kind) => kind.proposed_kind === "criterion");
    const marks = kinds.map((kind) => kind.mentor_reviewed_at);
    const reviewedAt =
        kinds.length > 0 && marks.every((mark): mark is string => mark !== null)
            ? marks.reduce((latest, mark) => (mark > latest ? mark : latest))
            : null;
    const worth = mistakes > 0 || findings.length - decided > 0 || selfMarked || quickConfirm;
    return {
        tasks: kinds.length,
        findings: findings.length,
        decided,
        correct: count((item) => item.decision === "correct"),
        dismissed,
        other: count((item) => item.decision === "other"),
        dismissed_pending: dismissedPending,
        mistakes,
        quick_confirm: quickConfirm,
        self_marked: selfMarked,
        reviewed_at: reviewedAt,
        // A dismissal without a verdict always asks for the mentor; the rest
        // does until the mentor marks the work reviewed.
        needs_mentor: dismissedPending > 0 || (reviewedAt === null && worth),
    };
}

/** The pupil's verification turns in one organization; with `work`, only that chat's. */
export async function loadVerificationKinds(
    db: Db,
    args: { orgId: string; traineeId: string; work?: { surface: TurnNoteSurface; chatId: string } },
): Promise<ServiceResult<KindRow[]>> {
    let query = db
        .from("training_turn_kinds")
        .select(KIND_COLUMNS)
        .eq("org_id", args.orgId)
        .eq("trainee_user_id", args.traineeId)
        .eq("kind", "verification");
    if (args.work) query = query.eq(TURN_NOTE_CHAT_COLUMN[args.work.surface], args.work.chatId);
    const { data, error } = await query;
    if (error) return internalFailure(error);
    return ok((data ?? []) as unknown as KindRow[]);
}

/** What was decided on the findings of these turns (no text). */
export async function loadFindingStates(db: Db, kindIds: readonly string[]): Promise<ServiceResult<FindingState[]>> {
    if (kindIds.length === 0) return ok([]);
    return selectIn<FindingState>(db, "training_verification_findings", STATE_COLUMNS, "turn_kind_id", kindIds);
}

export type VerificationWork = {
    surface: TurnNoteSurface;
    chatId: string;
    lastAt: string;
    verification: TrainingWorkVerification;
};

/** One entry per chat that has verification turns, with its summary. */
export function groupVerification(kinds: readonly KindRow[], states: readonly FindingState[]): VerificationWork[] {
    const byChat = new Map<string, { surface: TurnNoteSurface; chatId: string; kinds: KindRow[] }>();
    for (const kind of kinds) {
        const at = surfaceOf(kind);
        if (!at) continue;
        const key = `${at.surface}:${at.chatId}`;
        const group = byChat.get(key) ?? { ...at, kinds: [] };
        group.kinds.push(kind);
        byChat.set(key, group);
    }
    return [...byChat.values()].map((group) => {
        const ids = new Set(group.kinds.map((kind) => kind.id));
        return {
            surface: group.surface,
            chatId: group.chatId,
            lastAt: group.kinds.reduce((latest, kind) => ((kind.created_at ?? "") > latest ? (kind.created_at ?? "") : latest), ""),
            verification: summarizeVerification(
                group.kinds,
                states.filter((item) => ids.has(item.turn_kind_id)),
            ),
        };
    });
}

/** `verification_allowed` of the pupil's row; on unless the mentor turned it off. */
export async function readVerificationAllowed(db: Db, orgId: string, traineeId: string): Promise<ServiceResult<boolean>> {
    const { data, error } = await db
        .from("training_pupils")
        .select("verification_allowed")
        .eq("org_id", orgId)
        .eq("trainee_user_id", traineeId)
        .maybeSingle();
    if (error) return internalFailure(error);
    return ok((data as { verification_allowed?: boolean } | null)?.verification_allowed !== false);
}

function present(row: FindingRow): TrainingMentorFinding {
    return {
        id: row.id,
        ordinal: row.ordinal,
        where: row.location,
        finding: row.finding,
        source: row.source,
        decision: row.decision,
        note: row.note,
        decided_at: row.decided_at,
        mentor_verdict: row.mentor_verdict,
        mentor_note: row.mentor_note,
    };
}

/** GET …/works/:surface/:chatId/findings: the work's findings and the pupil's decisions on them. */
export async function readWorkFindings(
    db: Db,
    args: { orgId: string; traineeId: string; work: { surface: TurnNoteSurface; chatId: string } },
): Promise<ServiceResult<TrainingWorkFindings>> {
    const kinds = await loadVerificationKinds(db, args);
    if (!kinds.ok) return kinds;
    if (kinds.data.length === 0) return notFound();
    const rows = await selectIn<FindingRow>(
        db,
        "training_verification_findings",
        FINDING_COLUMNS,
        "turn_kind_id",
        kinds.data.map((kind) => kind.id),
    );
    if (!rows.ok) return rows;
    const tasks = [...kinds.data]
        .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""))
        .map((kind) => ({
            turn_kind_id: kind.id,
            created_at: kind.created_at ?? "",
            self_marked: kind.proposed_kind === "criterion",
            reviewed_at: kind.mentor_reviewed_at,
            findings: rows.data
                .filter((row) => row.turn_kind_id === kind.id)
                .sort((a, b) => a.ordinal - b.ordinal)
                .map(present),
        }));
    return ok({ tasks });
}

function readVerdict(body: unknown): { verdict: "agree" | "disagree"; note: string | null } | null {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const { verdict, note, ...rest } = body as Record<string, unknown> & Partial<TrainingFindingVerdictBody>;
    if (Object.keys(rest).length > 0) return null;
    if (verdict !== "agree" && verdict !== "disagree") return null;
    if (note !== undefined && note !== null && typeof note !== "string") return null;
    const trimmed = typeof note === "string" ? note.trim() : "";
    if ([...trimmed].length > VERDICT_NOTE_MAX_CHARS) return null;
    return { verdict, note: trimmed === "" ? null : trimmed };
}

/**
 * PUT …/findings/:findingId/verdict: the current mentor answers a finding the
 * pupil dismissed. The answer can be changed; it closes the pupil's decision on
 * that finding. A «Sí era error» unmarks the turn, so the work is back in
 * «Por revisar» until the mentor marks it reviewed again.
 */
export async function setFindingVerdict(
    db: Db,
    args: Actor & { findingId: unknown; body: unknown },
): Promise<ServiceResult<TrainingMentorFinding>> {
    const gate = await assertCurrentMentor(db, args);
    if (!gate.ok) return gate;
    const { orgId, traineeId } = gate.data;
    if (typeof args.findingId !== "string" || !isUuid(args.findingId)) return notFound();
    const found = await db
        .from("training_verification_findings")
        .select(FINDING_COLUMNS)
        .eq("id", args.findingId)
        .eq("org_id", orgId)
        .eq("trainee_user_id", traineeId)
        .maybeSingle();
    if (found.error) return internalFailure(found.error);
    const row = found.data as unknown as FindingRow | null;
    if (!row) return notFound();
    const work = surfaceOf(row);
    if (!work) return notFound();
    try {
        const sight = await judgeWork(db, work, { actorId: args.actorId, actorEmail: args.actorEmail });
        if (!sight.place || !sight.open) return notFound();
    } catch (error) {
        return internalFailure(error);
    }

    const read = readVerdict(args.body);
    if (!read) return failure("validation", "Invalid finding verdict", VERDICT_INVALID_CODE);
    if (row.decision !== "not_error") return failure("conflict", "Only a dismissed finding takes a verdict");

    const saved = await db
        .from("training_verification_findings")
        .update({ mentor_verdict: read.verdict, mentor_by: args.actorId, mentor_at: new Date().toISOString(), mentor_note: read.note })
        .eq("id", row.id)
        // The pupil may have changed their mind between the read and this write.
        .eq("decision", "not_error")
        .select(FINDING_COLUMNS);
    if (saved.error) return internalFailure(saved.error);
    const written = ((saved.data ?? []) as unknown as FindingRow[])[0];
    if (!written) return failure("conflict", "Only a dismissed finding takes a verdict");

    if (read.verdict === "disagree") {
        const unmarked = await db
            .from("training_turn_kinds")
            .update({ mentor_reviewed_at: null, mentor_reviewed_by: null })
            .eq("id", row.turn_kind_id);
        if (unmarked.error) return internalFailure(unmarked.error);
    }
    if (row.mentor_verdict !== read.verdict) {
        await recordAudit(db, {
            userId: args.actorId,
            userEmail: args.actorEmail,
            orgId,
            action: "training.verification_verdict_set",
            surface: "organization",
            chatId: work.chatId,
            // Ids only: neither the finding nor the mentor's note goes in.
            detail: {
                org_id: orgId,
                target_user_id: traineeId,
                turn_kind_id: row.turn_kind_id,
                ordinal: row.ordinal,
                finding_id: row.id,
            },
        });
    }
    return ok(present(written));
}

/** PUT …/verification-allowed: «Puede marcar tareas de revisión y consultas», the current mentor's switch. */
export async function setVerificationAllowed(
    db: Db,
    args: Actor & { body: unknown },
): Promise<ServiceResult<{ verification_allowed: boolean }>> {
    const gate = await assertCurrentMentor(db, args);
    if (!gate.ok) return gate;
    const { orgId, traineeId } = gate.data;
    const body = args.body;
    const allowed =
        body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === 1
            ? (body as { allowed?: unknown }).allowed
            : undefined;
    if (typeof allowed !== "boolean")
        return failure("validation", "Invalid verification setting", VERIFICATION_ALLOWED_INVALID_CODE);
    const before = await readVerificationAllowed(db, orgId, traineeId);
    if (!before.ok) return before;
    if (before.data !== allowed) {
        const { error } = await db
            .from("training_pupils")
            .update({ verification_allowed: allowed })
            .eq("org_id", orgId)
            .eq("trainee_user_id", traineeId);
        if (error) return internalFailure(error);
        await recordAudit(db, {
            userId: args.actorId,
            userEmail: args.actorEmail,
            orgId,
            action: "training.verification_allowed_set",
            surface: "organization",
            detail: { org_id: orgId, target_user_id: traineeId, allowed },
        });
    }
    return ok({ verification_allowed: allowed });
}
