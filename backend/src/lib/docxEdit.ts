// The edits the assistant and a person make to a stored Word file, as ONE
// operation of the isolated parser process (the `docxEdit` op). Bytes in, new
// bytes out, plus a machine summary of what was applied and what was skipped.
// Nothing in the API process opens a Word package to change it: callers use
// lib/docxEditClient.ts, which sends the request here and unpacks the answer.
//
// Kinds:
//   edit      tracked substitutions (the XML rewriter in docxTrackedChanges, now
//             running inside the parser) and tracked format changes (docxodus:
//             w:rPrChange / w:pPrChange, author fixed by the caller).
//   resolve   accept or reject single tracked changes by their w:id.
//   cleanCopy every tracked change accepted; comments kept or removed.
//
// The engine (docxodus, WebAssembly) silently ignores fields it does not know
// (`fontSize` for `fontSizePts`), so every field is checked HERE, before the
// engine sees it, and an unknown one is refused with the list of known ones.

import JSZip from "jszip";
import { loadEngine } from "./docxCompare";
import {
    applyTrackedEdits,
    DOCUMENT_TOO_LARGE_TO_EDIT,
    getZipEntry,
    MAX_EDITABLE_DOCUMENT_XML_BYTES,
    readZipTextBounded,
    resolveTrackedChange,
} from "./docxTrackedChanges";
import { packEditResult, type DocxEditArgs, type DocxEditSummary, type FormatEditInput } from "./docxEditInput";

// ---- inside the parser process ----

const emptySummary = (kind: DocxEditArgs["kind"]): DocxEditSummary => ({ kind, changes: [], errors: [], formats: [], formatErrors: [] });

/** Whether word/document.xml inflates within the editable size (read in a bounded way; never a whole inflate). */
async function bodyIsEditable(bytes: Uint8Array): Promise<boolean> {
    const zip = await JSZip.loadAsync(bytes);
    const entry = getZipEntry(zip, "word/document.xml");
    if (!entry) throw new Error("document.xml missing from docx");
    return (await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES)) !== null;
}

type Session = ReturnType<Awaited<ReturnType<typeof loadEngine>>["openDocxSession"]>;
type Run = { effective?: { bold?: boolean; italic?: boolean; fontSizePts?: number; fontFamily?: string } };

function onlyAnchor(session: Session, needle: string, what: string): { id: string } | string {
    const hits = session.findAllByText(needle);
    if (hits.length === 0) return `${what} not found: "${needle.slice(0, 60)}".`;
    if (hits.length > 1) return `${what} is ambiguous (${hits.length} paragraphs contain "${needle.slice(0, 60)}"): use a longer piece of text.`;
    return { id: hits[0].id };
}

function applyFormats(session: Session, formats: FormatEditInput[], summary: DocxEditSummary): void {
    formats.forEach((edit, index) => {
        const refuse = (reason: string) => summary.formatErrors.push({ index, reason });
        const target = onlyAnchor(session, edit.paragraph, "paragraph");
        if (typeof target === "string") return refuse(target);
        const changes: string[] = [];
        const op: Record<string, unknown> = {};
        const paragraphOp: Record<string, unknown> = {};
        if (edit.like !== undefined) {
            const model = onlyAnchor(session, edit.like, "the paragraph to format like");
            if (typeof model === "string") return refuse(model);
            if (model.id === target.id) return refuse("The paragraph to format like is the paragraph itself.");
            const from = session.getFormatting(model.id);
            const own = session.getFormatting(target.id);
            const wanted = (from?.runs[0] as Run | undefined)?.effective;
            const has = (own?.runs[0] as Run | undefined)?.effective;
            if (!wanted || !has) return refuse("The formatting of those paragraphs could not be read.");
            if (wanted.fontFamily && wanted.fontFamily !== has.fontFamily) op.fontFamily = wanted.fontFamily;
            if (wanted.fontSizePts && wanted.fontSizePts !== has.fontSizePts) op.fontSizePts = wanted.fontSizePts;
            if (wanted.bold !== undefined && wanted.bold !== has.bold) op.bold = wanted.bold;
            if (wanted.italic !== undefined && wanted.italic !== has.italic) op.italic = wanted.italic;
            const pf = from?.effectiveParagraph as Record<string, unknown> | undefined;
            const own2 = own?.effectiveParagraph as Record<string, unknown> | undefined;
            if (pf && own2) {
                if (pf.alignment && pf.alignment !== own2.alignment) paragraphOp.alignment = pf.alignment;
                if (typeof pf.spacingBeforeTwips === "number" && pf.spacingBeforeTwips !== own2.spacingBeforeTwips) paragraphOp.spacingBefore = pf.spacingBeforeTwips;
                if (typeof pf.spacingAfterTwips === "number" && pf.spacingAfterTwips !== own2.spacingAfterTwips) paragraphOp.spacingAfter = pf.spacingAfterTwips;
                if (typeof pf.lineSpacing === "number" && (pf.lineSpacing !== own2.lineSpacing || pf.lineSpacingRule !== own2.lineSpacingRule)) {
                    paragraphOp.lineSpacing = pf.lineSpacing;
                    paragraphOp.lineSpacingRule = pf.lineSpacingRule;
                }
            }
        } else {
            // A whole paragraph is compared with what it already has, so a no-op is said so, not recorded.
            const has = edit.find === undefined ? ((session.getFormatting(target.id)?.runs[0] as Run | undefined)?.effective ?? {}) : {};
            if (edit.font_family !== undefined && edit.font_family !== (has as Run["effective"])?.fontFamily) op.fontFamily = edit.font_family;
            if (edit.font_size_pts !== undefined && edit.font_size_pts !== (has as Run["effective"])?.fontSizePts) op.fontSizePts = edit.font_size_pts;
            if (edit.bold !== undefined && edit.bold !== (has as Run["effective"])?.bold) op.bold = edit.bold;
            if (edit.italic !== undefined && edit.italic !== (has as Run["effective"])?.italic) op.italic = edit.italic;
        }
        if (Object.keys(op).length === 0 && Object.keys(paragraphOp).length === 0)
            return refuse("The paragraph already has that format: nothing to change.");
        if (Object.keys(op).length) {
            const result = edit.find !== undefined ? session.applyFormatBySubstring(target.id, edit.find, op) : session.applyFormat(target.id, null, op);
            if (!result.success) return refuse(`The format could not be applied${result.error ? `: ${result.error.message ?? result.error.code}` : "."}`);
            for (const [key, value] of Object.entries(op)) changes.push(`${key === "fontFamily" ? "font_family" : key === "fontSizePts" ? "font_size_pts" : key}=${String(value)}`);
        }
        if (Object.keys(paragraphOp).length) {
            const result = session.setParagraphFormat(target.id, paragraphOp);
            if (!result.success) return refuse(`The paragraph layout could not be applied${result.error ? `: ${result.error.message ?? result.error.code}` : "."}`);
            for (const [key, value] of Object.entries(paragraphOp)) changes.push(`${key}=${String(value)}`);
        }
        summary.formats.push({ index, paragraph: edit.paragraph.slice(0, 80), changes });
    });
}

