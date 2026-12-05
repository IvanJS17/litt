// «Tu ruta» (docs/training.md, N4): what GET /training/me/supervision adds, the
// pupil's progress toward junior and their level per practice area.
//
// The numbers are the ones the pupil's CURRENT mentor sees in the promotion
// tab, read through the mentor's eyes (what the mentor cannot open does not
// count). Without a mentor nobody reads the learning data, so nothing of the
// mentor's is counted; the pupil's own attempts, read through their own
// access, still are. No `blocked_by`, no proposal, no level suggestion.

import type { TrainingMyProgress } from "@mike/contracts";
import { ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { summarizeProgress, type ProgressVerification } from "../../lib/trainingProgress";
import { projectLens, type Viewer } from "./trainingSupervision.lens";
import { loadPromotionInput } from "./trainingSupervision.promotion";
import { currentMentor } from "./trainingSupervision.reviews";
import { groupVerification, loadFindingStates, loadVerificationKinds } from "./trainingSupervision.verification";

async function loadVerificationCounts(db: Db, viewer: Viewer): Promise<ServiceResult<ProgressVerification[]>> {
    const kinds = await loadVerificationKinds(db, { orgId: viewer.orgId, traineeId: viewer.traineeId });
    if (!kinds.ok) return kinds;
    const states = await loadFindingStates(db, kinds.data.map((kind) => kind.id));
    if (!states.ok) return states;
    const lens = projectLens(db, viewer);
    const counts: ProgressVerification[] = [];
    for (const work of groupVerification(kinds.data, states.data)) {
        const sight = await lens.work({ surface: work.surface, chatId: work.chatId });
        if (!sight.place || !sight.open) continue;
        counts.push({
            practice: await lens.practice(sight.place.projectId),
            at: work.lastAt,
            decided: work.verification.decided,
            mistakes: work.verification.mistakes,
        });
    }
    return ok(counts);
}

export async function getMyProgress(
    db: Db,
    args: { orgId: string; traineeId: string; traineeEmail: string | null },
): Promise<ServiceResult<TrainingMyProgress>> {
    const mentor = await currentMentor(db, args.orgId, args.traineeId);
    if (!mentor.ok) return mentor;
    const viewer: Viewer = mentor.data
        ? { orgId: args.orgId, traineeId: args.traineeId, actorId: mentor.data.id, actorEmail: mentor.data.email }
        : { orgId: args.orgId, traineeId: args.traineeId, actorId: args.traineeId, actorEmail: args.traineeEmail };
    const loaded = await loadPromotionInput(db, viewer);
    if (!loaded.ok) return loaded;
    const hasMentor = mentor.data !== null;
    // With no mentor nobody reads the defenses and reviews: none is counted.
    const input = hasMentor ? loaded.data.input : { ...loaded.data.input, defenses: [], reviews: [] };
    const verification = hasMentor ? await loadVerificationCounts(db, viewer) : ok<ProgressVerification[]>([]);
    if (!verification.ok) return verification;
    return ok(
        summarizeProgress({ input, levels: loaded.data.levelStages, verification: verification.data, hasMentor }),
    );
}
