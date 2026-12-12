// What a lawyer decides on is the whole word or figure, not the digits the machine found
// different: the viewer marks «2,5» → «3,0» inside «$12,500.00», and the card says
// «$12,500.00» → «$13,000.00».
//
// The card does NOT work that out. The server's rewriter knows the paragraph's real text around
// the minimal diff and sends the widened pair (`display_deleted` / `display_inserted`, only for
// a substitution). Guessing from the agent's `context_before` / `context_after` was wrong twice:
// that context surrounds what the agent searched, not the diff (the card read «$2,5» → «$3,0»),
// and gluing a word to an insertion painted it as a replacement. A change from before the server
// sent them is shown as the plain minimal diff, never widened by a guess.

export interface ShownEdit {
    deleted_text: string;
    inserted_text: string;
    display_deleted?: string;
    display_inserted?: string;
}

export function shownChange(edit: ShownEdit): { before: string; after: string } {
    if (edit.display_deleted !== undefined && edit.display_inserted !== undefined) {
        return { before: edit.display_deleted, after: edit.display_inserted };
    }
    return { before: edit.deleted_text, after: edit.inserted_text };
}
