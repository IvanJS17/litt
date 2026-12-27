// What the API and the isolated parser process agree on for a Word edit: the
// request, the summary, the validation of a format edit and the packed answer.
// Pure data and checks: this file opens no Word package and imports no engine,
// so the API may import it. The work is in docxEdit.ts (parser process only).

import type { UiLocale } from "@mike/contracts";
import { COMMENT_AUDIENCES, commentMarkOf, type CommentAudience } from "./docxAudience";
import type { OtherTrackedMarks } from "./docxInventory";
import type { DocxComment } from "./docxNotes";
import type { AppliedChange, EditError, EditInput } from "./docxTrackedChanges";
import { xmlTextProblem } from "./xmlText";

export const MAX_TEXT_EDITS = 200;
export const MAX_FORMAT_EDITS = 100;
export const MAX_PARAGRAPH_EDITS = 50;
export const MAX_ROW_EDITS = 50;
/** The most texts a new row takes: Word's own limit of columns. */
export const MAX_ROW_CELLS = 63;
export const MAX_COMMENT_EDITS = 30;
/** A comment is a note on a passage, not a document: bounded, plain text. */
export const MAX_COMMENT_CHARS = 2000;
/** Initials Word shows for a comment the assistant wrote. */
export const ASSISTANT_COMMENT_INITIALS = "LiTT";
const MAX_COMMENT_AUTHOR_CHARS = 120;
export const MAX_PARAGRAPH_CHARS = 5000;
const MAX_LOCATOR_CHARS = 400;
const MAX_FONT_NAME_CHARS = 80;

/** One format change: font, size, bold, italic of a paragraph or of a range of it, or «format like» another paragraph. */
export interface FormatEditInput {
    /** Text that finds ONE paragraph (accepted view). */
    paragraph: string;
    /** A range inside that paragraph; the whole paragraph when absent. */
    find?: string;
    font_family?: string;
    /** Points, 1 to 200. */
    font_size_pts?: number;
    bold?: boolean;
    italic?: boolean;
    /** Text that finds ONE other paragraph whose font, size, bold, italic and paragraph layout are copied onto this one. */
    like?: string;
    reason?: string;
}

/**
 * Whole paragraphs added or removed as tracked changes. An inserted paragraph takes the paragraph
 * properties (style, numbering, level, indents, alignment) and the run format of the paragraph it
 * is placed next to, or of `like`; Word computes the numbers, nothing is typed.
 */
export type ParagraphEditInput =
    | { op: "insert_after" | "insert_before"; anchor: ParagraphLocator; text: string; like?: ParagraphLocator; reason?: string }
    | { op: "delete"; paragraph: ParagraphLocator; reason?: string };

/**
 * Table rows added or removed as tracked changes. A row is named by the number of a paragraph that is
 * in it (the innermost table's). A new row has the cells of that one, filled from left to right.
 */
export type RowEditInput =
    | { op: "insert_after" | "insert_before"; paragraph: number; cells: string[]; reason?: string }
    | { op: "delete"; paragraph: number; reason?: string };

/** Which paragraph: a piece of text that finds ONE, or its number in the file as it was read. */
export type ParagraphLocator = string | number;

export const PARAGRAPH_VIEWS = ["final", "original", "marked"] as const;
export type ParagraphView = (typeof PARAGRAPH_VIEWS)[number];

/** What a read by paragraph asks for. */
export interface ParagraphsRequest {
    view: ParagraphView;
    /** First and last paragraph numbers wanted; the whole document without them. */
    from?: number;
    to?: number;
    /** The most characters of lines (see `paragraphLine`) the answer carries. */
    maxChars: number;
    /** The index of the document: each paragraph's start and facts, the file's counts, headers and footers. */
    outline?: boolean;
}

export interface ReadParagraph {
    number: number;
    /** The list number Word shows ("2.", "(a)"), when the engine gives one. Not part of the text. */
    label: string | null;
    text: string;
    /** Heading level from 1, when the paragraph or its style declares one. */
    level: number | null;
    inTable: boolean;
    changed: boolean;
    /** The whole paragraph is a tracked insertion or deletion. */
    mark: "inserted" | "deleted" | null;
    /** Has text that only the marked view shows (moved, or inside a link or a control). */
    markedOnly: boolean;
}

