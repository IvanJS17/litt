// The kind of a pasante's message (docs/training.md, "Verification tasks"): a
// criterion question owes their own approach first; a verification task
// (checking spelling, an RFC, cross-references across documents) owes none.
//
// The pasante chooses, the server decides what is allowed:
//   - a missing or unknown `message_kind` is a criterion turn, so a client that
//     does not show the choice behaves as before;
//   - verification needs the option (`training_pupils.verification_allowed`),
//     or a scope that marks it (a later card);
//   - choosing criterion is always allowed: it asks for more training, never less.
//
// The tabular review's chat has its own pair (docs/training.md, "Tabular
// review"): a question about the table is a CONSULTATION unless it asks for
// judgment, which is a criterion turn.
//   - a consultation owes nothing and asks for no findings; it needs the
//     option only where the rules propose criterion (the pupil is skipping a
//     position on a judgment question), never where they propose consultation;
//   - an older client's `verification` is read as a consultation there, and a
//     client that names no kind keeps getting criterion, as before;
//   - the assistant's chat and the matter chat have a consultation too, for a
//     pure look-up question only («¿Cuál es la renta mensual?»): the rules
//     propose it when the message has a look-up word and no judgment word and
//     no review verb, and criterion otherwise. It is validated exactly as in
//     the tabular chat (a consultation of what the rules propose as criterion
//     needs the option). The assistant's default stays criterion;
//   - `consultation` means nothing in Word: no choice at all.
//
// A matter (or a type of request) that a mentor, owner or admin marked
// «revisión» changes only the DEFAULT of a turn there (lib/trainingReviewMarks.ts):
// a review task in the assistant and the matter chat, a consultation in the
// tabular chat, when the body names no kind. The pupil still switches with one
// click (the client then names `criterion`), and it applies only to a pupil
// whose mentor left them the option: removing it wins over the mark.
// The server also recomputes what the fixed rules propose and records it with
// the turn, so the proposal is measured without believing the client.

import { resolveReviewMark } from "../trainingReviewMarks";
import { proposeAssistantKind, proposeMessageKind, proposeTabularKind } from "./kind";
import type { Db } from "../supabase";
import type {
    TrainingBehavior,
    TrainingKindProposal,
    TrainingMessageKind,
    TrainingTurnFailure,
} from "./types";

export const TRAINING_VERIFICATION_NOT_ALLOWED_CODE = "training_verification_not_allowed";
/** A consultation of a question that asks for judgment, where the mentor removed the option of skipping a position. */
export const TRAINING_CONSULTATION_NOT_ALLOWED_CODE = "training_consultation_not_allowed";

/** The kind a request names: null when it names none (or something else). */
export function readMessageKind(value: unknown): TrainingMessageKind | null {
    return value === "criterion" || value === "verification" || value === "consultation" ? value : null;
}

/**
 * The organization of a pasante's pupil row decides the option. A pupil row
 * is what a stage hangs from, so a missing row cannot happen outside tests;
 * it reads as the column's default (allowed). A failed read throws, like the
 * stage's: the turn never goes on without knowing what it may do.
 */
export async function readVerificationAllowed(db: Db, orgId: string, userId: string): Promise<boolean> {
    const { data, error } = await db
        .from("training_pupils")
        .select("verification_allowed")
        .eq("org_id", orgId)
        .eq("trainee_user_id", userId)
        .maybeSingle();
    if (error) throw error;
    return (data as { verification_allowed?: unknown } | null)?.verification_allowed !== false;
}

/**
 * What the server proposes for a message. The server does not know the
 * person's language, so it asks both lists and proposes verification when
 * either does; the composer, which knows the locale, shows its own.
 */
function proposeOnServer(text: string, fileCount: number): TrainingKindProposal {
    const es = proposeMessageKind({ text, fileCount, locale: "es-MX" });
    const proposal = es.kind === "verification" ? es : proposeMessageKind({ text, fileCount, locale: "en-US" });
    return { kind: proposal.kind, by: "rules", scopeId: null, signals: proposal.signals };
}

/**
 * What the server proposes for a tabular chat's message: criterion when either
 * language's judgment words are there, a consultation otherwise.
 */
function proposeTabularOnServer(text: string, fileCount: number): TrainingKindProposal {
    const es = proposeTabularKind({ text, fileCount, locale: "es-MX" });
    const proposal = es.kind === "criterion" ? es : proposeTabularKind({ text, fileCount, locale: "en-US" });
    return { kind: proposal.kind, by: "rules", scopeId: null, signals: proposal.signals };
}

