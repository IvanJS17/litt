// Comments the assistant writes, as native Word comments (`w:comment`), inside the isolated
// parser process (the `docxEdit` op): new comments, replies and resolved threads. Two halves,
// like the paragraph inserts:
//   1. in the engine session (docxodus), one comment per anchor or reply, with a unique token as its text:
//      the engine reads a comment's text as MARKDOWN (a `[x](url)` becomes a hyperlink, `*x*`
//      italics), which is not what a model's words may do;
//   2. on the saved package, the token in word/comments.xml is replaced by the model's words as
//      PLAIN text, XML-escaped, byte for byte. No field, no link, no formatting can get in.
// Nothing here runs in the API process (docxEditsIsolated guards it).

import type { UiLocale } from "@mike/contracts";
import JSZip from "jszip";
import { audiencePrefix } from "./docxAudience";
import { assistantCommentAuthor, ASSISTANT_COMMENT_INITIALS, MAX_COMMENT_CHARS, type AppliedComment, type CommentEditInput } from "./docxEditInput";
import { getZipEntry, MAX_EDITABLE_DOCUMENT_XML_BYTES, readZipTextBounded, setZipEntry } from "./docxTrackedChanges";

/** The part of the engine's session this step uses (structural, so no engine import is needed here). */
export interface CommentSession {
    findAllByText(needle: string): { id: string }[];
    getAnchorInfo(anchorId: string): ParagraphInfo | null;
    addComment(
        anchorId: string,
        span: { start: number; length: number } | null,
        author: string,
        markdown: string,
        opts?: { initials?: string; date?: string },
    ): CommentResult;
    listComments(): SessionComment[];
    addCommentReply(parentAnchorId: string, author: string, markdown: string, opts?: { initials?: string; date?: string }): CommentResult;
    setCommentResolved(anchorId: string, resolved: boolean): CommentResult;
}

type CommentResult = { success: boolean; error?: { code?: string; message?: string } };
type ParagraphInfo = { textPreview?: string; visibleText?: string; autoNumberPrefix?: string };

/**
 * A paragraph's own text, whole: what its comments' positions and its tracked
 * changes are counted in. The engine's preview is cut at 80 characters, and its
 * visible text starts with the list number, which is not part of the text.
 */
export function paragraphOwnText(info: ParagraphInfo | null): string | undefined {
    const text = info?.visibleText;
    if (text === undefined) return info?.textPreview;
    const number = info?.autoNumberPrefix ? `${info.autoNumberPrefix} ` : "";
    return text.startsWith(number) ? text.slice(number.length) : text;
}
export type SessionComment = { anchorId: string; id: number; text: string; parentAnchorId?: string };

/** The first comment of the thread `comment` is in. */
export function threadRoot<T extends SessionComment>(comment: T, all: readonly T[]): T {
    const passed = new Set<T>([comment]);
    let at = comment;
    for (;;) {
        const next = all.find((c) => c.anchorId === at.parentAnchorId);
        if (!next) return at;
        // A loop of parents is no thread.
        if (passed.has(next)) return comment;
        passed.add(next);
        at = next;
    }
}

export interface CommentJob {
    token: string;
    text: string;
}

