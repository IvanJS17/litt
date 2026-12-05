// LiTT training, «Tu postura» level: when to suggest a pasante move from
// level 1 to level 2 in a practice area (docs/training.md, P11).
//
// The mentor decides, always; this only says when the evidence is there: at
// least 10 criterion attempts in that practice since the level (or the stage)
// last changed, and of the last 10, at least 8 coincided with the AI's answer
// on a solid foundation. The verdict that counts is the effective one: the
// mentor's when they corrected the AI's, and attempts with an unverified
// citation never reach this function (countedTurns leaves them out).
//
// There is never a suggestion to go down, none from level 2 and none for a
// junior. «Ahora no» hides a suggestion until 5 more attempts arrive after it.
// Computed on read from rows already read, nothing stored but the snooze date;
// it describes one person against fixed thresholds and never compares people.

import type { TrainingLevelEntry, TrainingStage } from "@mike/contracts";
import type { TrainingFoundation, TrainingVerdict } from "./trainingVerdict";

/** Criterion attempts since the level changed needed before LiTT suggests (and the size of the window weighed). */
export const LEVEL_SUGGEST_MIN_ATTEMPTS = 10;
/** Of the last LEVEL_SUGGEST_MIN_ATTEMPTS, this many must be a coincidence on a solid foundation. */
export const LEVEL_SUGGEST_SOLID_COINCIDED = 8;
/** New attempts after «Ahora no» before the suggestion comes back. */
export const LEVEL_SNOOZE_NEW_ATTEMPTS = 5;

export type LevelStage = {
    practice: string | null;
    stage: TrainingStage;
    level: 1 | 2;
    updated_at: string;
    level_updated_at: string | null;
    level_suggestion_snoozed_at: string | null;
};
/** A counted criterion attempt: `verdict` is the effective one (the mentor's wins). */
export type LevelTurn = {
    id: string;
    practice: string | null;
    at: string;
    verdict: TrainingVerdict;
    foundation: TrainingFoundation | null;
};

const time = (value: string) => Date.parse(value);

export function proposeLevelChange(input: {
    stages: readonly LevelStage[];
    turns: readonly LevelTurn[];
}): TrainingLevelEntry[] {
    const ordered = input.stages
        .filter((stage) => stage.stage === "pasante")
        // The general stage first, then the practice areas in order; one row per practice, so no ties.
        .sort((a, b) => (a.practice ?? "").localeCompare(b.practice ?? ""));
    return ordered.map((stage) => {
        const base = { practice: stage.practice, level: stage.level, attempts: 0 };
        if (stage.level !== 1) return { ...base, suggestion: null, snoozed: false };
        // A level change is not a stage change, but both restart the count.
        const since = Math.max(time(stage.updated_at), stage.level_updated_at ? time(stage.level_updated_at) : 0);
        const own = input.turns
            .filter((turn) => (stage.practice === null || turn.practice === stage.practice) && time(turn.at) >= since)
            .sort((a, b) => time(a.at) - time(b.at));
        base.attempts = own.length;
        const snoozedAt = stage.level_suggestion_snoozed_at ? time(stage.level_suggestion_snoozed_at) : null;
        const snoozed =
            snoozedAt !== null &&
            snoozedAt >= since &&
            own.filter((turn) => time(turn.at) > snoozedAt).length < LEVEL_SNOOZE_NEW_ATTEMPTS;
        if (own.length < LEVEL_SUGGEST_MIN_ATTEMPTS) return { ...base, suggestion: null, snoozed: false };
        const window = own.slice(-LEVEL_SUGGEST_MIN_ATTEMPTS);
        const solid = window.filter((turn) => turn.verdict === "coincide" && turn.foundation === "solid").length;
        if (solid < LEVEL_SUGGEST_SOLID_COINCIDED) return { ...base, suggestion: null, snoozed: false };
        if (snoozed) return { ...base, suggestion: null, snoozed: true };
        return {
            ...base,
            snoozed: false,
            suggestion: {
                to: 2,
                attempts: own.length,
                window: LEVEL_SUGGEST_MIN_ATTEMPTS,
                solid_coincided: solid,
                evidence: window.map(({ id, at }) => ({ id, at })),
            },
        };
    });
}
