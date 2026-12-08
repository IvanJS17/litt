// LiTT training notes: reading a pasante's private notes (docs/training.md).
//
// The notes are written next to the chat turn (lib/trainingNotes.ts); this
// module only exposes them. A note is readable by its author and by the
// author's CURRENT mentor (training_pupils), nobody else: not the chat's other
// participants, not an owner or admin, not a previous mentor. A mentor reads
// the notes of a chat inside a matter only while they can open that matter,
// as with the layer-2 reviews (lib/trainingWork.ts). Anyone else, and any id
// that is not a chat with such notes, gets the same 404.

import type { TrainingTurnNote, TrainingTurnNotes } from "@mike/contracts";
import {
    createPendingTurnNote,
    effectiveContrastStatus,
    TURN_NOTE_CHAT_COLUMN,
    type TurnNoteSurface,
} from "../../lib/trainingNotes";
import { checkTrainingTurn } from "../../lib/training";
import { readConfidence, TRAINING_CONFIDENCE_REQUIRED_CODE } from "../../lib/trainingTurn/confidence";
import { readVerificationAllowed } from "../../lib/trainingTurn/messageKind";
import {
    effectiveVerdict,
    rightForTheWrongReason,
    type TrainingFoundation,
    type TrainingVerdict,
    type TrainingVerdictSource,
} from "../../lib/trainingVerdict";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { judgeWork } from "../../lib/trainingWork";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";

const NOT_FOUND = "Training notes not found";
export const NOTE_NO_QUESTION_CODE = "training_note_no_question";
export const ANSWER_LOCKED_CODE = "training_answer_locked";
export const ATTEMPT_GIVEN_CODE = "training_attempt_given";
export const ATTEMPT_NOT_OWED_CODE = "training_attempt_not_owed";
export const FOUNDATION_ANSWER_MIN = 10;
export const FOUNDATION_ANSWER_MAX = 2000;

type NoteRow = {
    id: string;
    org_id: string;
    trainee_user_id: string;
    message_id: string;
    attempt: string;
    contrast: string | null;
    contrast_status: string;
    created_at: string;
    // Layer 3; absent or null on older notes.
    confidence?: number | null;
    verdict?: TrainingVerdict | null;
    verdict_source?: TrainingVerdictSource | null;
    foundation?: TrainingFoundation | null;
    foundation_question?: string | null;
    foundation_answer?: string | null;
    foundation_answered_at?: string | null;
    missing?: string | null;
    next_step?: string | null;
    topics?: string[] | null;
    answer_unverified?: boolean | null;
    mode?: string | null;
    step?: number | null;
} & Partial<Record<(typeof TURN_NOTE_CHAT_COLUMN)[TurnNoteSurface], string | null>>;

