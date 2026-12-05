// LiTT training, «Tu postura» (docs/training.md, "Verification tasks"): the
// findings LiTT closes a verification task with, and the pupil's decision on
// each one (correct, not an error, or other, with an optional note).
//
// The rows are written by lib/trainingTurn/verification.ts after the turn.
// This module shows them and takes the pupil's decisions. They are learning
// data, so every read goes through assertLearningAccess: the person and their
// CURRENT mentor, nobody else (not an owner or an admin), and any other case
// is the same 404. Only the author writes. A finding's text is computed from
// the matter's documents, so the work is judged again whenever it is read or
// written (security rule 2): a reader who cannot open the matter now gets the
// same 404 as for a finding that does not exist.

import type { TrainingVerificationDecision, TrainingVerificationFinding, TrainingVerificationFindings } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { judgeWork } from "../../lib/trainingWork";
import { TURN_NOTE_CHAT_COLUMN, type TurnNoteSurface } from "../../lib/trainingNotes";
import { isUuid } from "../../lib/uuid";
import { assertLearningAccess, LEARNING_NOT_FOUND } from "../training-supervision/trainingSupervision.service";

export const FINDING_INVALID_CODE = "training_finding_invalid";
export const FINDING_NOTE_MAX_CHARS = 500;
const DECISIONS: readonly TrainingVerificationDecision[] = ["correct", "not_error", "other"];
const MAX_ORDINAL = 50;

type FindingRow = {
    turn_kind_id: string;
    org_id: string;
    trainee_user_id: string;
    chat_id: string | null;
    word_chat_id: string | null;
    tabular_chat_id: string | null;
    message_id: string;
    ordinal: number;
    location: string;
    finding: string;
    source: string;
    decision: TrainingVerificationDecision | null;
    note: string | null;
    decided_at: string | null;
    mentor_verdict: "agree" | "disagree" | null;
    mentor_note: string | null;
};

const notFound = () => failure("not_found", LEARNING_NOT_FOUND);

function present(row: FindingRow): TrainingVerificationFinding {
    return {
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

/** The work a finding belongs to; null when the row names no chat. */
function workOf(row: FindingRow): { surface: TurnNoteSurface; chatId: string } | null {
    for (const [surface, column] of Object.entries(TURN_NOTE_CHAT_COLUMN) as [TurnNoteSurface, keyof FindingRow][]) {
        const chatId = row[column];
        if (typeof chatId === "string" && chatId) return { surface, chatId };
    }
    return null;
}

/** Whether the reader can open the work now: the finding is text of its documents. */
async function mayOpenWork(
    db: Db,
    reader: { actorId: string; actorEmail?: string | null },
    row: FindingRow,
): Promise<ServiceResult<null>> {
    const work = workOf(row);
    if (!work) return notFound();
    try {
        const sight = await judgeWork(db, work, { actorId: reader.actorId, actorEmail: reader.actorEmail ?? null });
        return sight.open ? ok(null) : notFound();
    } catch (cause) {
        return internalFailure(cause);
    }
}

/** The findings of one answer: the person's own, or their current mentor's read. */
export async function getFindings(
    db: Db,
    args: { actorId: string; actorEmail?: string | null; answerMessageId: unknown },
): Promise<ServiceResult<TrainingVerificationFindings>> {
    if (typeof args.answerMessageId !== "string" || !isUuid(args.answerMessageId)) return notFound();
    const { data, error } = await db
        .from("training_verification_findings")
        .select("*")
        .eq("message_id", args.answerMessageId)
        .order("ordinal", { ascending: true });
    if (error) return internalFailure(error);
    const all = (data ?? []) as unknown as FindingRow[];
    const first = all[0];
    if (!first) return notFound();
    const rows = all.filter((row) => row.turn_kind_id === first.turn_kind_id);
    const access = await assertLearningAccess(db, { actorId: args.actorId, orgId: first.org_id, traineeId: first.trainee_user_id });
    if (!access.ok) return access;
    const open = await mayOpenWork(db, args, first);
    if (!open.ok) return open;
    return ok({ turn_kind_id: first.turn_kind_id, answer_message_id: first.message_id, findings: rows.map(present) });
}

function readDecision(body: unknown): { decision: TrainingVerificationDecision; note: string | null } | null {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const { decision, note, ...rest } = body as Record<string, unknown>;
    if (Object.keys(rest).length > 0) return null;
    if (typeof decision !== "string" || !DECISIONS.includes(decision as TrainingVerificationDecision)) return null;
    if (note !== undefined && note !== null && typeof note !== "string") return null;
    const trimmed = typeof note === "string" ? note.trim() : "";
    if ([...trimmed].length > FINDING_NOTE_MAX_CHARS) return null;
    return { decision: decision as TrainingVerificationDecision, note: trimmed === "" ? null : trimmed };
}

/**
 * The author decides a finding, or changes their decision, until the mentor
 * gives a verdict on it. A note rides with the decision; leaving it out
 * clears it. The audit trail records ids only, and only when the decision changes.
 */
export async function decideFinding(
    db: Db,
    args: { userId: string; userEmail?: string | null; turnKindId: unknown; ordinal: unknown; body: unknown },
): Promise<ServiceResult<TrainingVerificationFinding>> {
    const ordinal = typeof args.ordinal === "string" ? Number(args.ordinal) : NaN;
    if (
        typeof args.turnKindId !== "string" ||
        !isUuid(args.turnKindId) ||
        !Number.isInteger(ordinal) ||
        String(ordinal) !== args.ordinal ||
        ordinal < 1 ||
        ordinal > MAX_ORDINAL
    )
        return notFound();
    const found = await db
        .from("training_verification_findings")
        .select("*")
        .eq("turn_kind_id", args.turnKindId)
        .eq("ordinal", ordinal)
        .eq("trainee_user_id", args.userId)
        .maybeSingle();
    if (found.error) return internalFailure(found.error);
    const row = found.data as unknown as FindingRow | null;
    if (!row) return notFound();
    const access = await assertLearningAccess(db, { actorId: args.userId, orgId: row.org_id, traineeId: args.userId });
    if (!access.ok) return access;
    const open = await mayOpenWork(db, { actorId: args.userId, actorEmail: args.userEmail }, row);
    if (!open.ok) return open;

    const decided = readDecision(args.body);
    if (!decided) return failure("validation", "Invalid finding decision", FINDING_INVALID_CODE);
    if (row.mentor_verdict) return failure("conflict", "The mentor already answered this finding");

    const saved = await db
        .from("training_verification_findings")
        .update({ decision: decided.decision, note: decided.note, decided_at: new Date().toISOString() })
        .eq("turn_kind_id", row.turn_kind_id)
        .eq("ordinal", ordinal)
        .eq("trainee_user_id", args.userId)
        // The mentor may answer between the read and this write.
        .is("mentor_verdict", null)
        .select("*");
    if (saved.error) return internalFailure(saved.error);
    const written = ((saved.data ?? []) as unknown as FindingRow[])[0];
    if (!written) return failure("conflict", "The mentor already answered this finding");

    if (row.decision !== decided.decision) {
        const work = workOf(row);
        // Ids only: neither the finding nor what the person wrote goes in.
        await recordAudit(db, {
            userId: args.userId,
            userEmail: args.userEmail ?? null,
            orgId: row.org_id,
            action: "training.finding_decided",
            surface: "organization",
            chatId: work?.chatId ?? null,
            detail: { org_id: row.org_id, target_user_id: args.userId, turn_kind_id: row.turn_kind_id, ordinal },
        });
    }
    return ok(present(written));
}
