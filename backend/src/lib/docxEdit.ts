// The edits the assistant and a person make to a stored Word file, as ONE
// operation of the isolated parser process (the `docxEdit` op). Bytes in, new
// bytes out, plus a machine summary of what was applied and what was skipped.
// Nothing in the API process opens a Word package to change it: callers use
// lib/docxEditClient.ts, which sends the request here and unpacks the answer.
//
// Kinds:
//   edit      tracked substitutions (the XML rewriter in docxTrackedChanges, now
//             running inside the parser), tracked format changes (docxodus:
//             w:rPrChange / w:pPrChange, author fixed by the caller) and tracked
//             whole-paragraph inserts and deletes (docxodus + docxParagraphEdits:
//             the new paragraph takes its neighbour's numbering and format).
//   comment   native Word comments by the assistant (docxCommentEdits: plain text, «Name (LiTT)»).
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
import { assertXmlSafeArgs, MAX_TEXT_EDITS, packEditResult, type DocxEditArgs, type DocxEditSummary, type FormatEditInput, type ParagraphEditInput } from "./docxEditInput";
import { finishInsertedParagraphs, paragraphRevisionIds, type InsertedParagraphJob } from "./docxParagraphEdits";
import { stripInvalidXmlChars } from "./xmlText";
import { addCommentTokens, finishCommentTexts, type CommentJob } from "./docxCommentEdits";

// ---- inside the parser process ----

const emptySummary = (kind: DocxEditArgs["kind"]): DocxEditSummary => ({ kind, changes: [], errors: [], formats: [], formatErrors: [], paragraphs: [], paragraphErrors: [], comments: [], commentErrors: [] });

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

const BODY_CHILD_PATH = /^\/\*\[1\]\/\*\[1\]\/\*\[(\d+)\]$/;
const PARAGRAPH_KINDS = new Set(["p", "li", "h"]);

/** The one paragraph a text finds, at the top level of the body (not in a table or content control). */
function onlyBodyParagraph(session: Session, needle: string, what: string): { id: string } | string {
    const found = onlyAnchor(session, needle, what);
    if (typeof found === "string") return found;
    if (!PARAGRAPH_KINDS.has(found.id.split(":")[0])) return `${what} is not a paragraph: "${needle.slice(0, 60)}".`;
    const where = session.getAnchorLocations([found.id]).locations[found.id];
    if (!where || !BODY_CHILD_PATH.test(where.elementPath))
        return `${what} is inside a table or a content control: only paragraphs of the body text can be inserted next to or deleted.`;
    return found;
}

/** The id of the paragraph mark the last operation recorded, from the revisions that are new since `before`. */
function newParagraphMarkId(session: Session, before: Set<string>, anchorId: string): string | null {
    for (const revision of session.listRevisions()) {
        if (before.has(revision.id)) continue;
        if (revision.anchorId !== anchorId && !revision.affectedAnchors.some((a) => a.id === anchorId)) continue;
        for (const key of revision.constituentKeys) {
            // «kind=ParaMark:<namespace>:<ins|del>:<id>», read by splitting (no backtracking pattern).
            if (!key.startsWith("kind=ParaMark:")) continue;
            const parts = key.split(":");
            const id = parts[parts.length - 1];
            const element = parts[parts.length - 2];
            if ((element === "ins" || element === "del") && /^\d+$/.test(id)) return id;
        }
    }
    return null;
}

function applyParagraphs(session: Session, edits: ParagraphEditInput[], summary: DocxEditSummary): { jobs: InsertedParagraphJob[]; sources: string[] } {
    const jobs: { token: string; text: string; sourceId: string }[] = [];
    edits.forEach((edit, index) => {
        const refuse = (reason: string) => summary.paragraphErrors!.push({ index, reason });
        const before = new Set(session.listRevisions().map((r) => r.id));
        if (edit.op === "delete") {
            const target = onlyBodyParagraph(session, edit.paragraph, "paragraph");
            if (typeof target === "string") return refuse(target);
            const shown = session.getAnchorInfo(target.id)?.textPreview ?? edit.paragraph;
            const done = session.deleteBlock(target.id);
            if (!done.success) return refuse(`The paragraph could not be deleted${done.error ? `: ${done.error.message ?? done.error.code}` : "."}`);
            const markId = newParagraphMarkId(session, before, target.id);
            if (!markId) {
                session.undo();
                return refuse("The paragraph deletion could not be recorded as a tracked change, so it was not made.");
            }
            summary.paragraphs!.push({
                index, op: "delete", id: `para-${index}-${Date.now()}`, delId: markId,
                deletedText: shown, insertedText: "", contextBefore: "", contextAfter: "", reason: edit.reason,
            });
            return;
        }
        const anchor = onlyBodyParagraph(session, edit.anchor, "anchor");
        if (typeof anchor === "string") return refuse(anchor);
        let source = anchor;
        if (edit.like !== undefined) {
            const model = onlyBodyParagraph(session, edit.like, "the paragraph to look like");
            if (typeof model === "string") return refuse(model);
            source = model;
        }
        const token = `LITTPARA${index}X${Math.random().toString(36).slice(2, 10)}`;
        const done = session.insertParagraph(anchor.id, edit.op === "insert_after" ? "after" : "before", token);
        const created = done.created?.[0]?.id;
        if (!done.success || !created) return refuse(`The paragraph could not be inserted${done.error ? `: ${done.error.message ?? done.error.code}` : "."}`);
        const markId = newParagraphMarkId(session, before, created);
        if (!markId) {
            session.undo();
            return refuse("The paragraph insertion could not be recorded as a tracked change, so it was not made.");
        }
        jobs.push({ token, text: edit.text, sourceId: source.id });
        summary.paragraphs!.push({
            index, op: edit.op, id: `para-${index}-${Date.now()}`, insId: markId,
            deletedText: "", insertedText: edit.text, contextBefore: edit.anchor.slice(0, 80), contextAfter: "", reason: edit.reason,
        });
    });
    // Positions are read once everything is inserted: they are what the saved package has.
    const locations = jobs.length ? session.getAnchorLocations([...new Set(jobs.map((j) => j.sourceId))]).locations : {};
    const finished: InsertedParagraphJob[] = [];
    const sources: string[] = [];
    for (const job of jobs) {
        const m = BODY_CHILD_PATH.exec(locations[job.sourceId]?.elementPath ?? "");
        if (m) finished.push({ token: job.token, text: job.text, sourceIndex: Number(m[1]) });
        else sources.push(job.token);
    }
    return { jobs: finished, sources };
}

