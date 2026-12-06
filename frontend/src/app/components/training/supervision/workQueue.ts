import type { TrainingLevelEntry, TrainingPupilReviewAudits, TrainingPupilWork } from "@/app/lib/mikeApi";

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

export type InboxAudit = TrainingPupilReviewAudits["audits"][number];

/**
 * Whether a cell audit waits for the mentor in «Por revisar»: the pupil (a
 * pasante or a junior) finished it and it has no evaluation yet. An open audit
 * is still the pupil's, and an expired one has nothing to evaluate.
 */
export function auditNeedsMentor(audit: InboxAudit): boolean {
    return audit.status === "complete" && !audit.evaluation;
}

/** What the inbox needs of one pupil: their works, the cell audits and the levels of their pasante stages. */
export type InboxPupil = {
    userId: string;
    works: readonly TrainingPupilWork[];
    levels: readonly TrainingLevelEntry[];
    /** The pupil's cell audits (optional: a list that could not be read leaves them out). */
    audits?: readonly InboxAudit[];
};

export type InboxItem =
    | { kind: "work"; pupilId: string; at: string; work: TrainingPupilWork }
    | { kind: "level"; pupilId: string; at: string; entry: TrainingLevelEntry }
    | { kind: "audit"; pupilId: string; at: string; audit: InboxAudit };

const KIND_ORDER = { level: 0, audit: 1, work: 2 } as const;

/**
 * The mentor's «Por revisar» (docs/training.md): works, not messages, the
 * finished cell audits and the level suggestions LiTT has, as one list, the
 * most recent first. A work is dated by its last turn, an audit by when it was
 * finished, a suggestion by the last attempt it weighs. The only order is the
 * date; a tie breaks by pupil id, so nothing ranks or compares pupils by how
 * they do.
 */
export function inboxItems(pupils: readonly InboxPupil[]): InboxItem[] {
    const items: InboxItem[] = [];
    for (const pupil of pupils) {
        for (const work of pupil.works)
            if (workNeedsMentor(work)) items.push({ kind: "work", pupilId: pupil.userId, at: work.last_note_at, work });
        for (const audit of pupil.audits ?? [])
            if (auditNeedsMentor(audit))
                items.push({ kind: "audit", pupilId: pupil.userId, at: audit.completed_at ?? audit.created_at, audit });
        for (const entry of pupil.levels) {
            const evidence = entry.suggestion?.evidence ?? [];
            if (!entry.suggestion || evidence.length === 0) continue;
            const at = evidence.reduce((latest, row) => (row.at > latest ? row.at : latest), "");
            items.push({ kind: "level", pupilId: pupil.userId, at, entry });
        }
    }
    return items.sort(
        (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.pupilId.localeCompare(b.pupilId) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
    );
}