export interface ParagraphsRead {
    /** The paragraphs with text in the view, in order; the empty ones keep their numbers. */
    paragraphs: ReadParagraph[];
    paragraphCount: number;
    /** The first paragraph not read; null at the end of the document. */
    next: number | null;
    /** The paragraph whose text is longer than the answer may be, and was cut. */
    cut: number | null;
    /** How many paragraphs of the whole document have marked-only text, and the first of their numbers. */
    markedOnly?: { count: number; numbers: number[] };
    /** Only for the index. `headersAndFooters` comes with its first page. */
    tables?: number;
    comments?: number;
    insertions?: number;
    deletions?: number;
    headersAndFooters?: { kind: "header" | "footer"; text: string }[];
    headersAndFootersCut?: boolean;
}

/** One paragraph as a line of a numbered read; with `facts`, as a line of the index. */
export function paragraphLine(p: ReadParagraph, facts: boolean): string {
    const head = `[${p.number}${p.mark ? ` ${p.mark}` : ""}${p.label ? ` · ${p.label}` : ""}]`;
    const said = facts
        ? [p.level ? `level ${p.level}` : "", p.inTable ? "in table" : "", p.changed ? "has changes" : "", p.markedOnly ? "has text only in view marked" : ""].filter(Boolean)
        : [];
    return `${head}${said.length ? ` (${said.join(", ")})` : ""} ${p.text}`;
}

/**
 * One operation on the file's native Word comments: a comment on ONE passage of
 * the body (`anchor` finds it; it must occur once, in the whole body or, with
 * `paragraph`, in that paragraph), a reply to a comment, or
 * marking a comment's thread resolved. `comment_id` is the comment's `w:id` in
 * the file as it was read. `text` is plain: never markdown, a link or a field.
 * `audience` writes the mark of who the comment is for (docxAudience.ts).
 */
export type CommentEditInput =
    | { op?: "add"; anchor: string; text: string; audience?: CommentAudience; paragraph?: number }
    | { op: "reply"; comment_id: string; text: string; audience?: CommentAudience }
    | { op: "resolve"; comment_id: string };

/** A pending change of LiTT, as an export looks for it in the file to write its reason next to it. */
export interface ExportChange {
    insId: string | null;
    delId: string | null;
    insertedText: string;
    deletedText: string;
    reason: string;
}

/** What an export of a Word file leaves in it, and what it could not add. */
export interface ExportCounts {
    commentsKept: number;
    commentsRemoved: number;
    /** Pending changes of LiTT found marked in the file. */
    changesMarked: number;
    changesWithoutReason: number;
    reasonsAdded: number;
    /** Reasons the reader of this file is not to see. */
    reasonsWithheld: number;
    /** Reasons whose change could not be found as recorded, or takes no comment. */
    reasonsNotAdded: number;
}

/** The text of its paragraph before and after a change, as the paragraph reads with every change applied. */
export type AroundText = { before: string; after: string };

/** A pending change as its record holds it: the `w:id` of its deletion and of its insertion, at least one of them. */
export interface PendingMarks {
    del: string | null;
    ins: string | null;
}

/**
 * Why a pending change was not found again in another file: its marks are not in the previous file as
 * recorded; no mark of the new one has their kind, author and words; several do and they cannot be told
 * apart; their words are now under several numbers; or only part of the change is still there.
 */
export type RefindClosedReason = "not_in_previous" | "gone" | "ambiguous" | "split" | "partial";

/** A pending change in the new file: the numbers its marks have there, on the sides it had, or why it is closed. */
export type Refound = ({ found: true } & PendingMarks) | { found: false; reason: RefindClosedReason };

