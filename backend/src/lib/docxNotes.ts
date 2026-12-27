// What a person sees in a Word file besides its body: margin comments (with the
// text they point at, their replies and whether they are resolved), footnotes
// and endnotes. The body readers (docxTrackedChanges.ts) read only
// word/document.xml, so none of this is in the body text.
//
// This module builds a section that READERS append after the body
// (`withDocxNotes`; their body is `extractDocxReadingText`). It does not change
// the body: what matches or edits it keeps calling `extractDocxBodyText`. The
// section is text of the uploaded file, so it reaches a prompt only through the same fenced document path as the body,
// and every part of it is bounded here: it is parsed inside the extraction
// process (rule 5), never in the API process.
//
// Parser-only imports: the extraction worker loads this module.

import JSZip from "jszip";
import {
    createParser,
    elAttrs,
    elChildren,
    elName,
    getZipEntry,
    isTextNode,
    readZipTextBounded,
    type XNode,
} from "./docxTrackedChanges";
import { commentMarkOf, type CommentMark } from "./docxAudience";

export const DOCX_COMMENTS_HEADING = "--- Comentarios del documento ---";
export const DOCX_FOOTNOTES_HEADING = "--- Notas al pie ---";
export const DOCX_ENDNOTES_HEADING = "--- Notas finales ---";

/** Longest slice of the commented passage that is shown. */
export const MAX_ANCHOR_CHARS = 300;
/** Longest comment, reply or note that is shown. */
const MAX_ENTRY_CHARS = 4_000;
const MAX_COMMENTS = 500;
const MAX_NOTES = 500;
/** The whole section: more is cut with a notice. */
export const MAX_NOTES_SECTION_CHARS = 200_000;
/** Largest part (comments.xml, footnotes.xml, document.xml) that is read for this. */
const MAX_PART_BYTES = 8 * 1024 * 1024;

const TRUNCATED_NOTICE = "[… se omiten más comentarios o notas por tamaño]";

type Comment = { id: string; author: string; date: string; text: string; lastParaId: string };
type Note = { id: string; text: string };

/** One comment of a Word file, with its place in its thread. */
export type DocxComment = {
    /** Word's own `w:id`. */
    id: string;
    author: string;
    /** The day it was written. */
    date: string;
    /** When it was written, as the file says it: what tells one comment from another. */
    at: string;
    /** The text the comment points at (accepted view), "" when it points at none. */
    anchor: string;
    text: string;
    /** «[Interno]» / «[Cliente]» at the start of the text (docxAudience.ts). */
    mark: CommentMark | null;
    /** The `w:id` of the first comment of its thread; null when this is it. */
    parentId: string | null;
    resolved: boolean;
    /** Where its passage is among the commented passages of the body, for reading order. */
    position: number;
};
type Anchor = { text: string; pendingSeparator: boolean; full: boolean };

const attr = (n: XNode, name: string): string => {
    const v = elAttrs(n)[`@_${name}`];
    return typeof v === "string" ? v : "";
};

const clip = (text: string, max: number): string => {
    const one = text.replace(/\s+/g, " ").trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
};