// Lone surrogates cannot be written to XML; a pair is kept.
const wellFormed = (text: string) => text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
const xmlText = (text: string) => wellFormed(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Step 1: attach a token-comment to each anchor that is found exactly once, or
 * to the comment replied to, and resolve the threads asked for (after the
 * replies, so a new reply is resolved with its thread). Refusals carry their reason.
 */
export function addCommentTokens(
    session: CommentSession,
    edits: CommentEditInput[],
    person: string,
    locale: UiLocale,
    applied: AppliedComment[],
    refused: { index: number; reason: string }[],
    /** The engine's anchor of a paragraph number, or why there is none. */
    numbered: (paragraph: number) => { id: string } | string,
): CommentJob[] {
    const author = assistantCommentAuthor(person);
    const date = new Date().toISOString();
    const opts = { initials: ASSISTANT_COMMENT_INITIALS, date };
    const jobs: CommentJob[] = [];
    // The ids a caller can name are those of the file as it was read, never one this call adds.
    const before = edits.some((e) => e.op === "reply" || e.op === "resolve") ? session.listComments() : [];
    const named = (id: string) => before.find((c) => String(c.id) === id);
    const why = (done: CommentResult) => (done.error ? `: ${done.error.message ?? done.error.code}` : ".");
    const resolutions: { index: number; comment_id: string }[] = [];
    edits.forEach((edit, index) => {
        const refuse = (reason: string) => refused.push({ index, reason });
        if (edit.op === "resolve") return resolutions.push({ index, comment_id: edit.comment_id });
        const text = (edit.audience ? audiencePrefix(edit.audience, locale) : "") + edit.text;
        if (text.length > MAX_COMMENT_CHARS)
            return refuse(`text is too long: at most ${MAX_COMMENT_CHARS} characters per comment, its mark included.`);
        const token = `LITTCMT${index}X${Math.random().toString(36).slice(2, 10)}`;
        if (edit.op === "reply") {
            const target = named(edit.comment_id);
            if (!target) return refuse(`comment_id ${edit.comment_id} is not a comment of this version.`);
            // Word threads have one level: a reply to a reply joins the thread.
            const done = session.addCommentReply(threadRoot(target, before).anchorId, author, token, opts);
            if (!done.success) return refuse(`The reply could not be added${why(done)}`);
            jobs.push({ token, text });
            return applied.push({ index, op: "reply", anchor: "", comment_id: edit.comment_id, text, author });
        }
        const shown = edit.anchor.slice(0, 60);
        let hits: { id: string }[];
        if (edit.paragraph === undefined) hits = session.findAllByText(edit.anchor);
        else {
            const named = numbered(edit.paragraph);
            if (typeof named === "string") return refuse(named);
            hits = [named];
        }
        if (hits.length === 0) return refuse(`anchor not found: "${shown}".`);
        if (hits.length > 1) return refuse(`anchor is ambiguous (${hits.length} paragraphs contain "${shown}"): use a longer piece of text.`);
        const paragraph = paragraphOwnText(session.getAnchorInfo(hits[0].id)) ?? "";
        const start = paragraph.indexOf(edit.anchor);
        if (start < 0) return refuse(`anchor not found in the text of ${edit.paragraph === undefined ? "its paragraph" : `paragraph ${edit.paragraph}`}: "${shown}" (numbers the list shows are not part of the text).`);
        if (paragraph.indexOf(edit.anchor, start + 1) >= 0) return refuse(`anchor occurs more than once in its paragraph ("${shown}"): use a longer piece of text.`);
        const done = session.addComment(hits[0].id, { start, length: edit.anchor.length }, author, token, opts);
        if (!done.success) return refuse(`The comment could not be added${why(done)}`);
        jobs.push({ token, text });
        applied.push({ index, anchor: edit.anchor.slice(0, 80), text, author });
    });
    for (const { index, comment_id } of resolutions) {
        const target = named(comment_id);
        if (!target) {
            refused.push({ index, reason: `comment_id ${comment_id} is not a comment of this version.` });
            continue;
        }
        const all = session.listComments();
        const root = threadRoot(target, before).anchorId;
        // The whole thread: the engine resolves one comment (and what hangs from it) at a time.
        const failed = all.filter((c) => threadRoot(c, all).anchorId === root)
            .map((c) => session.setCommentResolved(c.anchorId, true))
            .find((done) => !done.success);
        if (failed) refused.push({ index, reason: `The thread could not be resolved${why(failed)}` });
        else applied.push({ index, op: "resolve", anchor: "", comment_id, text: "", author });
    }
    return jobs;
}

/** Step 2: the model's words, literal, in place of each token. Returns the tokens that could not be placed (the caller refuses the package). */
export async function finishCommentTexts(bytes: Uint8Array, jobs: CommentJob[]): Promise<{ bytes: Uint8Array; failed: string[] }> {
    if (jobs.length === 0) return { bytes, failed: [] };
    const zip = await JSZip.loadAsync(bytes);
    const entry = getZipEntry(zip, "word/comments.xml");
    if (!entry) return { bytes, failed: jobs.map((j) => j.token) };
    let xml = await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES);
    if (xml === null) return { bytes, failed: jobs.map((j) => j.token) };
    const failed: string[] = [];
    for (const job of jobs) {
        const marker = `>${job.token}<`;
        if (xml.split(marker).length !== 2) {
            failed.push(job.token);
            continue;
        }
        // A function replacement: «$&» in the model's words is text, not a pattern.
        const literal = xmlText(job.text);
        xml = xml.replace(marker, () => `>${literal}<`);
    }
    if (failed.length) return { bytes, failed };
    setZipEntry(zip, "word/comments.xml", xml);
    return { bytes: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), failed };
}