/** The notes of one chat the actor may read; 404 when there are none. */
export async function getChatTurnNotes(
    db: Db,
    args: { actorId: string; actorEmail?: string | null; chatId: string; messageId?: string | null },
): Promise<ServiceResult<TrainingTurnNotes>> {
    const { actorId, chatId } = args;
    if (!isUuid(chatId) || (args.messageId != null && !isUuid(args.messageId)))
        return failure("not_found", NOT_FOUND);

    const rows: NoteRow[] = [];
    let surface: TurnNoteSurface | null = null;
    for (const [candidate, column] of Object.entries(TURN_NOTE_CHAT_COLUMN) as [TurnNoteSurface, string][]) {
        let query = db
            .from("training_turn_notes")
            .select("*")
            .eq(column, chatId);
        if (args.messageId) query = query.eq("message_id", args.messageId);
        const { data, error } = await query;
        if (error) return internalFailure(error);
        const found = (data ?? []) as unknown as NoteRow[];
        if (found.length > 0) surface = candidate;
        rows.push(...found);
    }

    // Whose notes the actor mentors right now, per organization, and only
    // inside a matter the actor can open.
    const foreign = rows.filter((row) => row.trainee_user_id !== actorId);
    const mentored = new Set<string>();
    // The contrast and the questions of a note are computed from the matter's
    // documents: a pupil reads them in their own notes only while they can
    // open the matter now, as a mentor does.
    let matterOpen = true;
    if (rows.length > 0 && surface) {
        try {
            matterOpen = (await judgeWork(db, { surface, chatId }, { actorId, actorEmail: args.actorEmail ?? null })).open;
        } catch (error) {
            return internalFailure(error);
        }
    }
    if (foreign.length > 0 && matterOpen) {
        const { data, error } = await db
            .from("training_pupils")
            .select("org_id, trainee_user_id")
            .eq("mentor_user_id", actorId)
            .in("trainee_user_id", [...new Set(foreign.map((row) => row.trainee_user_id))]);
        if (error) return internalFailure(error);
        for (const pupil of (data ?? []) as { org_id: string; trainee_user_id: string }[])
            mentored.add(`${pupil.org_id}:${pupil.trainee_user_id}`);
    }

    const now = Date.now();
    const levels = await turnLevels(db, rows.map((row) => row.message_id));
    const notes: TrainingTurnNote[] = rows
        .filter(
            (row) =>
                row.trainee_user_id === actorId ||
                mentored.has(`${row.org_id}:${row.trainee_user_id}`),
        )
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((row) => ({
            id: row.id,
            org_id: row.org_id,
            trainee_user_id: row.trainee_user_id,
            chat_id: chatId,
            message_id: row.message_id,
            attempt: row.attempt,
            contrast: matterOpen && row.contrast_status === "ready" ? row.contrast : null,
            contrast_status: effectiveContrastStatus(row.contrast_status, row.created_at, now),
            created_at: row.created_at,
            ...criterionFields(row),
            ...(levels.has(row.message_id) ? { level: levels.get(row.message_id) } : {}),
            ...(matterOpen
                ? {}
                : {
                      foundation_question: null,
                      foundation_answer: null,
                      foundation_answered_at: null,
                      missing: null,
                      next_step: null,
                      topics: null,
                  }),
        }));
    if (notes.length === 0) return failure("not_found", NOT_FOUND);
    return ok({ notes });
}

/**
 * The level (1 or 2) each turn ran at, from the kind recorded with it, so the
 * strip can fold «te faltó» at level 2. Best effort: a turn from before the
 * levels has no kind and simply has no level; any failure means no levels.
 */
async function turnLevels(db: Db, messageIds: readonly string[]): Promise<Map<string, 1 | 2>> {
    const levels = new Map<string, 1 | 2>();
    if (messageIds.length === 0) return levels;
    try {
        const { data, error } = await db
            .from("training_turn_kinds")
            .select("message_id, level")
            .in("message_id", [...new Set(messageIds)]);
        if (error) return levels;
        for (const row of (data ?? []) as { message_id: string; level: number | null }[])
            if (row.level === 1 || row.level === 2) levels.set(row.message_id, row.level);
    } catch {
        // No level: the strip shows the lines open.
    }
    return levels;
}

/**
 * The layer-3 fields of a note. A note of layers 1 and 2 has all of them
 * null and reads as before (they are simply absent from the response).
 */
function criterionFields(row: NoteRow): Partial<TrainingTurnNote> {
    if (
        row.confidence == null &&
        row.verdict == null &&
        row.foundation_answer == null &&
        row.foundation == null &&
        row.missing == null &&
        row.next_step == null &&
        !row.answer_unverified &&
        !row.topics &&
        !row.mode
    )
        return {};
    const judged = {
        verdict: row.verdict ?? null,
        verdict_source: row.verdict_source ?? null,
        foundation: row.foundation ?? null,
    };
    return {
        confidence: (row.confidence as TrainingTurnNote["confidence"]) ?? null,
        ...judged,
        effective_verdict: effectiveVerdict(judged),
        right_for_wrong_reason: rightForTheWrongReason(judged),
        foundation_question: row.foundation_question ?? null,
        foundation_answer: row.foundation_answer ?? null,
        foundation_answered_at: row.foundation_answered_at ?? null,
        // «Te faltó» and «qué hacer»: absent on a note without them.
        ...(row.missing || row.next_step
            ? { missing: row.missing ?? null, next_step: row.next_step ?? null }
            : {}),
        topics: row.topics ?? null,
        answer_unverified: row.answer_unverified === true,
        // Hints and counterpart turns (card 6).
        mode: (row.mode as TrainingTurnNote["mode"]) ?? null,
        step: (row.step as TrainingTurnNote["step"]) ?? null,
    };
}

