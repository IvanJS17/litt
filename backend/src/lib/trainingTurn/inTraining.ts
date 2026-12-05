// Whether the person holds a training stage at all (pasante or junior) in a
// scope: the raw stage, never the urgency pass, which lifts a turn's
// requirement only. Used where a surface withholds a tool from every person
// in training. A read failure throws, so the caller fails the turn closed.

import type { Db } from "../supabase";
import { resolveTrainingStage, type TrainingScope } from "../training";

export async function isInTraining(db: Db, userId: string, scope: TrainingScope): Promise<boolean> {
    return (await resolveTrainingStage(db, userId, scope)) !== null;
}
