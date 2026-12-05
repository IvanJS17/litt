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
// The server also recomputes what the fixed rules propose and records it with
// the turn, so the proposal is measured without believing the client.

import { proposeMessageKind } from "./kind";
import type { Db } from "../supabase";
import type {
    TrainingBehavior,
    TrainingKindProposal,
    TrainingMessageKind,
    TrainingTurnFailure,
} from "./types";

export const TRAINING_VERIFICATION_NOT_ALLOWED_CODE = "training_verification_not_allowed";

/** The kind a request names: null when it names none (or something else). */
export function readMessageKind(value: unknown): TrainingMessageKind | null {
    return value === "criterion" || value === "verification" ? value : null;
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
    const rules = proposeOnServer(resolved.message.text, resolved.message.fileCount);
    // Without the option the rules stop proposing it (a scope would still).
    const kindProposal: TrainingKindProposal = allowed ? rules : { ...rules, kind: "criterion" };
    const chosen = readMessageKind(resolved.body.messageKind);
    if (chosen === "verification" && !allowed) return NOT_ALLOWED;
    return { ...plan, kind: chosen ?? "criterion", kindProposal };
};
