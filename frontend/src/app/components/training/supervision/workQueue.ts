import type { TrainingPupilWork } from "@/app/lib/mikeApi";

/**
 * Whether a work waits for the mentor in «Por revisar»: its notes have no
 * reviewed summary yet (or there is new work since), or the server says its
 * verification turns need them (a dismissal without a verdict, or a reason the
 * mentor has not marked reviewed). Never a score: nothing ranks or compares.
 */
export function workNeedsMentor(work: TrainingPupilWork): boolean {
    const notesWait = work.notes > 0 && (!work.review?.reviewed_at || work.has_new_work);
    return notesWait || !!work.verification?.needs_mentor;
}
