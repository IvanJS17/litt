// The single wiring of a training turn (docs/training.md, docs/backend-architecture.md).
//
// Chat, project chat, Word and tabular review each take a turn the same way:
// resolve the author's stage, check what the stage requires of the message,
// record the private note once the user message is saved, and settle the
// contrast once the answer is durable. They call these three functions; a
// training behavior is a file in this folder and one line in BEHAVIORS.
//
// Layering: this is `lib/`, so it imports nothing from `modules/`.

import type { Db } from "../supabase";
import {
    resolveTrainingLevel,
    resolveWordTrainingStage,
    type TrainingScope,
} from "../training";
import { resolveTurnTraining } from "../trainingPass";
import {
    createPendingTurnNote,
    createTurnKind,
    launchTurnContrast,
    type CreatedTurnNote,
} from "../trainingNotes";
import type { UserApiKeys } from "../llm";
import { launchCounterpartClose } from "../trainingCounterpart";
import { accountabilityHook, isAccountable } from "./accountability";
import { applyAttempt, owesAttempt } from "./attempt";
import { chatHoldsAttempt } from "./level";
import { withFirmCriteria } from "./criteria";
import { readTrainingBody } from "./body";
import { confidenceBehavior } from "./confidence";
import { kindBehavior } from "./messageKind";
import { modesBehavior, noteChatOf } from "./modes";
import { hasUnverifiedCitation } from "./unverified";
import { methodologyBehavior } from "./methodology";
import { verificationBehavior } from "./verification";
import type {
    ResolvedTurn,
    TrainingBehavior,
    TrainingEnginePlan,
    TrainingSurface,
    TrainingTurnFailure,
    TrainingTurnOutcome,
    TrainingTurnPlan,
} from "./types";

export { readTrainingBody } from "./body";
export { isInTraining } from "./inTraining";
export { continuationMessages, storedFilesOnly } from "./continuation";
export { TRAINING_CONFIDENCE_REQUIRED_CODE } from "./confidence";
export {
    availableModes,
    noteChatOf,
    TRAINING_COUNTERPART_DONE_CODE,
    TRAINING_HINT_LIMIT_CODE,
    TRAINING_MODE_NOT_ALLOWED_CODE,
} from "./modes";
export { hasUnverifiedCitation } from "./unverified";
export { createAnswerHold, readHeldStance, type AnswerHold } from "./hold";
export { owesAttempt } from "./attempt";
export { chatHoldsAttemptAnywhere } from "./level";
export {
    readMessageKind,
    readVerificationAllowed,
    TRAINING_CONSULTATION_NOT_ALLOWED_CODE,
    TRAINING_VERIFICATION_NOT_ALLOWED_CODE,
} from "./messageKind";
export { FINDINGS_FENCE_LABEL, FINDINGS_LIMITS, readFindingsBlock } from "./verification";
export { criteriaOpen, resolveCriteriaDelegation, unreadableSubagentRoutes } from "./criteriaContrast";
export type {
    CriteriaDelegation,
    CriteriaRun,
    TrainingBody,
    TrainingConfidence,
    TrainingEnginePlan,
    TrainingMode,
    TrainingSurface,
    TrainingTurnFailure,
    TrainingTurnPlan,
} from "./types";

type Resolved = ResolvedTurn;
type Behavior = TrainingBehavior;

