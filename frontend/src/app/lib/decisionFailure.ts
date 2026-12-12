// A decision on a proposed change that the server did not take is told on the card in
// one calm sentence: gray when it is a refusal or a conflict (nothing to retry), amber
// for anything that may pass. Never red, never the raw error.

import { clientTranslator } from "@mike/client";
import { MikeApiError } from "@/app/lib/mikeApi";
import { describeError } from "@/app/lib/userFacingError";

export interface DecisionFailure {
    message: string;
    tone: "gray" | "amber";
}

/** The server's status and code, without its sentence (written in English, for developers). */
function withoutServerWords(error: unknown): unknown {
    if (error instanceof MikeApiError) return { status: error.status, code: error.code };
    return error;
}

export function describeDecisionFailure(error: unknown): DecisionFailure {
    // The line is built from the status and the code only: describeError keeps the
    // server's words for a 4xx without a code, and those words are English.
    const described = describeError(withoutServerWords(error));
    // A refusal without a code has no sentence in the catalog about THIS action.
    const message =
        described.kind === "forbidden" && !described.code
            ? clientTranslator()("assistant.editCard.decisionForbidden")
            : described.message;
    return {
        message,
        tone: described.kind === "forbidden" || described.kind === "conflict" ? "gray" : "amber",
    };
}