/**
 * PUT /training-notes/:noteId/foundation-answer: the author answers, in the
 * note, the question about their basis. Nothing is asked of a model and no
 * turn is made. Editable until the mentor marks the work reviewed. Anyone
 * who is not the author, and any id that is not a note they may open, gets
 * the same 404 as an unknown note.
 */
export async function putFoundationAnswer(
    db: Db,
    args: { actorId: string; actorEmail?: string | null; noteId: unknown; body: unknown },
): Promise<ServiceResult<{ id: string; foundation_answer: string; foundation_answered_at: string }>> {
    const notFound = () => failure("not_found", NOT_FOUND);
    if (typeof args.noteId !== "string" || !isUuid(args.noteId)) return notFound();

    const { data, error } = await db.from("training_turn_notes").select("*").eq("id", args.noteId).maybeSingle();
    if (error) return internalFailure(error);
    const note = data as unknown as (NoteRow & Record<string, unknown>) | null;
    if (!note || note.trainee_user_id !== args.actorId) return notFound();

    const surface = (Object.keys(TURN_NOTE_CHAT_COLUMN) as TurnNoteSurface[]).find(
        (candidate) => note[TURN_NOTE_CHAT_COLUMN[candidate]] != null,
    );
    const chatId = surface ? (note[TURN_NOTE_CHAT_COLUMN[surface]] as string) : null;
    if (!surface || !chatId) return notFound();
    // The question is computed from the matter's documents: it is answered
    // only while the matter can be opened, as it is read.
    try {
        if (!(await judgeWork(db, { surface, chatId }, { actorId: args.actorId, actorEmail: args.actorEmail ?? null })).open)
            return notFound();
    } catch (cause) {
        return internalFailure(cause);
    }

    if (!note.foundation_question?.trim())
        return failure("conflict", "This note has no question to answer.", NOTE_NO_QUESTION_CODE);

    const { data: reviews, error: reviewError } = await db
        .from("training_work_reviews")
        .select("reviewed_at, covered_through")
        .eq(TURN_NOTE_CHAT_COLUMN[surface], chatId)
        .eq("trainee_user_id", args.actorId);
    if (reviewError) return internalFailure(reviewError);
    // A reviewed review locks the notes it covers. A review without a cut-off
    // covers everything (it never reports new work); a note made after the
    // cut-off is new work and stays answerable.
    const noteAt = Date.parse(String(note.created_at));
    const covers = (review: { reviewed_at: string | null; covered_through: string | null }) =>
        !!review.reviewed_at &&
        (!review.covered_through || !Number.isFinite(noteAt) || noteAt <= Date.parse(review.covered_through));
    if (((reviews ?? []) as { reviewed_at: string | null; covered_through: string | null }[]).some(covers))
        return failure("conflict", "Your mentor already reviewed this work.", ANSWER_LOCKED_CODE);

    const raw = (args.body as { answer?: unknown } | null | undefined)?.answer;
    const answer = typeof raw === "string" ? raw.trim() : "";
    if (answer.length < FOUNDATION_ANSWER_MIN || answer.length > FOUNDATION_ANSWER_MAX)
        return failure(
            "validation",
            `answer must be between ${FOUNDATION_ANSWER_MIN} and ${FOUNDATION_ANSWER_MAX} characters.`,
        );

    const answeredAt = new Date().toISOString();
    const { data: updated, error: updateError } = await db
        .from("training_turn_notes")
        .update({ foundation_answer: answer, foundation_answered_at: answeredAt })
        .eq("id", note.id)
        .eq("trainee_user_id", args.actorId)
        .select("id");
    if (updateError) return internalFailure(updateError);
    if (((updated ?? []) as unknown[]).length === 0) return notFound();

    // Identifiers only: the answer is learning data and stays in the note.
    await recordAudit(db, {
        userId: args.actorId,
        userEmail: args.actorEmail ?? null,
        orgId: note.org_id,
        action: "training.foundation_answered",
        surface: "organization",
        chatId,
        detail: { org_id: note.org_id, note_id: note.id },
    });
    return ok({ id: note.id, foundation_answer: answer, foundation_answered_at: answeredAt });
}