const attemptBehavior: Behavior = async (resolved, plan) => {
    // An urgency pass lifts the requirement, not the stage.
    const turnStage = resolved.passActive ? null : resolved.stage;
    // Only a pasante's criterion question at level 2 reads the chat: the first
    // one owes the approach, the later ones leave it voluntary.
    const asksLess = turnStage === "pasante" && plan.kind === "criterion" && plan.level === 2;
    const chatHasCriterionAttempt = asksLess ? await holdsAttempt(resolved) : false;
    const attemptOwed = owesAttempt({
        stage: resolved.stage,
        passActive: resolved.passActive,
        kind: plan.kind,
        level: plan.level,
        chatHasCriterionAttempt,
    });
    // A verification task owes none and ignores any that comes with it.
    // A voluntary approach (level 2, later question) is held to the same
    // rules as an owed one when it comes, and is simply none when it does not.
    const voluntary = asksLess && !attemptOwed && typeof resolved.body.attempt === "string" && resolved.body.attempt.trim() !== "";
    const checked = attemptOwed || voluntary ? "pasante" : turnStage === "pasante" ? null : turnStage;
    // «Mientras LiTT trabaja»: a turn that owes the stance may be sent with the
    // question alone. The server makes the answer and holds it until the stance
    // is stored (PUT /training-notes/turns/:messageId/attempt). A stance that
    // comes with the question is taken as before.
    if (attemptOwed && canHoldAnswer(resolved) && !hasText(resolved.body.attempt)) {
        return {
            ...plan,
            attemptOwed,
            holdAnswer: true,
            // Only restricts: nothing that writes, asks or delegates may carry
            // the held answer out through a side door.
            toolPolicy: { ...plan.toolPolicy, allowDocumentMutation: false, includeAskInputs: false, noSubagents: true },
        };
    }
    // Closing a round asks for no stance of its own, at level 1 either: the
    // round's turns carry the defenses that are contrasted (./modes.ts). One that
    // does bring a stance is taken as before.
    if (attemptOwed && resolved.body.mode === "counterpart_close" && !hasText(resolved.body.attempt)) {
        return { ...plan, attempt: null, attemptOwed: false };
    }
    const check = applyAttempt(checked, resolved.body.attempt);
    return check.ok ? { ...plan, attempt: check.attempt, attemptOwed } : check;
};

const hasText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

/** Whether this request may send the question first: it says so, the server keeps the chat, and it is a plain turn (no mode). */
function canHoldAnswer(resolved: Resolved): boolean {
    return (
        resolved.body.attemptLater === true &&
        resolved.persisted &&
        resolved.surface !== "word" &&
        (resolved.body.mode === undefined || resolved.body.mode === null || resolved.body.mode === "")
    );
}

/** Whether the chat this turn continues already holds the pasante's approach. */
async function holdsAttempt(resolved: Resolved): Promise<boolean> {
    // A chat the server keeps no notes of (Word on the device): the body is all there is.
    if (!resolved.persisted) return (resolved.message.priorUserTurns ?? 0) > 0;
    const chat = noteChatOf(resolved.surface, resolved.chatId);
    return chat ? chatHoldsAttempt(resolved.db, { userId: resolved.userId, ...chat }) : false;
}

const firmCriteriaBehavior: Behavior = (resolved, plan) => withFirmCriteria(plan, resolved.stage, resolved.orgId);

// A junior's answer is held to account after the turn (./accountability.ts).
const accountabilityBehavior: Behavior = (resolved, plan) =>
    isAccountable(resolved.stage, resolved.orgId)
        ? { ...plan, afterTurn: [...plan.afterTurn, accountabilityHook] }
        : plan;

/** One line per behavior; later cards add theirs here. */
// Order matters: modesBehavior is last. A mode only restricts, so it sees the
// plan the others built and takes back anything that would write or widen
// (methodology included); no earlier behavior can undo a mode's limits.
const BEHAVIORS: readonly Behavior[] = [
    // The kind comes first: what a turn owes depends on it.
    kindBehavior,
    attemptBehavior,
    confidenceBehavior,
    accountabilityBehavior,
    // A pasante's verification turn closes with findings and reads them after.
    verificationBehavior,
    methodologyBehavior,
    firmCriteriaBehavior,
    modesBehavior,
];

/**
 * Resolves the author's stage and applies every behavior. A refusal is the
 * 400 the surface returns as is; a stage read failure throws, so the surface
 * answers its own internal error and never skips what the stage requires.
 *
 * `scope` is ignored for Word: a Word chat has no organization or project,
 * so the one Word rule decides (resolveWordTrainingStage).
 */