export type DocxEditArgs =
    | { kind: "edit"; author: string; edits: EditInput[]; formats: FormatEditInput[]; paragraphs?: ParagraphEditInput[]; comments?: CommentEditInput[]; commentLocale?: UiLocale; rows?: RowEditInput[] }
    /** `otherPending`: the ids of each of the document's pending changes that are not being decided, one list per change. */
    | { kind: "resolve"; changeIds: string[]; mode: "accept" | "reject"; otherPending?: string[][] }
    | { kind: "cleanCopy"; comments: "keep" | "remove" }
    /**
     * The comments of the file, as a list. With `ownMarkIds`, the `w:id`s of the document's pending changes, the
     * tracked changes of the body that are not theirs are counted too.
     */
    | { kind: "comments"; ownMarkIds?: string[] }
    /** The text around changes, each named by the `w:id`s of its marks, at most `chars` characters a side; nothing written. */
    | { kind: "around"; changes: string[][]; chars: number }
    /** The paragraphs of the file, by number, nothing written. */
    | ({ kind: "paragraphs" } & ParagraphsRequest)
    /** The pending changes of one file looked for in another; the input holds both (`packComparePair`). Nothing written. */
    | { kind: "refind"; changes: PendingMarks[] }
    /** The file an export sends: the comments `audience` may not read removed, then `reasons` added as comments. */
    | { kind: "export"; audience: CommentAudience; changes: ExportChange[]; addReasons: boolean };

export interface AppliedFormat {
    index: number;
    paragraph: string;
    /** What changed, in words the model can repeat: "font_family=Arial", "alignment=center"… */
    changes: string[];
}

export interface AppliedParagraph extends AppliedChange {
    index: number;
    op: ParagraphEditInput["op"];
}

export interface AppliedRow extends AppliedChange {
    index: number;
    op: RowEditInput["op"];
}

export interface AppliedComment {
    index: number;
    op?: "add" | "reply" | "resolve";
    /** The passage of an added comment; "" otherwise. */
    anchor: string;
    /** The comment a reply or a resolution names. */
    comment_id?: string;
    /** As written, mark included; "" for a resolution. */
    text: string;
    /** The author Word shows: the person's name and «(LiTT)». */
    author: string;
}

export interface DocxEditSummary {
    kind: DocxEditArgs["kind"];
    /** Comments written (native Word comments: not tracked changes, nothing to accept or reject). */
    comments?: AppliedComment[];
    commentErrors?: { index: number; reason: string }[];
    changes: AppliedChange[];
    /** Paragraph insertions and deletions made (tracked). The id of the paragraph mark is in insId / delId. */
    paragraphs?: AppliedParagraph[];
    paragraphErrors?: { index: number; reason: string }[];
    /** Table rows inserted or deleted (tracked). The id of the row mark is in insId / delId. */
    rows?: AppliedRow[];
    rowErrors?: { index: number; reason: string }[];
    errors: EditError[];
    /** Per text edit: how many places its `find` and context matched. */
    matches?: number[];
    formats: AppliedFormat[];
    formatErrors: { index: number; reason: string }[];
    /** resolve: whether every id was found; too_large: the body is past the editable size. */
    found?: boolean;
    /** resolve: which of the asked ids were in the file (one pass can decide several changes). */
    foundIds?: string[];
    /** resolve: which of the other pending ids left the file with a paragraph that was removed. */
    removedIds?: string[];
    /** resolve: the ids of the other pending changes rejected too, made on a rejected insertion. */
    rejectedWithIds?: string[];
    /** resolve, on an accept: the ids of the other pending changes the asked ones were made on. */
    madeOnPendingIds?: string[];
    tooLarge?: boolean;
    /** cleanCopy: how many tracked changes and comments the copy lost. */
    accepted?: number;
    commentsRemoved?: number;
    /** «around»: one entry per change asked about, null where there is none to give. */
    around?: (AroundText | null)[];
    /** comments: the list, and whether it is all of them. */
    commentList?: DocxComment[];
    commentListComplete?: boolean;
    /** comments, asked with `ownMarkIds`: the other tracked changes; null when the body is past the editable size. */
    otherMarks?: OtherTrackedMarks | null;
    /** export: what the file that was made carries. */
    exported?: ExportCounts;
    /** paragraphs: what was read. */
    read?: ParagraphsRead;
    /** refind: one entry per change asked about, in order; absent when none could be looked for. */
    refound?: Refound[];
    /** refind: the new file is not a Word file that can be read. */
    unreadable?: boolean;
}

const FORMAT_KEYS = ["paragraph", "find", "font_family", "font_size_pts", "bold", "italic", "like", "reason"] as const;