/** The op: runs only in the parser process. Returns the packed result (see packEditResult). */
export async function runDocxEdit(input: ArrayBuffer, rawArgs: DocxEditArgs): Promise<Uint8Array> {
    // The one XML rule for every kind of text (xmlText.ts), before the file is opened.
    assertXmlSafeArgs(rawArgs);
    const args: DocxEditArgs = rawArgs.kind === "edit" ? { ...rawArgs, author: stripInvalidXmlChars(rawArgs.author) || "LiTT" } : rawArgs;
    let bytes: Uint8Array = new Uint8Array(input);
    if (args.kind === "resolve") {
        const summary = emptySummary("resolve");
        const out = await resolveTrackedChange(Buffer.from(bytes), args.changeIds, args.mode);
        summary.found = out.found;
        summary.foundIds = out.foundIds;
        if (out.tooLarge) summary.tooLarge = true;
        return packEditResult(summary, out.bytes);
    }
    if (args.kind === "edit") {
        const summary = emptySummary("edit");
        if (args.edits.length) {
            const done = await applyTrackedEdits(Buffer.from(bytes), args.edits, { author: args.author, maxChanges: MAX_TEXT_EDITS });
            summary.changes = done.changes;
            summary.errors = done.errors;
            summary.matches = done.matches;
            if (done.errors.some((e) => e.reason === DOCUMENT_TOO_LARGE_TO_EDIT)) summary.tooLarge = true;
            bytes = done.bytes;
        }
        const paragraphs = args.paragraphs ?? [];
        const comments = args.comments ?? [];
        if (args.formats.length || paragraphs.length || comments.length) {
            if (!(await bodyIsEditable(bytes))) {
                summary.tooLarge = true;
                summary.formatErrors = args.formats.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
                summary.paragraphErrors = paragraphs.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
                summary.commentErrors = comments.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
            } else {
                const { openDocxSession } = await loadEngine();
                const session = openDocxSession(bytes);
                let jobs: InsertedParagraphJob[] = [];
                let commentJobs: CommentJob[] = [];
                try {
                    // Only a mode of 1 records changes: 0 and 2 write directly, silently.
                    session.setRevisionAuthor(args.author);
                    session.setTrackedChanges(1);
                    // Comments first: they refer to the text the model read, before this call moves anything.
                    commentJobs = addCommentTokens(session, comments, args.author, summary.comments!, summary.commentErrors!);
                    applyFormats(session, args.formats, summary);
                    jobs = applyParagraphs(session, paragraphs, summary).jobs;
                    if (summary.formats.length || summary.paragraphs!.length || summary.comments!.length) bytes = session.save();
                } finally {
                    session.close();
                }
                if (jobs.length !== summary.paragraphs!.filter((p) => p.op !== "delete").length)
                    throw new Error("paragraph_source_unlocated: an inserted paragraph could not be completed");
                const finished = await finishInsertedParagraphs(bytes, jobs);
                if (finished.failed.length) throw new Error("paragraph_insert_incomplete: an inserted paragraph could not be completed");
                bytes = finished.bytes;
                const worded = await finishCommentTexts(bytes, commentJobs);
                if (worded.failed.length) throw new Error("comment_incomplete: a comment could not be completed");
                bytes = worded.bytes;
                // Every id each added or removed paragraph carries, for whoever looks for it in the editor.
                const marks = summary.paragraphs!.map((p) => p.insId ?? p.delId).filter((id): id is string => !!id);
                const all = await paragraphRevisionIds(bytes, marks);
                for (const paragraph of summary.paragraphs!) {
                    const ids = all[paragraph.insId ?? paragraph.delId ?? ""];
                    if (ids?.length) paragraph.wIds = ids;
                }
            }
        }
        return packEditResult(summary, summary.changes.length || summary.formats.length || summary.paragraphs!.length || summary.comments!.length ? bytes : new Uint8Array(input));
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