/**
 * «Mientras LiTT trabaja»: the reader's own questions in a chat whose held
 * answer was lost. A held answer lives only in the run that made it; if the
 * run ends before the stance (a restart, the 4 h limit, Stop), the question
 * keeps owing its stance and has no answer stored (the answer is saved only
 * after the stance). Such a question, when no live turn is answering it, is
 * named here so the chat can say so under it instead of showing nothing.
 * Best effort: a failed read names nothing.
 */
export async function lostHeldQuestions(
    db: Db,
    args: {
        userId: string;
        chatId: string;
        /** The ids of the chat's user messages, as read. */
        questionIds: readonly string[];
        /** The question a live turn of this chat is answering, if any. */
        liveQuestionId: string | null;
    },
): Promise<Set<string>> {
    const lost = new Set<string>();
    const ids = args.questionIds.filter((id) => id !== args.liveQuestionId && isUuid(id));
    if (ids.length === 0 || !isUuid(args.chatId)) return lost;
    try {
        const { data, error } = await db
            .from("training_turn_kinds")
            .select("message_id")
            .eq("chat_id", args.chatId)
            .eq("trainee_user_id", args.userId)
            .eq("attempt_owed", true)
            .eq("attempt_given", false)
            .in("message_id", ids);
        if (error) return lost;
        for (const row of (data ?? []) as { message_id: string }[]) lost.add(row.message_id);
    } catch {
        // Nothing named: the chat shows the question as before.
    }
    return lost;
}

/**
 * A chat's messages as read, with `training_answer_lost: true` on each of the
 * reader's questions whose held answer was lost (`lostHeldQuestions`). While a
 * turn is live it answers the chat's last question (one run per chat, the
 * reserved answer row hidden), so that question is never named.
 */
export async function withLostHeldAnswers<M extends Record<string, unknown>>(
    db: Db,
    args: { userId: string; chatId: string; messages: M[]; turnLive: boolean },
): Promise<(M | (M & { training_answer_lost: true }))[]> {
    const questionIds = args.messages.flatMap((m) =>
        m.role === "user" && typeof m.id === "string" ? [m.id] : [],
    );
    const lost = await lostHeldQuestions(db, {
        userId: args.userId,
        chatId: args.chatId,
        questionIds,
        liveQuestionId: args.turnLive ? (questionIds.at(-1) ?? null) : null,
    });
    if (lost.size === 0) return args.messages;
    return args.messages.map((m) =>
        m.role === "user" && typeof m.id === "string" && lost.has(m.id)
            ? { ...m, training_answer_lost: true as const }
            : m,
    );
}

type KindRow = {
    org_id: string;
    trainee_user_id: string;
    message_id: string;
    attempt_owed: boolean;
    attempt_given: boolean;
} & Partial<Record<(typeof TURN_NOTE_CHAT_COLUMN)[TurnNoteSurface], string | null>>;

/**
 * PUT /training-notes/turns/:messageId/attempt («Mientras LiTT trabaja»): the
 * pupil gives, after the question was sent, the stance the turn owed. It is
 * checked exactly like one sent with the question (length, mark) and stored
 * as the turn's note, pending; the turn that holds the answer finds the note
 * and lets the answer out (lib/trainingTurn/hold.ts). One stance per turn, by
 * its author only: anyone else, and any id that is not such a turn, gets the
 * same 404 as an unknown turn.
 */