/** A format edit as the engine may receive it, or why it is refused (the text goes to the model). */
export function validateFormatEdit(raw: unknown): { ok: true; edit: FormatEditInput } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "A format edit must be an object." };
    const input = raw as Record<string, unknown>;
    const unknown = Object.keys(input).filter((key) => !(FORMAT_KEYS as readonly string[]).includes(key));
    if (unknown.length)
        return { ok: false, reason: `Unsupported field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Supported: ${FORMAT_KEYS.join(", ")}.` };
    const text = (key: string, max: number): string | undefined | null => {
        const value = input[key];
        if (value === undefined) return undefined;
        if (typeof value !== "string" || !value.trim() || value.length > max) return null;
        return value;
    };
    const paragraph = text("paragraph", MAX_LOCATOR_CHARS);
    if (!paragraph) return { ok: false, reason: "paragraph must be text that finds one paragraph (up to 400 characters)." };
    const find = text("find", MAX_LOCATOR_CHARS);
    const like = text("like", MAX_LOCATOR_CHARS);
    const family = text("font_family", MAX_FONT_NAME_CHARS);
    if (find === null || like === null || family === null) return { ok: false, reason: "find, like and font_family must be non-empty text of a sensible length." };
    if (family) {
        const problem = xmlTextProblem(family, "font_family");
        if (problem) return { ok: false, reason: problem };
        if (/[\u0000-\u001f<>"&]/.test(family)) return { ok: false, reason: "font_family has characters a font name cannot have." };
    }
    const size = input.font_size_pts;
    if (size !== undefined && (typeof size !== "number" || !Number.isFinite(size) || size < 1 || size > 200))
        return { ok: false, reason: "font_size_pts must be a number of points between 1 and 200." };
    for (const key of ["bold", "italic"] as const)
        if (input[key] !== undefined && typeof input[key] !== "boolean") return { ok: false, reason: `${key} must be true or false.` };
    if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, reason: "reason must be text." };
    const sets = family !== undefined || size !== undefined || input.bold !== undefined || input.italic !== undefined;
    if (!sets && like === undefined) return { ok: false, reason: "Nothing to change: give font_family, font_size_pts, bold, italic or like." };
    if (like !== undefined && find !== undefined) return { ok: false, reason: "like formats a whole paragraph: do not combine it with find." };
    return {
        ok: true,
        edit: {
            paragraph,
            ...(find !== undefined ? { find } : {}),
            ...(family !== undefined ? { font_family: family } : {}),
            ...(size !== undefined ? { font_size_pts: size as number } : {}),
            ...(input.bold !== undefined ? { bold: input.bold as boolean } : {}),
            ...(input.italic !== undefined ? { italic: input.italic as boolean } : {}),
            ...(like !== undefined ? { like } : {}),
            ...(typeof input.reason === "string" ? { reason: input.reason } : {}),
        },
    };
}

const PARAGRAPH_KEYS: Record<ParagraphEditInput["op"], readonly string[]> = {
    insert_after: ["op", "anchor", "text", "like", "reason"],
    insert_before: ["op", "anchor", "text", "like", "reason"],
    delete: ["op", "paragraph", "reason"],
};

/**
 * A paragraph edit as the engine may receive it, or why it is refused (the text goes to the model).
 * `byNumber`: the caller read the paragraphs' numbers and may name one with it.
 */
