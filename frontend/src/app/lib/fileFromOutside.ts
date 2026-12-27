// What the person is told, and what the screen does, after a file from outside became a document's current
// one: an upload, a replaced file, a copy from another document or the deletion of the current version.

import { clientTranslator, showToast } from "@mike/client";
import { forgetMissedReads, rereadEditCards } from "./serverEditCards";

/** The two counts the server answers when the document had changes still to decide; neither otherwise. */
export type PendingChangesCounts = { changes_found?: number; changes_gone?: number };

/**
 * Says once what happened to the pending changes and brings the cards on screen up to date. Several
 * answers are those of files uploaded one after the other: the last says how many are still pending,
 * each how many it closed.
 */
export function afterFileFromOutside(...answers: (PendingChangesCounts | null | undefined)[]): void {
    void rereadEditCards();
    // The cards may have other numbers now: a decision taken in the document finds nothing and reads once more.
    forgetMissedReads();
    const counted = answers.filter(
        (answer): answer is Required<PendingChangesCounts> =>
            typeof answer?.changes_found === "number" && typeof answer.changes_gone === "number",
    );
    const last = counted.at(-1);
    if (!last) return;
    const found = last.changes_found;
    const gone = counted.reduce((sum, answer) => sum + answer.changes_gone, 0);
    if (found + gone === 0) return;
    const t = clientTranslator();
    showToast({
        tone: "info",
        title:
            gone === 0
                ? t("documents.pendingChanges.allFound", { count: found })
                : found === 0
                  ? t("documents.pendingChanges.noneFound", { count: gone })
                  : t("documents.pendingChanges.someFound", { total: found + gone, found, gone }),
        // That changes were closed is not said for a few seconds only: it stays until it is closed.
        ...(gone ? { durationMs: null } : {}),
    });
}