export async function beginTrainingTurn(
    db: Db,
    args: {
        surface: TrainingSurface;
        userId: string;
        scope: TrainingScope;
        /** The request body, or what readTrainingBody returned for it. */
        body: unknown;
        /** What the new message says: its text and how many documents it carries (the fixed rules of the kind read it). */
        message?: { text: string; fileCount: number; priorUserTurns?: number };
        /** The chat the turn continues, if the surface already keeps one (a hint's rung is counted from its notes). */
        chatId?: string | null;
        /** False when the server keeps no transcript or notes of this chat (Word with local storage). */
        persisted?: boolean;
    },
): Promise<{ ok: true; plan: TrainingTurnPlan } | TrainingTurnFailure> {
    const body = readTrainingBody(args.body);
    const common = {
        message: args.message ?? { text: "", fileCount: 0 },
        db,
        userId: args.userId,
        chatId: args.chatId ?? null,
        persisted: args.persisted !== false,
    };
    let resolved: Resolved;
    if (args.surface === "word") {
        const { stage, orgId } = await resolveWordTrainingStage(db, args.userId);
        const level = stage === "pasante" && orgId ? await resolveTrainingLevel(db, args.userId, { orgId }) : 1;
        resolved = { ...common, surface: args.surface, body, stage, passActive: false, level, orgId, projectId: null };
    } else {
        const turn = await resolveTurnTraining(db, args.userId, args.scope);
        const level = turn.stage === "pasante" ? await resolveTrainingLevel(db, args.userId, args.scope) : 1;
        resolved = {
            ...common,
            surface: args.surface,
            body,
            stage: turn.stage,
            passActive: turn.passActive,
            level,
            orgId: args.scope.orgId,
            projectId: args.scope.projectId ?? null,
        };
    }
    let plan: TrainingTurnPlan = {
        surface: resolved.surface,
        stage: resolved.stage,
        passActive: resolved.passActive,
        kind: "criterion",
        level: resolved.level,
        attemptOwed: false,
        kindProposal: null,
        attempt: null,
        holdAnswer: false,
        confidence: null,
        mode: null,
        step: null,
        orgId: resolved.orgId,
        toolPolicy: {},
        afterTurn: [],
    };
    for (const behavior of BEHAVIORS) {
        const next = await behavior(resolved, plan);
        if ("ok" in next) return next;
        plan = next;
    }
    return { ok: true, plan };
}

/** The `trainingPlan` argument of runLLMStream; undefined while a plan asks nothing of the engine. */
export function trainingEnginePlan(plan: TrainingTurnPlan | null | undefined): TrainingEnginePlan | undefined {
    if (!plan) return undefined;
    const enginePlan: TrainingEnginePlan = {
        ...(plan.systemAddendum ? { systemAddendum: plan.systemAddendum } : {}),
        ...plan.toolPolicy,
    };
    return Object.keys(enginePlan).length > 0 ? enginePlan : undefined;
}

/**
 * Records the private note of a turn, pending, once the user message is
 * saved, and the kind of a pasante's turn. No note when the turn carries no
 * attempt; nothing at all when it has no organization or the message was not
 * persisted (a local-only Word chat keeps nothing).
 */
export async function recordTrainingNote(
    db: Db,
    args: {
        plan: TrainingTurnPlan;
        userId: string;
        chatId: string;
        messageId: string | null | undefined;
    },
): Promise<{ ok: true; note: CreatedTurnNote | null } | { ok: false; error: unknown }> {
    const { plan, messageId } = args;
    if (!plan.orgId || !messageId) return { ok: true, note: null };
    const surface = plan.surface === "project_chat" ? "chat" : plan.surface;
    let note: CreatedTurnNote | null = null;
    if (plan.attempt) {
        const created = await createPendingTurnNote(db, {
            surface,
            orgId: plan.orgId,
            traineeUserId: args.userId,
            chatId: args.chatId,
            messageId,
            attempt: plan.attempt,
            confidence: plan.confidence,
            mode: plan.mode,
            step: plan.step,
            // Pending until the turn is delivered: a counterpart turn has
            // no answer to contrast, so finishTrainingTurn settles it as skipped,
            // and the ladder (lib/trainingHint.ts) counts only those. The close of
            // a round is contrasted with its own sections.
            contrastStatus: "pending",
        });
        if (!created.ok) return created;
        note = created.note;
    }
    // A pasante's turn leaves its kind with or without an approach: a
    // verification task has no note, and the supervision of such work reads this.
    if (plan.stage === "pasante" && plan.kindProposal) {
        const recorded = await createTurnKind(db, {
            surface,
            orgId: plan.orgId,
            traineeUserId: args.userId,
            chatId: args.chatId,
            messageId,
            kind: plan.kind,
            proposal: plan.kindProposal,
            level: plan.level,
            attemptOwed: plan.attemptOwed,
            attemptGiven: !!plan.attempt && !plan.attemptInherited,
        });
        if (!recorded.ok) return recorded;
    }
    return { ok: true, note };
}

