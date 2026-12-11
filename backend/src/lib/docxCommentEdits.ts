// Comments the assistant writes, as native Word comments (`w:comment`), inside the isolated
// parser process (the `docxEdit` op). Two halves, like the paragraph inserts:
//   1. in the engine session (docxodus), one comment per anchor, with a unique token as its text:
//      the engine reads a comment's text as MARKDOWN (a `[x](url)` becomes a hyperlink, `*x*`
//      italics), which is not what a model's words may do;
//   2. on the saved package, the token in word/comments.xml is replaced by the model's words as
//      PLAIN text, XML-escaped, byte for byte. No field, no link, no formatting can get in.
// Nothing here runs in the API process (docxEditsIsolated guards it).

import JSZip from "jszip";
import { assistantCommentAuthor, ASSISTANT_COMMENT_INITIALS, type AppliedComment, type CommentEditInput } from "./docxEditInput";
import { getZipEntry, MAX_EDITABLE_DOCUMENT_XML_BYTES, readZipTextBounded, setZipEntry } from "./docxTrackedChanges";

/** The part of the engine's session this step uses (structural, so no engine import is needed here). */
export interface CommentSession {
    findAllByText(needle: string): { id: string }[];
    getAnchorInfo(anchorId: string): { textPreview?: string } | null;
    addComment(
        anchorId: string,
        span: { start: number; length: number } | null,
        author: string,
        markdown: string,
        opts?: { initials?: string; date?: string },
    ): { success: boolean; error?: { code?: string; message?: string } };
}

export interface CommentJob {
    token: string;
    text: string;
}

// Lone surrogates cannot be written to XML; a pair is kept.
const wellFormed = (text: string) => text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
const xmlText = (text: string) => wellFormed(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Step 1: attach a token-comment to each anchor that is found exactly once. Refusals carry their reason. */
export function addCommentTokens(
    session: CommentSession,
    edits: CommentEditInput[],
    person: string,
    applied: AppliedComment[],
    refused: { index: number; reason: string }[],
): CommentJob[] {
    const author = assistantCommentAuthor(person);
    const date = new Date().toISOString();
    const jobs: CommentJob[] = [];
    edits.forEach((edit, index) => {
        const refuse = (reason: string) => refused.push({ index, reason });
        const shown = edit.anchor.slice(0, 60);
        const hits = session.findAllByText(edit.anchor);
        if (hits.length === 0) return refuse(`anchor not found: "${shown}".`);
        if (hits.length > 1) return refuse(`anchor is ambiguous (${hits.length} paragraphs contain "${shown}"): use a longer piece of text.`);
        const text = session.getAnchorInfo(hits[0].id)?.textPreview ?? "";
        const start = text.indexOf(edit.anchor);
        if (start < 0) return refuse(`anchor not found in the text of its paragraph: "${shown}" (numbers the list shows are not part of the text).`);
        if (text.indexOf(edit.anchor, start + 1) >= 0) return refuse(`anchor occurs more than once in its paragraph ("${shown}"): use a longer piece of text.`);
        const token = `LITTCMT${index}X${Math.random().toString(36).slice(2, 10)}`;
        const done = session.addComment(hits[0].id, { start, length: edit.anchor.length }, author, token, { initials: ASSISTANT_COMMENT_INITIALS, date });
        if (!done.success) return refuse(`The comment could not be added${done.error ? `: ${done.error.message ?? done.error.code}` : "."}`);
        jobs.push({ token, text: edit.text });
        applied.push({ index, anchor: edit.anchor.slice(0, 80), text: edit.text, author });
    });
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
