// "Tu turno primero": a pasante's criterion turn carries their own approach
// first, unless an urgency pass lifts the requirement, the turn is a
// verification task, or the pasante's level asks for less (docs/training.md).

import { checkTrainingTurn } from "../training";
import type { TrainingStage } from "@mike/contracts";
import type { TrainingMessageKind, TrainingTurnFailure } from "./types";

/**
 * Whether a turn owes the pasante's own approach. Pure: the one rule the
 * server, `GET /training/stage` and the record of the turn share.
 *
 * Level 2 asks for it only on the first criterion question of a chat; the
 * later ones leave it voluntary.
 */
export function owesAttempt(args: {
    stage: TrainingStage | null;
    passActive: boolean;
    kind: TrainingMessageKind;
    level: 1 | 2;
    chatHasCriterionAttempt: boolean;
}): boolean {
    return (
        args.stage === "pasante" &&
        !args.passActive &&
        args.kind === "criterion" &&
        (args.level === 1 || !args.chatHasCriterionAttempt)
    );
}

/**
 * The attempt a turn carries given the stage the turn check applies (none
 * while a pass is in force or when the turn owes none), or the 400 that
 * refuses it.
 */
export function applyAttempt(
    effectiveStage: TrainingStage | null,
    attempt: unknown,
): { ok: true; attempt: string | null } | TrainingTurnFailure {
    return checkTrainingTurn(effectiveStage, attempt);
}
