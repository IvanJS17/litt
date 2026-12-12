// A decision on a proposed change that the server did not take is told on the card in
// one calm sentence: gray when it is a refusal or a conflict (nothing to retry), amber
// for anything that may pass. Never red, never the raw error.

import { describeError } from "@/app/lib/userFacingError";

export interface DecisionFailure {
    message: string;
    tone: "gray" | "amber";
}

export function describeDecisionFailure(error: unknown): DecisionFailure {
    const described = describeError(error);
    return {
        message: described.message,
        tone: described.kind === "forbidden" || described.kind === "conflict" ? "gray" : "amber",
    };
}
