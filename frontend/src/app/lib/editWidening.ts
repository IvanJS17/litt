// What a lawyer decides on is the whole word or figure, not the digits the machine
// found different: the viewer marks «2,5» → «3,0» inside «$12,500.00», and the card
// says «$12,500.00» → «$13,000.00». The substitution is widened, only for the card, to
// the run of characters glued to it on each side (context_before / context_after of
// document_edits), minus the punctuation of the sentence around it.

export interface WidenableEdit {
    deleted_text: string;
    inserted_text: string;
    context_before?: string;
    context_after?: string;
}

/** A longer run is not a word or a figure (a URL, a line without spaces): leave the change as it is. */
const MAX_GLUE = 60;
const OPENING = /^[(\[{"'«“‘¿¡]+/u;
const CLOSING = /[.,;:!?)\]}"'»”’…]+$/u;

function glue(text: string | undefined, side: "left" | "right"): string {
    const run = (side === "left" ? text?.match(/\S+$/u) : text?.match(/^\S+/u))?.[0] ?? "";
    if (run.length > MAX_GLUE) return "";
    return side === "left" ? run.replace(OPENING, "") : run.replace(CLOSING, "");
}

export function widenSubstitution(edit: WidenableEdit): { before: string; after: string } {
    const texts = [edit.deleted_text, edit.inserted_text].filter((text) => text !== "");
    const left = texts.every((text) => /^\S/u.test(text)) ? glue(edit.context_before, "left") : "";
    const right = texts.every((text) => /\S$/u.test(text)) ? glue(edit.context_after, "right") : "";
    return { before: left + edit.deleted_text + right, after: left + edit.inserted_text + right };
}