export function validateParagraphEdit(raw: unknown, opts?: { byNumber: boolean }): { ok: true; edit: ParagraphEditInput } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "A paragraph edit must be an object." };
    const input = raw as Record<string, unknown>;
    const op = input.op;
    if (op !== "insert_after" && op !== "insert_before" && op !== "delete")
        return { ok: false, reason: "op must be insert_after, insert_before or delete." };
    const known = PARAGRAPH_KEYS[op];
    const unknown = Object.keys(input).filter((key) => !known.includes(key));
    if (unknown.length)
        return { ok: false, reason: `Unsupported field${unknown.length > 1 ? "s" : ""} for ${op}: ${unknown.join(", ")}. Supported: ${known.join(", ")}.` };
    const locator = (key: string): ParagraphLocator | undefined | null => {
        const value = input[key];
        if (value === undefined) return undefined;
        if (opts?.byNumber && Number.isInteger(value)) return value as number;
        return typeof value === "string" && value.trim() && value.length <= MAX_LOCATOR_CHARS ? value : null;
    };
    if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, reason: "reason must be text." };
    const reason = typeof input.reason === "string" ? { reason: input.reason } : {};
    if (op === "delete") {
        const paragraph = locator("paragraph");
        if (paragraph === undefined || paragraph === null) return { ok: false, reason: "paragraph must be text that finds ONE paragraph (up to 400 characters)." };
        return { ok: true, edit: { op, paragraph, ...reason } };
    }
    const anchor = locator("anchor");
    if (anchor === undefined || anchor === null) return { ok: false, reason: "anchor must be text that finds ONE paragraph (up to 400 characters): the new paragraph goes next to it." };
    const like = locator("like");
    if (like === null) return { ok: false, reason: "like must be text that finds ONE paragraph (up to 400 characters)." };
    const text = input.text;
    if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "text must be the words of the new paragraph." };
    if (text.length > MAX_PARAGRAPH_CHARS) return { ok: false, reason: `text is too long: at most ${MAX_PARAGRAPH_CHARS} characters per paragraph.` };
    const problem = xmlTextProblem(text, "text");
    if (problem) return { ok: false, reason: problem };
    if (/[\r\n]/.test(text))
        return { ok: false, reason: "text is ONE paragraph: no line breaks. Use one insert per paragraph." };
    // The number is Word's: a typed «7.» would be a second number next to the automatic one.
    return { ok: true, edit: { op, anchor, text, ...(like !== undefined ? { like } : {}), ...reason } };
}

const ROW_KEYS: Record<RowEditInput["op"], readonly string[]> = {
    insert_after: ["op", "paragraph", "cells", "reason"],
    insert_before: ["op", "paragraph", "cells", "reason"],
    delete: ["op", "paragraph", "reason"],
};

/** A row edit as the engine may receive it, or why it is refused (the text goes to the model). */
export function validateRowEdit(raw: unknown): { ok: true; edit: RowEditInput } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "A row edit must be an object." };
    const input = raw as Record<string, unknown>;
    const op = input.op;
    if (op !== "insert_after" && op !== "insert_before" && op !== "delete")
        return { ok: false, reason: "op must be insert_after, insert_before or delete." };
    const known = ROW_KEYS[op];
    const unknown = Object.keys(input).filter((key) => !known.includes(key));
    if (unknown.length)
        return { ok: false, reason: `Unsupported field${unknown.length > 1 ? "s" : ""} for ${op}: ${unknown.join(", ")}. Supported: ${known.join(", ")}.` };
    const paragraph = input.paragraph;
    if (!Number.isInteger(paragraph)) return { ok: false, reason: "paragraph must be the number of a paragraph that is in the row." };
    if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, reason: "reason must be text." };
    const reason = typeof input.reason === "string" ? { reason: input.reason } : {};
    if (op === "delete") return { ok: true, edit: { op, paragraph: paragraph as number, ...reason } };
    const cells = input.cells;
    if (!Array.isArray(cells) || cells.length > MAX_ROW_CELLS || cells.some((text) => typeof text !== "string"))
        return { ok: false, reason: "cells must be the texts of the new row's cells, from left to right." };
    for (const [at, text] of (cells as string[]).entries()) {
        if (text.length > MAX_PARAGRAPH_CHARS) return { ok: false, reason: `cells[${at}] is too long: at most ${MAX_PARAGRAPH_CHARS} characters per cell.` };
        const problem = xmlTextProblem(text, `cells[${at}]`);
        if (problem) return { ok: false, reason: problem };
        if (/[\r\n]/.test(text)) return { ok: false, reason: `cells[${at}] is ONE line: no line breaks.` };
    }
    // A row with no text at all would not show when the document is read by paragraph.
    const texts = (cells as string[]).map((text) => (text.trim() ? text : ""));
    if (!texts.some(Boolean)) return { ok: false, reason: "cells must have text for at least one cell of the new row." };
    return { ok: true, edit: { op, paragraph: paragraph as number, cells: texts, ...reason } };
}

/**
 * The author of a comment the assistant wrote: the person it acts for (the same name the tracked
 * changes carry) and «(LiTT)», so a reader of the file in Word can tell whose words they are.
 */