export async function putTurnAttempt(
    db: Db,
    args: { actorId: string; actorEmail?: string | null; messageId: unknown; body: unknown },
): Promise<ServiceResult<{ id: string; message_id: string; chat_id: string }>> {
    const notFound = () => failure("not_found", NOT_FOUND);
    if (typeof args.messageId !== "string" || !isUuid(args.messageId)) return notFound();

    const { data, error } = await db.from("training_turn_kinds").select("*").eq("message_id", args.messageId).maybeSingle();
    if (error) return internalFailure(error);
    const kind = data as unknown as KindRow | null;
    if (!kind || kind.trainee_user_id !== args.actorId) return notFound();
    const surface = (Object.keys(TURN_NOTE_CHAT_COLUMN) as TurnNoteSurface[]).find((candidate) => kind[TURN_NOTE_CHAT_COLUMN[candidate]] != null);
    const chatId = surface ? (kind[TURN_NOTE_CHAT_COLUMN[surface]] as string) : null;
    if (!surface || !chatId) return notFound();
    // The turn belongs to a matter: the stance is written only while the
    // matter can be opened, as the note is read.
    try {
        if (!(await judgeWork(db, { surface, chatId }, { actorId: args.actorId, actorEmail: args.actorEmail ?? null })).open) return notFound();
    } catch (cause) {
        return internalFailure(cause);
    }

    if (!kind.attempt_owed) return failure("conflict", "This turn did not ask for a stance.", ATTEMPT_NOT_OWED_CODE);
    if (kind.attempt_given) return failure("conflict", "The stance of this turn was already given.", ATTEMPT_GIVEN_CODE);

    // The same checks as a stance sent with the question.
    const body = args.body && typeof args.body === "object" && !Array.isArray(args.body) ? (args.body as Record<string, unknown>) : {};
    const checked = checkTrainingTurn("pasante", body.attempt);
    if (!checked.ok || !checked.attempt) return failure("validation", checked.ok ? "attempt required" : checked.detail, checked.ok ? undefined : checked.code);
    const confidence = readConfidence(body.confidence);
    if (!confidence)
        return failure("validation", "Marca qué tan seguro estás de tu postura antes de preguntar. Si no ves la escala, recarga la página.", TRAINING_CONFIDENCE_REQUIRED_CODE);

    const created = await createPendingTurnNote(db, {
        surface,
        orgId: kind.org_id,
        traineeUserId: args.actorId,
        chatId,
        messageId: args.messageId,
        attempt: checked.attempt,
        confidence,
        contrastStatus: "pending",
    });
    if (!created.ok) {
        // The note of a turn is unique: a second stance lost the race.
        if ((created.error as { code?: string } | null)?.code === "23505")
            return failure("conflict", "The stance of this turn was already given.", ATTEMPT_GIVEN_CODE);
        return internalFailure(created.error);
    }
    // Conditional on the turn still owing its stance: a switch to «Era tarea de
    // revisión» that landed first wins, and the note just made must not outlive it.
    const { data: claimed, error: kindError } = await db
        .from("training_turn_kinds")
        .update({ attempt_given: true })
        .eq("message_id", args.messageId)
        .eq("trainee_user_id", args.actorId)
        .eq("attempt_owed", true)
        .select("id");
    if (kindError) return internalFailure(kindError);
    if (((claimed ?? []) as unknown[]).length === 0) {
        const { error: undoError } = await db.from("training_turn_notes").delete().eq("id", created.note.id);
        if (undoError) return internalFailure(undoError);
        return failure("conflict", "This turn did not ask for a stance.", ATTEMPT_NOT_OWED_CODE);
    }

    // Identifiers only: the stance is learning data and stays in the note.
    await recordAudit(db, {
        userId: args.actorId,
        userEmail: args.actorEmail ?? null,
        orgId: kind.org_id,
        action: "training.stance_given",
        surface: "organization",
        chatId,
        detail: { org_id: kind.org_id, note_id: created.note.id },
    });
    return ok({ id: created.note.id, message_id: args.messageId, chat_id: chatId });
}

/** Said when the mentor removed the option of marking a message as a review task. */
export const SWITCH_NOT_ALLOWED_CODE = "training_verification_not_allowed";