/**
 * What the server proposes for the assistant's message (general and matter
 * chat): a review task when either language's rules say so; a consultation
 * only when a look-up word is there and neither language finds a judgment word
 * or a review verb; criterion otherwise.
 */
function proposeAssistantOnServer(text: string, fileCount: number): TrainingKindProposal {
    const both = [proposeAssistantKind({ text, fileCount, locale: "es-MX" }), proposeAssistantKind({ text, fileCount, locale: "en-US" })];
    const [es] = both;
    const review = both.find((p) => p.kind === "verification");
    const holdsBack = both.find((p) => p.signals.judgment.length > 0 || p.signals.verbs.length > 0);
    const proposal = review ?? holdsBack ?? both.find((p) => p.kind === "consultation") ?? es;
    return { kind: proposal.kind, by: "rules", scopeId: null, signals: proposal.signals };
}

const CONSULTATION_NOT_ALLOWED: TrainingTurnFailure = {
    ok: false,
    status: 400,
    code: TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
    detail: "Tu mentor no tiene habilitado saltar tu postura en preguntas de criterio. Fija tu postura y envía de nuevo.",
};

const NOT_ALLOWED: TrainingTurnFailure = {
    ok: false,
    status: 400,
    code: TRAINING_VERIFICATION_NOT_ALLOWED_CODE,
    detail: "Tu mentor no tiene habilitada la tarea de revisión para ti. Haz tu pregunta como pregunta de criterio.",
};

export const kindBehavior: TrainingBehavior = async (resolved, plan) => {
    // Verification is a pasante's kind: a junior or a person with no stage
    // takes the same turn as before, whatever the body says.
    if (resolved.stage !== "pasante" || !resolved.orgId) return plan;
    const allowed = await readVerificationAllowed(resolved.db, resolved.orgId, resolved.userId);
    // The mark is the mentor's, and the option the mentor's too: without the option the mark is not applied.
    const mark = allowed ? await resolveReviewMark(resolved.db, { orgId: resolved.orgId, projectId: resolved.projectId, userId: resolved.userId }) : null;
    if (resolved.surface === "tabular") {
        const rules = proposeTabularOnServer(resolved.message.text, resolved.message.fileCount);
        // A judgment question about the table is routine work in a marked matter: it owes no position by default.
        const tabular: TrainingKindProposal = mark && rules.kind === "criterion" ? { ...rules, kind: "consultation", by: "scope", scopeId: mark.id } : rules;
        const wanted = readMessageKind(resolved.body.messageKind);
        // A consultation of a message that asks for judgment skips a position:
        // that is the option the mentor may remove. A consultation of one that
        // does not is not judgment, so it owes nothing whatever the option says.
        const consulting = wanted === "consultation" || wanted === "verification";
        if (consulting && rules.kind === "criterion" && !allowed) return CONSULTATION_NOT_ALLOWED;
        const byDefault = mark && wanted !== "criterion";
        return { ...plan, kind: consulting || byDefault ? "consultation" : "criterion", kindProposal: tabular };
    }
    // The assistant's chats (general and matter) also have a consultation, for a look-up question.
    const assistant = resolved.surface === "chat" || resolved.surface === "project_chat";
    const rules = assistant
        ? proposeAssistantOnServer(resolved.message.text, resolved.message.fileCount)
        : proposeOnServer(resolved.message.text, resolved.message.fileCount);
    // Without the option the rules stop proposing a review task (a scope would still).
    const afterOption: TrainingKindProposal = allowed || rules.kind !== "verification" ? rules : { ...rules, kind: "criterion" };
    // A mark turns a judgment proposal into a review task (a look-up consultation stays one: it owes nothing already).
    const kindProposal: TrainingKindProposal = mark && afterOption.kind === "criterion" ? { ...afterOption, kind: "verification", by: "scope", scopeId: mark.id } : afterOption;
    const named = readMessageKind(resolved.body.messageKind);
    if (assistant && named === "consultation") {
        // As in the tabular chat: a consultation of what the rules propose as
        // criterion skips a position, which is the option the mentor may remove.
        if (kindProposal.kind === "criterion" && !allowed) return CONSULTATION_NOT_ALLOWED;
        return { ...plan, kind: "consultation", kindProposal };
    }
    // «consultation» is no choice elsewhere (Word).
    const chosen = named === "consultation" ? null : named;
    if (chosen === "verification" && !allowed) return NOT_ALLOWED;
    // The default of a marked matter is what the mark proposes; everywhere else it is a criterion turn.
    return { ...plan, kind: chosen ?? (mark ? kindProposal.kind : "criterion"), kindProposal };
};