/** The text of a run of nodes: every w:t, never a deleted one, paragraphs apart. */
function plainText(nodes: XNode[], maxChars = MAX_ENTRY_CHARS * 2): { text: string; lastParaId: string } {
    const out: string[] = [];
    let size = 0;
    let lastParaId = "";
    const stack: XNode[] = [...nodes].reverse();
    while (stack.length > 0 && size <= maxChars) {
        const n = stack.pop() as XNode;
        const name = elName(n);
        if (!name || name === "w:del") continue;
        if (name === "w:t") {
            let t = "";
            for (const k of elChildren(n)) if (isTextNode(k)) t += String(k["#text"] ?? "");
            out.push(t);
            size += t.length;
            continue;
        }
        if (name === "w:p") {
            lastParaId = attr(n, "w14:paraId") || lastParaId;
            if (out.length > 0) out.push(" ");
        }
        const kids = elChildren(n);
        for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    return { text: out.join(""), lastParaId };
}

async function readPart(zip: JSZip, path: string): Promise<XNode[] | null> {
    const entry = getZipEntry(zip, path);
    if (!entry) return null;
    const xml = await readZipTextBounded(entry, MAX_PART_BYTES);
    if (xml === null) return null;
    return createParser().parse(xml) as XNode[];
}

/** The children of the part's root element, by the root's name. */
function rootChildren(tree: XNode[], rootName: string): XNode[] {
    for (const top of tree) if (elName(top) === rootName) return elChildren(top);
    return [];
}

function readComments(tree: XNode[] | null, limit = MAX_COMMENTS): Comment[] {
    if (!tree) return [];
    const out: Comment[] = [];
    for (const c of rootChildren(tree, "w:comments")) {
        if (elName(c) !== "w:comment" || out.length >= limit) continue;
        const { text, lastParaId } = plainText(elChildren(c));
        out.push({ id: attr(c, "w:id"), author: attr(c, "w:author"), date: attr(c, "w:date"), text, lastParaId });
    }
    return out;
}

/** Thread links and resolved state from commentsExtended.xml, by the comment's last paragraph id. */
function readThreads(tree: XNode[] | null): Map<string, { parent: string; done: boolean }> {
    const out = new Map<string, { parent: string; done: boolean }>();
    if (!tree) return out;
    for (const e of rootChildren(tree, "w15:commentsEx")) {
        if (elName(e) !== "w15:commentEx") continue;
        const id = attr(e, "w15:paraId");
        if (!id) continue;
        const done = attr(e, "w15:done");
        out.set(id, { parent: attr(e, "w15:paraIdParent"), done: done === "1" || done === "true" });
    }
    return out;
}

function readNotes(tree: XNode[] | null, root: string, item: string): Note[] {
    if (!tree) return [];
    const out: Note[] = [];
    for (const n of rootChildren(tree, root)) {
        // Separators and continuation notices carry a w:type: they are not notes.
        if (elName(n) !== item || attr(n, "w:type") || out.length >= MAX_NOTES) continue;
        const text = clip(plainText(elChildren(n)).text, MAX_ENTRY_CHARS);
        if (text) out.push({ id: attr(n, "w:id"), text });
    }
    return out;
}

/**
 * One pass over document.xml in order: the text each wanted comment's range
 * covers (accepted view, bounded) and the order notes are referenced in.
 */
function walkDocument(tree: XNode[], wanted: Set<string>) {
    const anchors = new Map<string, Anchor>();
    const active = new Set<string>();
    const commentOrder = new Map<string, number>();
    const seen = (id: string) => { if (!commentOrder.has(id)) commentOrder.set(id, commentOrder.size); };
    const footnoteOrder: string[] = [];
    const endnoteOrder: string[] = [];
    const END_OF_PARAGRAPH = { "#end": [] } as XNode;
    const stack: XNode[] = [...tree].reverse();
    while (stack.length > 0) {
        const n = stack.pop() as XNode;
        if (n === END_OF_PARAGRAPH) {
            for (const id of active) { const a = anchors.get(id); if (a) a.pendingSeparator = true; }
            continue;
        }
        const name = elName(n);
        if (!name || name === "w:del") continue;
        if (name === "w:commentRangeStart") {
            const id = attr(n, "w:id");
            seen(id);
            if (wanted.has(id)) { active.add(id); if (!anchors.has(id)) anchors.set(id, { text: "", pendingSeparator: false, full: false }); }
            continue;
        }
        if (name === "w:commentRangeEnd") { active.delete(attr(n, "w:id")); continue; }
        if (name === "w:commentReference") { seen(attr(n, "w:id")); continue; }
        if (name === "w:footnoteReference") { footnoteOrder.push(attr(n, "w:id")); continue; }
        if (name === "w:endnoteReference") { endnoteOrder.push(attr(n, "w:id")); continue; }
        if (name === "w:t") {
            if (active.size === 0) continue;
            let t = "";
            for (const k of elChildren(n)) if (isTextNode(k)) t += String(k["#text"] ?? "");
            for (const id of active) {
                const a = anchors.get(id);
                if (!a || a.full) continue;
                if (a.pendingSeparator && a.text) a.text += " ";
                a.pendingSeparator = false;
                a.text += t;
                if (a.text.length > MAX_ANCHOR_CHARS * 2) a.full = true;
            }
            continue;
        }
        if (name === "w:p") stack.push(END_OF_PARAGRAPH);
        const kids = elChildren(n);
        for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    return { anchors, commentOrder, footnoteOrder, endnoteOrder };
}

/** The day of a date of the file, and an author's name, as they are shown. */
export const dayOf = (date: string) => (/^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : clip(date, 40));
export const shownAuthor = (author: string) => clip(author, 120) || "Autor desconocido";

/** The comments with their threads resolved: a reply of a reply belongs to the thread's first comment. */
function structured(comments: Comment[], threads: ReturnType<typeof readThreads>, anchors: Map<string, Anchor>, order: Map<string, number>): DocxComment[] {
    const byPara = new Map<string, Comment>();
    for (const c of comments) if (c.lastParaId) byPara.set(c.lastParaId, c);
    const parentOf = (c: Comment) => {
        const parent = threads.get(c.lastParaId)?.parent;
        return parent ? byPara.get(parent) : undefined;
    };
    const rootOf = (c: Comment) => {
        const passed = new Set([c]);
        let at = c;
        for (let next = parentOf(at); next; next = parentOf(at)) {
            // A loop of parents is no thread.
            if (passed.has(next)) return c;
            passed.add(next);
            at = next;
        }
        return at;
    };
    return comments.map((c) => {
        const root = rootOf(c);
        return {
            id: c.id,
            author: shownAuthor(c.author),
            date: c.date ? dayOf(c.date) : "",
            at: clip(c.date, 40),
            anchor: clip(anchors.get(c.id)?.text ?? "", MAX_ANCHOR_CHARS),
            text: clip(c.text, MAX_ENTRY_CHARS),
            mark: commentMarkOf(c.text),
            parentId: root === c ? null : root.id,
            resolved: threads.get(c.lastParaId)?.done ?? false,
            position: order.get(c.id) ?? order.size,
        };
    });
}

function commentsSection(comments: DocxComment[]): string {
    if (comments.length === 0) return "";
    const entries = comments.filter((c) => c.parentId === null).map((c, i) => {
        const done = c.resolved ? " (Resuelto)" : "";
        const lines = [`[${i + 1}] ${c.author}${c.date ? `, ${c.date}` : ""}${done}`];
        if (c.anchor) lines.push(`Texto comentado: «${c.anchor}»`);
        lines.push(`Comentario: ${c.text}`);
        for (const r of comments.filter((r) => r.parentId === c.id)) {
            lines.push(`  Respuesta de ${r.author}${r.date ? ` (${r.date})` : ""}: ${r.text}`);
        }
        return lines.join("\n");
    });
    return `${DOCX_COMMENTS_HEADING}\n${entries.join("\n\n")}`;
}

/**
 * The comments of a Word file as a list, in the order of the comments part.
 * `complete` is false when the file has comments, or their threading, that
 * this did not read (a part past the size bound, more comments than `limit`):
 * a caller that must see every comment refuses then.
 * `placed` is false when the body is past the size bound: the comments are
 * there, without the text they point at or their order in the document.
 */
export async function readDocxComments(bytes: Buffer, limit = MAX_COMMENTS): Promise<{ comments: DocxComment[]; complete: boolean; placed: boolean }> {
    const zip = await JSZip.loadAsync(bytes);
    const commentsTree = await readPart(zip, "word/comments.xml");
    const threadsTree = await readPart(zip, "word/commentsExtended.xml");
    const comments = readComments(commentsTree, limit);
    const unread = (tree: XNode[] | null, path: string) => tree === null && getZipEntry(zip, path) !== null;
    const total = commentsTree ? rootChildren(commentsTree, "w:comments").filter((c) => elName(c) === "w:comment").length : 0;
    const complete = total === comments.length && !unread(commentsTree, "word/comments.xml") && !unread(threadsTree, "word/commentsExtended.xml");
    if (comments.length === 0) return { comments: [], complete, placed: true };
    const document = await readPart(zip, "word/document.xml");
    const walked = document ? walkDocument(document, new Set(comments.map((c) => c.id))) : null;
    return {
        comments: structured(comments, readThreads(threadsTree), walked?.anchors ?? new Map(), walked?.commentOrder ?? new Map()),
        complete,
        placed: !unread(document, "word/document.xml"),
    };
}

function notesSection(heading: string, notes: Note[], order: string[]): string {
    if (notes.length === 0) return "";
    // Word numbers notes by where they are referenced, not by their id.
    const position = (n: Note) => { const i = order.indexOf(n.id); return i < 0 ? order.length : i; };
    const sorted = notes.map((n, i) => ({ n, i })).sort((a, b) => position(a.n) - position(b.n) || a.i - b.i);
    return `${heading}\n${sorted.map(({ n }, i) => `[${i + 1}] ${n.text}`).join("\n")}`;
}

/** The section that follows a Word file's body: its comments, footnotes and endnotes, or "" when it has none. */
export async function docxNotesSection(bytes: Buffer): Promise<string> {
    const zip = await JSZip.loadAsync(bytes);
    const commentsTree = await readPart(zip, "word/comments.xml");
    const comments = readComments(commentsTree);
    const footnotes = readNotes(await readPart(zip, "word/footnotes.xml"), "w:footnotes", "w:footnote");
    const endnotes = readNotes(await readPart(zip, "word/endnotes.xml"), "w:endnotes", "w:endnote");
    if (comments.length === 0 && footnotes.length === 0 && endnotes.length === 0) return "";
    const document = await readPart(zip, "word/document.xml");
    const walked = document
        ? walkDocument(document, new Set(comments.map((c) => c.id)))
        : { anchors: new Map<string, Anchor>(), commentOrder: new Map<string, number>(), footnoteOrder: [], endnoteOrder: [] };
    const threads = readThreads(await readPart(zip, "word/commentsExtended.xml"));
    const section = [
        commentsSection(structured(comments, threads, walked.anchors, walked.commentOrder)),
        notesSection(DOCX_FOOTNOTES_HEADING, footnotes, walked.footnoteOrder),
        notesSection(DOCX_ENDNOTES_HEADING, endnotes, walked.endnoteOrder),
    ].filter(Boolean).join("\n\n");
    return section.length > MAX_NOTES_SECTION_CHARS
        ? `${section.slice(0, MAX_NOTES_SECTION_CHARS)}\n${TRUNCATED_NOTICE}`
        : section;
}

/**
 * The text a reader gets for a Word file: `body` unchanged, then the notes
 * section. A part that cannot be read leaves the body alone: the notes are
 * an addition, never a reason for a read to fail.
 */
export async function withDocxNotes(body: string, bytes: Buffer): Promise<string> {
    let section = "";
    try {
        section = await docxNotesSection(bytes);
    } catch {
        return body;
    }
    return section ? (body ? `${body}\n\n${section}` : section) : body;
}

/**
 * A stored Word text back in its parts: the body as it was (one line per
 * paragraph), and the lines of its footnotes and endnotes without the numbers
 * written above. The comments are in neither. The section starts at a heading
 * of this module after an empty line, the comments' one when there is one.
 */
export function splitDocxNotes(text: string): { body: string; notes: string[] } {
    const lines = text.split("\n");
    let start = -1;
    for (const heading of [DOCX_COMMENTS_HEADING, DOCX_FOOTNOTES_HEADING, DOCX_ENDNOTES_HEADING]) {
        const at = lines.lastIndexOf(heading);
        if (at === 0 || (at > 0 && lines[at - 1] === "")) {
            start = at;
            break;
        }
    }
    if (start < 0) return { body: text, notes: [] };
    const notes: string[] = [];
    let comments = false;
    for (const line of lines.slice(start)) {
        if (line === DOCX_COMMENTS_HEADING) comments = true;
        else if (line === DOCX_FOOTNOTES_HEADING || line === DOCX_ENDNOTES_HEADING) comments = false;
        else if (!comments && line && line !== TRUNCATED_NOTICE) notes.push(line.replace(/^\[\d{1,4}\] /, ""));
    }
    return { body: lines.slice(0, Math.max(start - 1, 0)).join("\n"), notes };
}