/**
 * PUT /training-notes/turns/:messageId/kind («Era tarea de revisión»): the
 * pupil's way out of a held turn that was read as a judgment question. Only the
 * turn's author, only while it still owes a stance, and only where the mentor
 * left the option of review tasks (the same rule as marking one before
 * sending). The turn becomes a review task that owes no stance, its held
 * answer is let out by the turn (lib/trainingTurn/hold.ts), and its findings
 * are not read (the answer was not asked for a findings block). The server never believes the client: it
 * checks the row it recorded for the turn, and answers anyone else, and any id
 * that is not such a turn, with the same 404.
 */
export async function putTurnKind(
    db: Db,
    args: { actorId: string; actorEmail?: string | null; messageId: unknown; body: unknown },
): Promise<ServiceResult<{ message_id: string; chat_id: string; kind: "verification" }>> {
    const notFound = () => failure("not_found", NOT_FOUND);
    if (typeof args.messageId !== "string" || !isUuid(args.messageId)) return notFound();

    const { data, error } = await db.from("training_turn_kinds").select("*").eq("message_id", args.messageId).maybeSingle();
    if (error) return internalFailure(error);
    const row = data as unknown as (KindRow & { kind?: string }) | null;
    if (!row || row.trainee_user_id !== args.actorId) return notFound();
    const surface = (Object.keys(TURN_NOTE_CHAT_COLUMN) as TurnNoteSurface[]).find((candidate) => row[TURN_NOTE_CHAT_COLUMN[candidate]] != null);
    const chatId = surface ? (row[TURN_NOTE_CHAT_COLUMN[surface]] as string) : null;
    if (!surface || !chatId) return notFound();
    try {
        if (!(await judgeWork(db, { surface, chatId }, { actorId: args.actorId, actorEmail: args.actorEmail ?? null })).open) return notFound();
    } catch (cause) {
        return internalFailure(cause);
    }

    const body = args.body && typeof args.body === "object" && !Array.isArray(args.body) ? (args.body as Record<string, unknown>) : {};
    if (body.message_kind !== "verification") return failure("validation", "message_kind must be verification");
    // Marking twice is the same answer (a double click, a retry after a lost reply).
    if (row.kind === "verification" && !row.attempt_owed && !row.attempt_given) return ok({ message_id: args.messageId, chat_id: chatId, kind: "verification" });
    if (!row.attempt_owed) return failure("conflict", "This turn did not ask for a stance.", ATTEMPT_NOT_OWED_CODE);
    if (row.attempt_given) return failure("conflict", "The stance of this turn was already given.", ATTEMPT_GIVEN_CODE);
    try {
        if (!(await readVerificationAllowed(db, row.org_id, args.actorId)))
            return failure("forbidden", "Tu mentor no tiene habilitada la tarea de revisión para ti.", SWITCH_NOT_ALLOWED_CODE);
    } catch (cause) {
        return internalFailure(cause);
    }

    // Only a turn still waiting for its stance changes, and the write says whether it did:
    // a stance that landed first wins (no row changes, nothing is audited). The answer
    // was written as a judgment answer, with no findings block, so no findings are promised.
    const { data: changed, error: updateError } = await db
        .from("training_turn_kinds")
        .update({ kind: "verification", attempt_owed: false, attempt_given: false, findings_status: "none" })
        .eq("message_id", args.messageId)
        .eq("trainee_user_id", args.actorId)
        .eq("attempt_owed", true)
        .eq("attempt_given", false)
        .select("id");
    if (updateError) return internalFailure(updateError);
    if (((changed ?? []) as unknown[]).length === 0) return failure("conflict", "The stance of this turn was already given.", ATTEMPT_GIVEN_CODE);

    await recordAudit(db, {
        userId: args.actorId,
        userEmail: args.actorEmail ?? null,
        orgId: row.org_id,
        action: "training.turn_marked_review",
        surface: "organization",
        chatId,
        detail: { org_id: row.org_id, message_id: args.messageId },
    });
    return ok({ message_id: args.messageId, chat_id: chatId, kind: "verification" });
}

// A hint asked from the card, with no chat turn (docs/training.md, "Hints without a turn").
export { askTrainingHint, listCardHints } from "./trainingHint";
