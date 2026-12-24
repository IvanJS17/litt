// Who a Word comment is for, and the mark that says so inside the comment itself:
// «[Interno]» (the firm only) or «[Cliente]» (the firm and the client) as the
// first text of the comment; a comment with no mark is for whoever receives the
// file. This is the one place that writes and reads the mark: the comment
// writer, the structured reader, the export filter and the reasons of an export
// all ask here. Pure data: the API and the parser process both import it.

import type { UiLocale } from "@mike/contracts";

/** `internal`: the firm only. `client`: firm and client. `counterparty`: anyone who receives the file. */
export const COMMENT_AUDIENCES = ["internal", "client", "counterparty"] as const;
export type CommentAudience = (typeof COMMENT_AUDIENCES)[number];
/** The audiences a comment can be restricted to; `counterparty` writes no mark. */
export type CommentMark = Exclude<CommentAudience, "counterparty">;

const WORDS: Record<UiLocale, Record<CommentMark, string>> = {
    "es-MX": { internal: "Interno", client: "Cliente" },
    "en-US": { internal: "Internal", client: "Client" },
};

/** What goes before the text of a comment written for `audience` ("" for `counterparty`). */
export function audiencePrefix(audience: CommentAudience, locale: UiLocale): string {
    return audience === "counterparty" ? "" : `[${WORDS[locale][audience]}] `;
}

// Both languages, any case. Spaces and invisible format characters before the mark do not hide it.
const MARK = /^[\s\p{Cf}]*\[(interno|internal|cliente|client)\]/iu;

/** The mark a comment (or a reason) starts with, or null. */
export function commentMarkOf(text: string): CommentMark | null {
    const word = MARK.exec(text)?.[1].toLowerCase();
    if (!word) return null;
    return word.startsWith("intern") ? "internal" : "client";
}

/** Whether a file made for `reader` may carry a text with this mark. */
export function mayRead(reader: CommentAudience, mark: CommentMark | null): boolean {
    if (mark === null || reader === "internal") return true;
    return reader === "client" && mark === "client";
}