export function assistantCommentAuthor(person: string): string {
    const mark = ` (${ASSISTANT_COMMENT_INITIALS})`;
    const name = person.trim();
    if (!name || name === ASSISTANT_COMMENT_INITIALS) return ASSISTANT_COMMENT_INITIALS;
    return name.slice(0, MAX_COMMENT_AUTHOR_CHARS - mark.length) + mark;
}

const COMMENT_KEYS = ["anchor", "text"] as const;

const unknownFields = (input: Record<string, unknown>, known: readonly string[]): string | null => {
    const unknown = Object.keys(input).filter((key) => !known.includes(key));
    return unknown.length ? `Unsupported field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Supported: ${known.join(", ")}.` : null;
};

const commentAnchor = (anchor: unknown): { anchor: string } | { reason: string } =>
    typeof anchor !== "string" || !anchor.trim() || anchor.length > MAX_LOCATOR_CHARS
        ? { reason: "anchor must be text that finds ONE passage of the document (up to 400 characters): the comment is attached to it." }
        : { anchor };

/** The words of a comment as one paragraph of plain text, or why they are refused. */
function commentText(text: unknown): { text: string } | { reason: string } {
    if (typeof text !== "string" || !text.trim()) return { reason: "text must be the words of the comment." };
    if (text.length > MAX_COMMENT_CHARS) return { reason: `text is too long: at most ${MAX_COMMENT_CHARS} characters per comment.` };
    const problem = xmlTextProblem(text, "text");
    if (problem) return { reason: problem };
    if (/[\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(text))
        return { reason: "text has control or direction-override characters: a comment is plain text." };
    // One paragraph of plain text: line breaks become spaces.
    return { text: text.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean).join(" ") };
}

/** A comment edit as the op may receive it, or why it is refused (the text goes to the model). */
export function validateCommentEdit(raw: unknown): { ok: true; edit: Extract<CommentEditInput, { anchor: string }> } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "A comment edit must be an object." };
    const input = raw as Record<string, unknown>;
    const unknown = unknownFields(input, COMMENT_KEYS);
    if (unknown) return { ok: false, reason: unknown };
    const anchor = commentAnchor(input.anchor);
    if ("reason" in anchor) return { ok: false, reason: anchor.reason };
    const text = commentText(input.text);
    if ("reason" in text) return { ok: false, reason: text.reason };
    return { ok: true, edit: { ...anchor, ...text } };
}

const OPERATION_KEYS = {
    add: ["op", "anchor", "text", "audience", "paragraph"],
    reply: ["op", "comment_id", "text", "audience"],
    resolve: ["op", "comment_id"],
} as const;

/**
 * A comment operation a connected application asks for: add, reply or resolve,
 * each new text with who it is for. The mark is written from `audience`, so the
 * text may not start with one of its own.
 */
export function validateCommentOperation(raw: unknown): { ok: true; edit: CommentEditInput } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "A comment edit must be an object." };
    const input = raw as Record<string, unknown>;
    const op = input.op;
    if (op !== "add" && op !== "reply" && op !== "resolve") return { ok: false, reason: "op must be add, reply or resolve." };
    const unknown = unknownFields(input, OPERATION_KEYS[op]);
    if (unknown) return { ok: false, reason: unknown };
    const id = input.comment_id;
    if (op !== "add" && (typeof id !== "string" || !/^\d{1,12}$/.test(id)))
        return { ok: false, reason: "comment_id must be the id of a comment, as list_document_comments gives it." };
    if (op === "resolve") return { ok: true, edit: { op, comment_id: id as string } };
    const audience = input.audience;
    if (!(COMMENT_AUDIENCES as readonly unknown[]).includes(audience))
        return { ok: false, reason: `audience is required: ${COMMENT_AUDIENCES.join(", ")}.` };
    const text = commentText(input.text);
    if ("reason" in text) return { ok: false, reason: text.reason };
    if (commentMarkOf(text.text) !== null)
        return { ok: false, reason: "Do not start the text with [Interno] or [Cliente]: audience writes that mark." };
    const who = audience as CommentAudience;
    if (op === "reply") return { ok: true, edit: { op, comment_id: id as string, ...text, audience: who } };
    const anchor = commentAnchor(input.anchor);
    if ("reason" in anchor) return { ok: false, reason: anchor.reason };
    const paragraph = input.paragraph;
    if (paragraph !== undefined && !Number.isInteger(paragraph)) return { ok: false, reason: "paragraph must be the number of a paragraph." };
    return { ok: true, edit: { op, ...anchor, ...text, audience: who, ...(paragraph !== undefined ? { paragraph: paragraph as number } : {}) } };
}

