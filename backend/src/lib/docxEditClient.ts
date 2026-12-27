// The API's side of Word editing. It never opens a .docx: it sends the stored
// bytes and a validated edit list to the isolated parser process (the
// `docxEdit` op, lib/docxEdit.ts), which has the size, time and memory limits,
// and gets back new bytes plus a summary of what was applied and skipped.
// Same signatures the XML rewriter had, so the writers of versions keep their shape.

import { runIsolatedExtraction, type ExtractInSlot } from "./extraction/isolated";
import type { UiLocale } from "@mike/contracts";
import type { CommentAudience } from "./docxAudience";
import { packComparePair, unpackEditResult, type PendingMarks, type Refound, type AppliedComment, type AppliedParagraph, type CommentEditInput, type DocxEditArgs, type DocxEditSummary, type ExportChange, type ExportCounts, type FormatEditInput, type ParagraphEditInput, type ParagraphsRead, type ParagraphsRequest, type AppliedRow, type RowEditInput, type AroundText } from "./docxEditInput";
import type { OtherTrackedMarks } from "./docxInventory";
import type { DocxComment } from "./docxNotes";
import type { AppliedChange, EditError, EditInput } from "./docxTrackedChanges";

export type { AppliedChange, EditError, EditInput } from "./docxTrackedChanges";
export type { AppliedComment, AppliedParagraph, AppliedRow, CommentEditInput, ExportChange, ExportCounts, FormatEditInput, ParagraphEditInput, RowEditInput } from "./docxEditInput";
export type { AroundText, PendingMarks, Refound, RefindClosedReason } from "./docxEditInput";
export type { DocxComment } from "./docxNotes";

const asArrayBuffer = (bytes: Buffer): ArrayBuffer =>
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

async function runEdit(bytes: Buffer, args: DocxEditArgs): Promise<{ summary: DocxEditSummary; bytes: Buffer }> {
    const packed = await runIsolatedExtraction("docxEdit", async () => asArrayBuffer(bytes), { fileType: "docx", args });
    return unpackEditResult(packed);
}

export interface ApplyTrackedEditsResult {
    bytes: Buffer;
    changes: AppliedChange[];
    errors: EditError[];
    /** Per text edit: how many places its `find` and context matched. */
    matches: number[];
    /** Format changes made (tracked as w:rPrChange / w:pPrChange). */
    formats: DocxEditSummary["formats"];
    formatErrors: DocxEditSummary["formatErrors"];
    /** Paragraphs inserted or deleted (tracked as w:ins / w:del, paragraph mark included). */
    paragraphs: AppliedParagraph[];
    paragraphErrors: { index: number; reason: string }[];
    /** Table rows inserted or deleted (tracked: row mark, paragraph marks and text). */
    rows: AppliedRow[];
    rowErrors: { index: number; reason: string }[];
    /** Native Word comments written (not tracked changes). */
    comments: AppliedComment[];
    commentErrors: { index: number; reason: string }[];
}

/** Tracked substitutions, then native comments, format changes and tracked paragraph and table-row inserts/deletes, in one pass of the parser process. */
export async function applyTrackedEdits(
    bytes: Buffer,
    edits: EditInput[],
    opts?: { author?: string; formats?: FormatEditInput[]; paragraphs?: ParagraphEditInput[]; rows?: RowEditInput[]; comments?: CommentEditInput[]; commentLocale?: UiLocale },
): Promise<ApplyTrackedEditsResult> {
    const { summary, bytes: out } = await runEdit(bytes, {
        kind: "edit",
        author: opts?.author ?? "LiTT",
        edits,
        formats: opts?.formats ?? [],
        paragraphs: opts?.paragraphs ?? [],
        rows: opts?.rows ?? [],
        comments: opts?.comments ?? [],
        commentLocale: opts?.commentLocale,
    });
    return { bytes: out, changes: summary.changes, errors: summary.errors, matches: summary.matches ?? [], formats: summary.formats, formatErrors: summary.formatErrors, paragraphs: summary.paragraphs ?? [], paragraphErrors: summary.paragraphErrors ?? [], rows: summary.rows ?? [], rowErrors: summary.rowErrors ?? [], comments: summary.comments ?? [], commentErrors: summary.commentErrors ?? [] };
}

