// LiTT training, «Tu ruta» (docs/training.md, N4): the pupil's progress toward
// junior as COUNTS of their own evidence, plus the level of each practice area.
//
// A pure function over rows already read. It reuses proposePromotions for the
// required counts and the «Sin duda» counts, so «Tu mentora también ve esto»
// is true: the pupil reads the same numbers the mentor's promotion tab does.
// It leaves out what is the mentor's to read: `blocked_by`, the proposal and
// any level suggestion. It never scores, ranks or compares people.

import type { TrainingMyProgress, TrainingMyProgressStage } from "@mike/contracts";
import { proposePromotions, type PromotionInput } from "./trainingPromotion";

/** The attempts weighed for «posturas con buen fundamento»: the last ten. */
export const PROGRESS_SOLID_WINDOW = 10;

/** A work with verification turns: its practice area, its last turn and the counts the pupil's decisions give. */
export type ProgressVerification = {
    practice: string | null;
    at: string;
    /** Findings the pupil decided. */
    decided: number;
    /** Dismissals the mentor answered «Sí era error». */
    mistakes: number;
};
export type ProgressLevel = { practice: string | null; stage: string; level: 1 | 2 };

const time = (value: string) => Date.parse(value);

export function summarizeProgress(args: {
    input: PromotionInput;
    levels: readonly ProgressLevel[];
    verification: readonly ProgressVerification[];
    hasMentor: boolean;
}): TrainingMyProgress {
    const { input, hasMentor } = args;
    const since = new Map(input.stages.map((stage) => [stage.practice, time(stage.updated_at)]));
    const stages: TrainingMyProgressStage[] = proposePromotions(input)
        .filter((proposal) => proposal.from === "pasante")
        .map((proposal) => {
            const from = since.get(proposal.practice) ?? 0;
            const inScope = (row: { practice: string | null }) => proposal.practice === null || row.practice === proposal.practice;
            const attempts = (input.turns ?? [])
                .filter((turn) => inScope(turn) && time(turn.at) >= from)
                .sort((a, b) => time(a.at) - time(b.at))
                .slice(-PROGRESS_SOLID_WINDOW);
            const verified = hasMentor ? args.verification.filter((row) => inScope(row) && time(row.at) >= from) : [];
            return {
                practice: proposal.practice,
                stage: proposal.from,
                to: "junior" as const,
                reviewed_works: proposal.reviewed_works.length,
                approved_defenses: proposal.approved_defenses.length,
                required: proposal.required,
                also_seen: {
                    solid_last: {
                        count: attempts.filter((turn) => turn.verdict === "coincide" && turn.foundation === "solid").length,
                        of: attempts.length,
                    },
                    sure: { coincided: proposal.calibration.sure_coincided, marked: proposal.calibration.sure_marked },
                    findings_reviewed: verified.reduce((sum, row) => sum + row.decided, 0),
                    discards_marked_error: verified.reduce((sum, row) => sum + row.mistakes, 0),
                },
            };
        });
    const levels = args.levels
        .filter((row) => row.stage === "pasante")
        .map(({ practice, level }) => ({ practice, level }))
        .sort((a, b) =>
            a.practice === b.practice ? 0 : a.practice === null ? -1 : b.practice === null ? 1 : a.practice.localeCompare(b.practice),
        );
    return { has_mentor: hasMentor, levels, stages };
}