/**
 * A tracked substitution as the rewriter may receive it, or why it is refused. What is written into
 * the file is `replace`: it goes through the same XML rule as every other kind of text.
 */
export function validateTextEdit(raw: unknown): { ok: true; edit: EditInput } | { ok: false; reason: string } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "An edit must be an object." };
    const input = raw as Record<string, unknown>;
    const text = (key: string): string => String(input[key] ?? "");
    const replace = text("replace");
    const problem = xmlTextProblem(replace, "replace");
    if (problem) return { ok: false, reason: problem };
    return {
        ok: true,
        edit: {
            find: text("find"),
            replace,
            context_before: text("context_before"),
            context_after: text("context_after"),
            ...(input.reason ? { reason: String(input.reason) } : {}),
        },
    };
}

/**
 * The op's own check, whatever the caller validated: the text of every kind of edit that is written
 * into the file. Throws with the reason; the author's name is not model output and is cleaned by the
 * op instead (`stripInvalidXmlChars`).
 */
export function assertXmlSafeArgs(args: DocxEditArgs): void {
    if (args.kind !== "edit") return;
    const check = (text: string | undefined, what: string) => {
        if (text === undefined) return;
        const problem = xmlTextProblem(text, what);
        if (problem) throw new Error(`invalid_xml_text: ${problem}`);
    };
    for (const edit of args.edits) check(edit.replace, "replace");
    for (const edit of args.formats) check(edit.font_family, "font_family");
    for (const edit of args.paragraphs ?? []) if (edit.op !== "delete") check(edit.text, "text");
    for (const edit of args.comments ?? []) if (edit.op !== "resolve") check(edit.text, "text");
    for (const edit of args.rows ?? []) if (edit.op !== "delete") for (const text of edit.cells) check(text, "cells");
}

// ---- two files in one buffer: 4-byte big-endian length of the first, the first, then the second ----

export function packComparePair(original: ArrayBuffer, modified: ArrayBuffer): ArrayBuffer {
    // Written straight into the buffer that is returned: a Buffer and a slice of it would be two copies of the pair.
    const packed = new ArrayBuffer(4 + original.byteLength + modified.byteLength);
    const out = Buffer.from(packed);
    out.writeUInt32BE(original.byteLength, 0);
    out.set(new Uint8Array(original), 4);
    out.set(new Uint8Array(modified), 4 + original.byteLength);
    return packed;
}

export function unpackComparePair(packed: ArrayBuffer): { original: Uint8Array; modified: Uint8Array } {
    const view = new Uint8Array(packed);
    const length = Buffer.from(packed, 0, 4).readUInt32BE(0);
    if (length > view.byteLength - 4) throw new Error("compare input is malformed");
    return { original: view.subarray(4, 4 + length), modified: view.subarray(4 + length) };
}

// ---- the packed answer: 4-byte big-endian length of the JSON summary, the summary, then the file ----

export function packEditResult(summary: DocxEditSummary, bytes: Uint8Array): Uint8Array {
    const json = Buffer.from(JSON.stringify(summary), "utf8");
    const out = new Uint8Array(4 + json.length + bytes.byteLength);
    new DataView(out.buffer).setUint32(0, json.length, false);
    out.set(json, 4);
    out.set(bytes, 4 + json.length);
    return out;
}

export function unpackEditResult(packed: Uint8Array): { summary: DocxEditSummary; bytes: Buffer } {
    const length = new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint32(0, false);
    if (length > packed.byteLength - 4) throw new Error("edit result is malformed");
    return {
        summary: JSON.parse(Buffer.from(packed.subarray(4, 4 + length)).toString("utf8")) as DocxEditSummary,
        bytes: Buffer.from(packed.subarray(4 + length)),
    };
}