export async function resolveTrackedChange(
    bytes: Buffer,
    changeIds: string[],
    mode: "accept" | "reject",
    otherPending: string[][] = [],
): Promise<{ bytes: Buffer; found: boolean; foundIds: string[]; removedIds: string[]; rejectedWithIds: string[]; madeOnPendingIds: string[]; tooLarge?: true }> {
    const { summary, bytes: out } = await runEdit(bytes, { kind: "resolve", changeIds, mode, otherPending });
    return { bytes: out, found: summary.found === true, foundIds: summary.foundIds ?? [], removedIds: summary.removedIds ?? [], rejectedWithIds: summary.rejectedWithIds ?? [], madeOnPendingIds: summary.madeOnPendingIds ?? [], ...(summary.tooLarge ? { tooLarge: true as const } : {}) };
}

/** The file with every tracked change accepted; comments kept or removed. `tooLarge` when the body is past the editable size. */
export async function cleanCopyBytes(
    bytes: Buffer,
    comments: "keep" | "remove",
): Promise<{ bytes: Buffer; accepted: number; commentsRemoved: number; tooLarge: boolean }> {
    const { summary, bytes: out } = await runEdit(bytes, { kind: "cleanCopy", comments });
    return { bytes: out, accepted: summary.accepted ?? 0, commentsRemoved: summary.commentsRemoved ?? 0, tooLarge: summary.tooLarge === true };
}

/**
 * The comments of a Word file, and whether these are all of them. With the
 * `w:id`s of the document's pending changes, the other tracked changes of the
 * same opening too (null when the body is too large for that).
 */
export async function readCommentsBytes(
    bytes: Buffer,
    ownMarkIds?: string[],
): Promise<{ comments: DocxComment[]; complete: boolean; otherMarks?: OtherTrackedMarks | null }> {
    const { summary } = await runEdit(bytes, { kind: "comments", ...(ownMarkIds ? { ownMarkIds } : {}) });
    return { comments: summary.commentList ?? [], complete: summary.commentListComplete === true, otherMarks: summary.otherMarks };
}

/** The paragraphs of a Word file by number; null when its body is past the editable size. */
export async function readParagraphsBytes(bytes: Buffer, request: ParagraphsRequest): Promise<ParagraphsRead | null> {
    const { summary } = await runEdit(bytes, { kind: "paragraphs", ...request });
    return summary.read ?? null;
}

/**
 * The text of its paragraph around each change, named by the `w:id`s of its
 * marks, at most `chars` characters a side. Null for a change that is not in one
 * paragraph, and for all of them when the body is past the editable size.
 */
export async function readAroundBytes(bytes: Buffer, changes: string[][], chars: number): Promise<(AroundText | null)[]> {
    const { summary } = await runEdit(bytes, { kind: "around", changes, chars });
    return summary.around ?? changes.map(() => null);
}

/** One answer per change, in the order asked; or why none could be looked for, and then none is found. */
export type RefindResult = { changes: Refound[] } | { changes: null; failed: "tooLarge" | "unreadable" };

/**
 * The pending changes of a document looked for in the file that replaces its current one, each by its
 * marks' kind, author and words as `previous` has them. Nothing is written and no text comes back.
 * A background job gives `extract`, its own lane to the parser; without it the request lane is used.
 */
export async function refindChangesBytes(previous: Buffer, next: Buffer, changes: PendingMarks[], extract?: ExtractInSlot): Promise<RefindResult> {
    const pair = () => packComparePair(asArrayBuffer(previous), asArrayBuffer(next));
    const options = { fileType: "docx", args: { kind: "refind", changes } satisfies DocxEditArgs };
    const packed = extract ? await extract("docxEdit", pair(), options) : await runIsolatedExtraction("docxEdit", async () => pair(), options);
    const { summary } = unpackEditResult(packed);
    if (summary.tooLarge) return { changes: null, failed: "tooLarge" };
    if (summary.unreadable) return { changes: null, failed: "unreadable" };
    if (summary.refound?.length !== changes.length) throw new Error("refind result is incomplete");
    return { changes: summary.refound };
}

/** The file an export sends (see the `export` op). `tooLarge` when the body is past the editable size. */
export async function exportBytes(
    bytes: Buffer,
    ask: { audience: CommentAudience; changes: ExportChange[]; addReasons: boolean },
): Promise<{ bytes: Buffer; counts?: ExportCounts; tooLarge: boolean }> {
    const { summary, bytes: out } = await runEdit(bytes, { kind: "export", ...ask });
    return { bytes: out, counts: summary.exported, tooLarge: summary.tooLarge === true };
}