/**
 * Settles a turn once its final answer is durable: the pasante's private
 * contrast is produced aside from the turn, with the conversation's own model
 * and credential. It cannot fail the turn. `completed` is false when the turn
 * ended in an error event (or its answer was not saved).
 */
export function finishTrainingTurn(
    db: Db,
    args: {
        plan: TrainingTurnPlan | null;
        note: CreatedTurnNote | null;
        completed: boolean;
        answer: string;
        model: string;
        apiKeys?: UserApiKeys;
        /**
         * The citations persisted with the answer, whichever shape the
         * surface keeps them in. One the server could not verify makes the
         * note answer_unverified: such a turn does not count as evidence.
         */
        citations?: unknown;
        /** The saved turn, for the hooks; omit when nothing was saved. */
        turn?: {
            userId: string;
            chatId: string;
            messageId: string | null | undefined;
            /** See TrainingTurnOutcome.recordEgress; the route of the turn. */
            recordEgress: TrainingTurnOutcome["recordEgress"];
        };
    },
): void {
    if (!args.completed) return;
    // A delivered counterpart turn has nothing to contrast: it counts from here on, and not before.
    if (args.note && args.plan?.mode === "counterpart") {
        const noteId = args.note.id;
        void Promise.resolve(
            db.from("training_turn_notes").update({ contrast_status: "skipped" }).eq("id", noteId).eq("contrast_status", "pending"),
        ).then(
            (result) => {
                if (result?.error) console.warn("[training] mode note not settled", { noteId, error: result.error });
            },
            (error) => console.warn("[training] mode note not settled", { noteId, error }),
        );
    }
    // A counterpart turn has no answer to compare with: its note is
    // already skipped. The close of a round is contrasted with its own sections.
    const counterpartUsage = args.turn
        ? { userId: args.turn.userId, orgId: args.plan?.orgId ?? null, surface: "training" as const }
        : null;
    if (args.note && args.plan?.mode === "counterpart_close") {
        launchCounterpartClose(db, {
            noteId: args.note.id,
            attempts: args.plan.roundAttempts ?? [args.note.attempt],
            answer: args.answer,
            model: args.model,
            apiKeys: args.apiKeys,
            chatId: args.turn?.chatId,
            usage: counterpartUsage,
        });
    } else if (args.note && !args.plan?.mode) {
        launchTurnContrast(db, {
            noteId: args.note.id,
            attempt: args.note.attempt,
            answer: args.answer,
            model: args.model,
            apiKeys: args.apiKeys,
            answerUnverified: hasUnverifiedCitation(args.citations),
            chatId: args.turn?.chatId,
            usage: counterpartUsage,
        });
    }
    if (args.plan) {
        const outcome =
            args.turn?.messageId
                ? {
                      db,
                      userId: args.turn.userId,
                      chatId: args.turn.chatId,
                      messageId: args.turn.messageId,
                      answer: args.answer,
                      model: args.model,
                      apiKeys: args.apiKeys,
                      recordEgress: args.turn.recordEgress,
                  }
                : null;
        for (const hook of args.plan.afterTurn) {
            // A hook never fails the turn.
            try {
                void Promise.resolve(hook({ plan: args.plan, completed: args.completed, outcome })).catch(() => {});
            } catch {
                // Ignored: see above.
            }
        }
    }
}
