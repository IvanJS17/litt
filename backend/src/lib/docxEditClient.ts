// The API's side of Word editing. It never opens a .docx: it sends the stored
// bytes and a validated edit list to the isolated parser process (the
// `docxEdit` op, lib/docxEdit.ts), which has the size, time and memory limits,
// and gets back new bytes plus a summary of what was applied and skipped.
// Same signatures the XML rewriter had, so the writers of versions keep their shape.

import { runIsolatedExtraction } from "./extraction/isolated";
import { unpackEditResult, type DocxEditArgs, type DocxEditSummary, type FormatEditInput } from "./docxEditInput";
import type { AppliedChange, EditError, EditInput } from "./docxTrackedChanges";

export type { AppliedChange, EditError, EditInput } from "./docxTrackedChanges";
export type { FormatEditInput } from "./docxEditInput";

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
    /** Format changes made (tracked as w:rPrChange / w:pPrChange). */
    formats: DocxEditSummary["formats"];
    formatErrors: DocxEditSummary["formatErrors"];
}

/** Tracked substitutions, then tracked format changes, in one pass of the parser process. */
export async function applyTrackedEdits(
    bytes: Buffer,
    edits: EditInput[],
    opts?: { author?: string; formats?: FormatEditInput[] },
): Promise<ApplyTrackedEditsResult> {
    const { summary, bytes: out } = await runEdit(bytes, {
        kind: "edit",
        author: opts?.author ?? "LiTT",
        edits,
        formats: opts?.formats ?? [],
    });
    return { bytes: out, changes: summary.changes, errors: summary.errors, formats: summary.formats, formatErrors: summary.formatErrors };
}

export async function resolveTrackedChange(
    bytes: Buffer,
    changeIds: string[],
    mode: "accept" | "reject",
): Promise<{ bytes: Buffer; found: boolean; tooLarge?: true }> {
    const { summary, bytes: out } = await runEdit(bytes, { kind: "resolve", changeIds, mode });
    return { bytes: out, found: summary.found === true, ...(summary.tooLarge ? { tooLarge: true as const } : {}) };
}

/** The file with every tracked change accepted; comments kept or removed. `tooLarge` when the body is past the editable size. */
export async function cleanCopyBytes(
    bytes: Buffer,
    comments: "keep" | "remove",
): Promise<{ bytes: Buffer; accepted: number; commentsRemoved: number; tooLarge: boolean }> {
    const { summary, bytes: out } = await runEdit(bytes, { kind: "cleanCopy", comments });
    return { bytes: out, accepted: summary.accepted ?? 0, commentsRemoved: summary.commentsRemoved ?? 0, tooLarge: summary.tooLarge === true };
}