/** The op: runs only in the parser process. Returns the packed result (see packEditResult). */
export async function runDocxEdit(input: ArrayBuffer, args: DocxEditArgs): Promise<Uint8Array> {
    let bytes: Uint8Array = new Uint8Array(input);
    if (args.kind === "resolve") {
        const summary = emptySummary("resolve");
        const out = await resolveTrackedChange(Buffer.from(bytes), args.changeIds, args.mode);
        summary.found = out.found;
        if (out.tooLarge) summary.tooLarge = true;
        return packEditResult(summary, out.bytes);
    }
    if (args.kind === "edit") {
        const summary = emptySummary("edit");
        if (args.edits.length) {
            const done = await applyTrackedEdits(Buffer.from(bytes), args.edits, { author: args.author });
            summary.changes = done.changes;
            summary.errors = done.errors;
            if (done.errors.some((e) => e.reason === DOCUMENT_TOO_LARGE_TO_EDIT)) summary.tooLarge = true;
            bytes = done.bytes;
        }
        if (args.formats.length) {
            if (!(await bodyIsEditable(bytes))) {
                summary.tooLarge = true;
                summary.formatErrors = args.formats.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
            } else {
                const { openDocxSession } = await loadEngine();
                const session = openDocxSession(bytes);
                try {
                    // Only a mode of 1 records changes: 0 and 2 write directly, silently.
                    session.setRevisionAuthor(args.author);
                    session.setTrackedChanges(1);
                    applyFormats(session, args.formats, summary);
                    if (summary.formats.length) bytes = session.save();
                } finally {
                    session.close();
                }
            }
        }
        return packEditResult(summary, summary.changes.length || summary.formats.length ? bytes : new Uint8Array(input));
    }
    // cleanCopy
    const summary = emptySummary("cleanCopy");
    if (!(await bodyIsEditable(bytes))) {
        summary.tooLarge = true;
        return packEditResult(summary, bytes);
    }
    const { openDocxSession } = await loadEngine();
    const session = openDocxSession(bytes);
    try {
        summary.accepted = session.listRevisions().length;
        if (summary.accepted) {
            const result = session.acceptAllRevisions();
            // Fails closed: markup the engine cannot resolve is a refusal, never a half-clean copy.
            if (!result.success) throw new Error(`clean_copy_unresolvable: ${result.error?.message ?? result.error?.code ?? "revisions could not be accepted"}`);
        }
        if (args.comments === "remove") {
            const comments = session.listComments();
            for (const comment of comments) if (session.removeComment(comment.anchorId).success) summary.commentsRemoved = (summary.commentsRemoved ?? 0) + 1;
        }
        bytes = session.save();
    } finally {
        session.close();
    }
    return packEditResult(summary, bytes);
}
