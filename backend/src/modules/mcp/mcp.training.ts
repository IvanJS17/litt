// Pupil training over a connected app (docs/training.md, «Aplicaciones conectadas»).
//
// The rules are the server's, the same ones the web goes through
// (lib/trainingTurn): this file adds nothing to the policy. It only
//   - says, in the words a model can act on, what a refusal of those rules
//     asks of the person (`trainingSuggestion`), and
//   - reads back the one-line result of the contrast that the web shows under
//     the answer (`trainingResult`), for the pupil who wrote the position and
//     nobody else.
// The Phase 3 hold («Mientras LiTT trabaja», attempt_later) is not offered here:
// these tools are synchronous, so the position is still written before the answer.

import { TRAINING_ATTEMPT_REQUIRED_CODE } from "../../lib/training";
import {
    TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
    TRAINING_VERIFICATION_NOT_ALLOWED_CODE,
} from "../../lib/trainingTurn/messageKind";
import { effectiveContrastStatus, type ContrastStatus } from "../../lib/trainingNotes";
import {
    effectiveVerdict,
    rightForTheWrongReason,
    type TrainingFoundation,
    type TrainingVerdict,
    type TrainingVerdictSource,
} from "../../lib/trainingVerdict";
import { untrusted } from "./mcp.toolkit";
import type { McpCall } from "./mcp.tools";

const OWN_POSITION =
    "Ask the person for their own position on this question (in Spanish, «tu postura»); do not write it for them. Then send the call again with attempt (and confidence, 1-4).";

/** What the model should do about a training refusal; undefined for any other code. */
export function trainingSuggestion(code: string): string | undefined {
    switch (code) {
        case TRAINING_ATTEMPT_REQUIRED_CODE:
            return `${OWN_POSITION} If this is a review task or a look-up and not a question of judgment, say message_kind 'verification' (in a tabular review, 'consultation').`;
        case TRAINING_VERIFICATION_NOT_ALLOWED_CODE:
        case TRAINING_CONSULTATION_NOT_ALLOWED_CODE:
            return `The person's mentor has not allowed skipping a position here. ${OWN_POSITION} Use message_kind 'criterion' or leave it out.`;
        default:
            return undefined;
    }
}

/**
 * The words of the strip under an answer in the web (es-MX `training.criterion.turn.strip`).
 * A test keeps them equal to the catalog.
 */
export const STRIP_LINES = {
    pending: "LiTT está comparando tu postura con la respuesta…",
    failed: "No se pudo comparar tu postura con la respuesta.",
    ready: "LiTT comparó tu postura con la respuesta.",
    coincide: "Coincidiste.",
    coincideSolid: "Coincidiste, con buen apoyo.",
    coincideWeak: "Coincidiste, con un apoyo flojo.",
    coincideWrong: "Coincidiste, pero te apoyaste en algo que no lo sostiene.",
    parcial: "Coincidiste en parte.",
    parcialBasis: "Tu conclusión coincide, pero no su apoyo.",
    noCoincide: "Esta vez no coincidiste.",
} as const;

type NoteRow = {
    contrast_status: string;
    created_at: string;
    verdict: TrainingVerdict | null;
    verdict_source: TrainingVerdictSource | null;
    foundation: TrainingFoundation | null;
    missing: string | null;
    next_step: string | null;
    mode: string | null;
};

/** The strip's one line (the web's `trainingStripLine`), from the same fields and the same readings of them. */
export function stripLine(note: Pick<NoteRow, "verdict" | "verdict_source" | "foundation">, status: ContrastStatus): string {
    if (status === "pending") return STRIP_LINES.pending;
    if (status === "failed") return STRIP_LINES.failed;
    if (status !== "ready") return STRIP_LINES.ready;
    const verdict = effectiveVerdict(note);
    if (verdict === "coincide")
        return note.foundation === "solid"
            ? STRIP_LINES.coincideSolid
            : note.foundation === "weak"
              ? STRIP_LINES.coincideWeak
              : note.foundation === "wrong"
                ? STRIP_LINES.coincideWrong
                : STRIP_LINES.coincide;
    if (verdict === "parcial") return rightForTheWrongReason(note) ? STRIP_LINES.parcialBasis : STRIP_LINES.parcial;
    if (verdict === "no_coincide") return STRIP_LINES.noCoincide;
    return STRIP_LINES.ready;
}

/**
 * What the pupil sees under this answer in LiTT, when there is something to
 * see: their own note for the user message this answer replies to. Never for
 * anybody else (the note is read with the caller's own id), never for a hint
 * or a counterpart turn, and `null` when the turn had no stance (a look-up, a
 * review task, a junior): there is no result to give.
 * A read that fails gives null: the answer never waits on its result.
 */
export async function trainingResult(
    call: McpCall,
    args: { table: "chat_messages" | "tabular_review_chat_messages"; chatId: string; assistantMessageId: string },
): Promise<Record<string, unknown> | null> {
    try {
        const { data: messages, error } = await call.db
            .from(args.table)
            .select("id, role, memory_input_message_id")
            .eq("chat_id", args.chatId);
        if (error || !messages) return null;
        const rows = messages as { id: string; role: string; memory_input_message_id: string | null }[];
        const assistant = rows.find((row) => row.id === args.assistantMessageId && row.role === "assistant");
        // The question this answer replies to is the one the row names, not the one the clock suggests.
        const asked = assistant?.memory_input_message_id ? rows.find((row) => row.id === assistant.memory_input_message_id && row.role === "user") : null;
        if (!asked) return null;
        const { data, error: noteError } = await call.db
            .from("training_turn_notes")
            .select("contrast_status, created_at, verdict, verdict_source, foundation, missing, next_step, mode")
            .eq("message_id", asked.id)
            .eq("trainee_user_id", call.principal.userId)
            .maybeSingle();
        if (noteError || !data) return null;
        const note = data as NoteRow;
        if (note.mode) return null;
        const status = effectiveContrastStatus(note.contrast_status, note.created_at);
        // Nothing to contrast (a turn with no answer to compare): nothing to say.
        if (status === "skipped") return null;
        const line = stripLine(note, status);
        return {
            status,
            line,
            ...(status === "ready" && note.missing ? { missing: untrusted(note.missing) } : {}),
            ...(status === "ready" && note.next_step ? { next_step: untrusted(note.next_step) } : {}),
            ...(status === "pending"
                ? { note: "The comparison with the person's own position is made after the answer. It appears in LiTT under the answer, and here once ready (get_chat_turn)." }
                : {}),
        };
    } catch {
        return null;
    }
}
