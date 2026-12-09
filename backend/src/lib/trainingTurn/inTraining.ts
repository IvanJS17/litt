// Whether the person is in training in a scope (a stage, or a mentor assigned:
// the one definition, isTrainingMember): never the urgency pass, which lifts a
// turn's requirement only. Used where a surface withholds a tool from every person
// in training. A read failure throws, so the caller fails the turn closed.

import type { Db } from "../supabase";
import { isTrainingMember, type TrainingScope } from "../training";

export async function isInTraining(db: Db, userId: string, scope: TrainingScope): Promise<boolean> {
    return scope.orgId ? isTrainingMember(db, userId, scope.orgId) : false;
}
