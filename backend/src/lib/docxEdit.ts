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
//             the new paragraph takes its neighbour's numbering and format) and
//             tracked table-row inserts and deletes (the same way, cell by cell).
//   comment   native Word comments by the assistant (docxCommentEdits: plain text, «Name (LiTT)»).
//   resolve   accept or reject single tracked changes by their w:id.
//   cleanCopy every tracked change accepted; comments kept or removed.
//   comments  the comments of the file as a list (docxNotes) and, asked with the ids of the pending changes,
//             a count of the other tracked changes (docxInventory), nothing written.
//   around    the text of its paragraph on each side of changes found by their w:id, nothing written.
//   paragraphs  the paragraphs by number, in one view of the tracked changes, or the
//             index of the document (with headers and footers), nothing written.
//   refind    the pending changes of the current file looked for in the one that replaces it
//             (docxRefind): their new w:ids, or closed; nothing written.
//   export    the file that leaves LiTT: the comments its reader may not see removed, and the
//             reasons of the pending changes added as comments next to them.
//
// The engine (docxodus, WebAssembly) silently ignores fields it does not know
// (`fontSize` for `fontSizePts`), so every field is checked HERE, before the
// engine sees it, and an unknown one is refused with the list of known ones.

import JSZip from "jszip";
import { loadEngine } from "./docxCompare";
import {
    applyTrackedEdits,
    bodyOf,
    isElement,
    bodyParagraphs,
    createBuilder,
    createParser,
    DOCUMENT_TOO_LARGE_TO_EDIT,
    elAttrs,
    elChildren,
    elName,
    ensureXmlDeclaration,
    getZipEntry,
    MAX_EDITABLE_DOCUMENT_XML_BYTES,
    paragraphMark,
    paragraphPieces,
    paragraphsIn,
    partsOf,
    readZipTextBounded,
    resolveTrackedChange,
    rowMarks,
    setZipEntry,
    verticalMerge,
    type ParagraphPiece,
    type WalkedParagraph,
    type XNode,
} from "./docxTrackedChanges";
import { commentMarkOf, mayRead, type CommentAudience } from "./docxAudience";
import {
    assertXmlSafeArgs,
    assistantCommentAuthor,
    ASSISTANT_COMMENT_INITIALS,
    MAX_TEXT_EDITS,
    packEditResult,
    paragraphLine,
    type AroundText,
    type DocxEditArgs,
    type DocxEditSummary,
    type ExportChange,
    type ExportCounts,
    type FormatEditInput,
    type ParagraphEditInput,
    type ParagraphLocator,
    type ParagraphsRead,
    type ParagraphView,
    type ReadParagraph,
    type RowEditInput,
    unpackComparePair,
} from "./docxEditInput";
import { inspectDocx, MAX_PART_BYTES, otherTrackedMarks, type OtherTrackedMarks } from "./docxInventory";
import { readDocxComments } from "./docxNotes";
import { validateDocxPackage } from "./docxpackagevalidation";
import { finishInsertedParagraphs, paragraphRevisionIds, type InsertedParagraphJob } from "./docxParagraphEdits";
import { refindPendingChanges } from "./docxRefind";
import { stripInvalidXmlChars } from "./xmlText";
import { isAllocationFailure } from "./extraction/limits";
import { addCommentTokens, finishCommentTexts, paragraphOwnText, threadRoot, type CommentJob } from "./docxCommentEdits";

// ---- inside the parser process ----

const emptySummary = (kind: DocxEditArgs["kind"]): DocxEditSummary => ({ kind, changes: [], errors: [], formats: [], formatErrors: [], paragraphs: [], paragraphErrors: [], rows: [], rowErrors: [], comments: [], commentErrors: [] });

/** The package and its word/document.xml; `xml` is null past the editable size (read in a bounded way; never a whole inflate). */
async function readBody(bytes: Uint8Array): Promise<{ zip: JSZip; xml: string | null }> {
    const zip = await JSZip.loadAsync(bytes);
    const entry = getZipEntry(zip, "word/document.xml");
    if (!entry) throw new Error("document.xml missing from docx");
    return { zip, xml: await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES) };
}

const bodyIsEditable = async (bytes: Uint8Array): Promise<boolean> => (await readBody(bytes)).xml !== null;

/** The body of a document.xml: its element path and children, and its paragraphs by number (the position in the list, from 1). */
function walkBody(xml: string): { path: string | null; children: XNode[]; paragraphs: WalkedParagraph[] } {
    const body = bodyOf(createParser().parse(xml) as XNode[]);
    return body ? { path: body.path, children: body.children, paragraphs: paragraphsIn(body.children, body.path) } : { path: null, children: [], paragraphs: [] };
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

const MAIN_PART = "/word/document.xml";
const ONE_STEP = /^\/\*\[(\d+)\]$/;
const PARAGRAPH_KINDS = new Set(["p", "li", "h"]);

/**
 * The position among the body's children of the element an anchor is at; null
 * when it is not a direct child of the body. The engine's element paths are
 * relative to their part, and a paragraph of a note or of a comment has one of
 * the same shape: the part is asked first. Then the path has to be the body's
 * own (`body`, see `bodyOf`: a page colour puts w:body second) plus one step.
 */
function bodyChildIndex(where: { partUri: string; elementPath: string } | null | undefined, body: string | null): number | null {
    if (!where || body === null || where.partUri !== MAIN_PART || !where.elementPath.startsWith(body)) return null;
    const step = ONE_STEP.exec(where.elementPath.slice(body.length));
    return step ? Number(step[1]) : null;
}

/** The engine's paragraph anchors of the body part, by their element path. */
function paragraphAnchors(session: Session): Map<string, string> {
    const out = new Map<string, string>();
    for (const [id, where] of Object.entries(session.getAnchorLocations(null).locations))
        if (where?.partUri === MAIN_PART && PARAGRAPH_KINDS.has(id.split(":")[0])) out.set(where.elementPath, id);
    return out;
}

type Numbered = (paragraph: number) => { id: string } | string;

/**
 * Paragraph numbers as anchors, taken before the session's first operation: the
 * ids keep naming their paragraphs when others are inserted or deleted, so
 * every number of a call is one of the file as it was read.
 */
function numberedParagraphs(anchors: Map<string, string>, walked: WalkedParagraph[]): Numbered {
    const ids = walked.map((p) => anchors.get(p.path));
    return (paragraph) => {
        if (!(paragraph >= 1 && paragraph <= ids.length)) return `paragraph ${paragraph} does not exist: paragraphs run from 1 to ${ids.length}.`;
        const id = ids[paragraph - 1];
        return id ? { id } : `paragraph ${paragraph} cannot be addressed by its number in this file: use a piece of its text.`;
    };
}

/**
 * The one paragraph a text or a number names, at the top level of the body: not in a table or a
 * content control, nor in another part (a note, a comment, a header or a footer). `body` is the body's path.
 */
function onlyBodyParagraph(session: Session, locator: ParagraphLocator, what: string, numbered: Numbered, body: string | null): { id: string } | string {
    const found = typeof locator === "number" ? numbered(locator) : onlyAnchor(session, locator, what);
    if (typeof found === "string") return found;
    const named = typeof locator === "number" ? `paragraph ${locator}` : what;
    if (!PARAGRAPH_KINDS.has(found.id.split(":")[0])) return typeof locator === "number" ? `${named} is not a paragraph.` : `${named} is not a paragraph: "${locator.slice(0, 60)}".`;
    if (bodyChildIndex(session.getAnchorLocations([found.id]).locations[found.id], body) === null)
        return `${named} is inside a table or a content control: only paragraphs of the body text can be inserted next to or deleted.`;
    return found;
}

/**
 * Whether the paragraph holds a tracked insertion by `author`, its paragraph mark included. The engine
 * removes those without trace when the same author deletes the paragraph.
 */
function holdsInsertionBy(node: XNode, author: string): boolean {
    return (elName(node) === "w:ins" && elAttrs(node)["@_w:author"] === author) || elChildren(node).some((child) => holdsInsertionBy(child, author));
}

/** The id of the mark of this element and kind among a revision's constituent keys. */
function markIdIn(keys: readonly string[], element: "ParaMark" | "RowMark", kind: "ins" | "del"): string | null {
    for (const key of keys) {
        // «kind=ParaMark:<namespace>:<ins|del>:<id>», read by splitting (no backtracking pattern).
        if (!key.startsWith(`kind=${element}:`)) continue;
        const parts = key.split(":");
        const id = parts[parts.length - 1];
        if (parts[parts.length - 2] === kind && /^\d+$/.test(id)) return id;
    }
    return null;
}

/**
 * The id of the paragraph mark of this kind the last operation recorded, from the revisions that are new
 * since `before`. A paragraph already proposed by another carries that mark too: its id is not this one.
 */
function newParagraphMarkId(session: Session, before: Set<string>, anchorId: string, kind: "ins" | "del"): string | null {
    for (const revision of session.listRevisions()) {
        if (before.has(revision.id)) continue;
        if (revision.anchorId !== anchorId && !revision.affectedAnchors.some((a) => a.id === anchorId)) continue;
        const id = markIdIn(revision.constituentKeys, "ParaMark", kind);
        if (id) return id;
    }
    return null;
}

/** Every constituent of every revision in the session, by key. */
const revisionKeys = (session: Session): string[] => session.listRevisions().flatMap((r) => r.constituentKeys);

function applyParagraphs(session: Session, edits: ParagraphEditInput[], summary: DocxEditSummary, numbered: Numbered, body: string | null, read: Map<string, XNode>, author: string): { jobs: InsertedParagraphJob[]; sources: string[] } {
    const jobs: { token: string; text: string; sourceId: string }[] = [];
    edits.forEach((edit, index) => {
        const refuse = (reason: string) => summary.paragraphErrors!.push({ index, reason });
        const before = new Set(session.listRevisions().map((r) => r.id));
        if (edit.op === "delete") {
            const target = onlyBodyParagraph(session, edit.paragraph, "paragraph", numbered, body);
            if (typeof target === "string") return refuse(target);
            // The whole text of the paragraph: it is what the change is recorded with.
            const shown = paragraphOwnText(session.getAnchorInfo(target.id)) ?? String(edit.paragraph);
            const node = read.get(target.id);
            if (!node) return refuse("The paragraph could not be checked for pending changes, so it was not deleted.");
            if (holdsInsertionBy(node, author))
                return refuse("The paragraph holds a pending insertion by the same author, and deleting it would erase that change without trace. Accept or reject that change first, then delete the paragraph.");
            const done = session.deleteBlock(target.id);
            if (!done.success) return refuse(`The paragraph could not be deleted${done.error ? `: ${done.error.message ?? done.error.code}` : "."}`);
            const markId = newParagraphMarkId(session, before, target.id, "del");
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
        const anchor = onlyBodyParagraph(session, edit.anchor, "anchor", numbered, body);
        if (typeof anchor === "string") return refuse(anchor);
        let source = anchor;
        if (edit.like !== undefined) {
            const model = onlyBodyParagraph(session, edit.like, "the paragraph to look like", numbered, body);
            if (typeof model === "string") return refuse(model);
            source = model;
        }
        const token = `LITTPARA${index}X${Math.random().toString(36).slice(2, 10)}`;
        const done = session.insertParagraph(anchor.id, edit.op === "insert_after" ? "after" : "before", token);
        const created = done.created?.[0]?.id;
        if (!done.success || !created) return refuse(`The paragraph could not be inserted${done.error ? `: ${done.error.message ?? done.error.code}` : "."}`);
        const markId = newParagraphMarkId(session, before, created, "ins");
        if (!markId) {
            session.undo();
            return refuse("The paragraph insertion could not be recorded as a tracked change, so it was not made.");
        }
        jobs.push({ token, text: edit.text, sourceId: source.id });
        // What the change is shown next to: the words that named the anchor, or the anchor's own.
        const near = typeof edit.anchor === "number" ? (paragraphOwnText(session.getAnchorInfo(anchor.id)) ?? "") : edit.anchor;
        summary.paragraphs!.push({
            index, op: edit.op, id: `para-${index}-${Date.now()}`, insId: markId,
            deletedText: "", insertedText: edit.text, contextBefore: near.slice(0, 80), contextAfter: "", reason: edit.reason,
        });
    });
    // Positions are read once everything is inserted: they are what the saved package has.
    const locations = jobs.length ? session.getAnchorLocations([...new Set(jobs.map((j) => j.sourceId))]).locations : {};
    const finished: InsertedParagraphJob[] = [];
    const sources: string[] = [];
    for (const job of jobs) {
        const sourceIndex = bodyChildIndex(locations[job.sourceId], body);
        if (sourceIndex !== null) finished.push({ token: job.token, text: job.text, sourceIndex });
        else sources.push(job.token);
    }
    return { jobs: finished, sources };
}

/** The row a numbered paragraph is in (the innermost table's), its table and the paragraph's cell with its path. */
type RowPlace = { cellPath: string; row: XNode; table: XNode };

/** `path` is the paragraph's element path; `body` and `bodyPath` are the body it was walked from. */
function rowPlaceOf(body: XNode[], bodyPath: string, path: string): RowPlace | null {
    let nodes = body;
    let here = bodyPath;
    let table: XNode | undefined;
    let row: XNode | undefined;
    let place: RowPlace | null = null;
    for (const step of path.slice(bodyPath.length).split("/").slice(1)) {
        const at = Number(step.slice(2, -1));
        const node = nodes.filter(isElement)[at - 1];
        if (!node) return null;
        here += `/${step}`;
        const name = elName(node);
        if (name === "w:tbl") table = node;
        else if (name === "w:tr") row = node;
        else if (name === "w:tc" && row && table) place = { cellPath: here, row, table };
        nodes = elChildren(node);
    }
    return place;
}

/** What a paragraph shows once every change is accepted, links and controls included. */
const shownText = (paragraph: XNode): string =>
    paragraphPieces(elChildren(paragraph))
        .filter((piece) => !piece.del && piece.zone !== "movedFrom")
        .map((piece) => piece.text)
        .join("");

/** A row's text as it is recorded: its cells from left to right, the paragraphs of one cell joined by a space. */
const rowText = (row: XNode): string =>
    partsOf(row, "w:tc")
        .map((cell) => paragraphsIn(elChildren(cell), "").map((p) => shownText(p.node)).filter(Boolean).join(" "))
        .join(" | ");

const holds = (node: XNode, inner: XNode): boolean => elChildren(node).some((child) => child === inner || holds(child, inner));

/**
 * The engine's cell anchors of the body part, by their element path. Taken before the session's first
 * operation, as the paragraph anchors are: the ids keep naming their cells, the paths do not.
 */
function cellAnchors(session: Session): Map<string, string> {
    const out = new Map<string, string>();
    for (const [id, where] of Object.entries(session.getAnchorLocations(null).locations))
        if (where?.partUri === MAIN_PART && id.startsWith("tc:")) out.set(where.elementPath, id);
    return out;
}

/**
 * Tracked table-row inserts and deletes. Every row is located in the file as it was read, with the cell
 * anchors taken when the session opened (`cells`); a refusal writes nothing for its item.
 */
function applyRows(session: Session, edits: RowEditInput[], summary: DocxEditSummary, numbered: Numbered, body: ReturnType<typeof walkBody>, cells: Map<string, string>, author: string): InsertedParagraphJob[] {
    const jobs: InsertedParagraphJob[] = [];
    const deleted = new Set<XNode>();
    /** The rows of the file next to which this call has inserted one. */
    const extended: XNode[] = [];
    edits.forEach((edit, index) => {
        const refuse = (reason: string) => summary.rowErrors!.push({ index, reason });
        const paragraph = body.paragraphs[edit.paragraph - 1];
        // Out of range: the same refusal the other numbered edits give. The row needs no anchor of the paragraph.
        if (!paragraph) return refuse(numbered(edit.paragraph) as string);
        const place = rowPlaceOf(body.children, body.path!, paragraph.path);
        if (!place) return refuse(`paragraph ${edit.paragraph} is not in a table: a row is named by the number of a paragraph that is in it.`);
        const cell = cells.get(place.cellPath);
        if (!cell) return refuse(`The row of paragraph ${edit.paragraph} cannot be addressed in this file.`);
        if (rowMarks(place.row).length)
            return refuse("That row is already a pending inserted or deleted row. Accept or reject that change first.");
        const before = new Set(revisionKeys(session));
        const newRowMark = (kind: "ins" | "del") => markIdIn(revisionKeys(session).filter((key) => !before.has(key)), "RowMark", kind);
        const why = (done: { error?: { message?: string; code?: string } }) => (done.error ? `: ${done.error.message ?? done.error.code}` : ".");
        const record = { index, op: edit.op, id: `row-${index}-${Date.now()}`, deletedText: "", insertedText: "", contextBefore: "", contextAfter: "", reason: edit.reason };
        if (edit.op === "delete") {
            if (deleted.has(place.row)) return refuse("This call already deletes that row.");
            // A row this call inserted inside this one is as much a pending insertion as one the file had.
            if (holdsInsertionBy(place.row, author) || extended.some((row) => holds(place.row, row)))
                return refuse("The row holds a pending insertion by the same author, and deleting it would erase that change without trace. Accept or reject that change first, then delete the row.");
            if (partsOf(place.table, "w:tr").every((row) => row === place.row || deleted.has(row) || rowMarks(row).some((mark) => mark.kind === "w:del")))
                return refuse("The table would be left without rows: a whole table cannot be deleted here.");
            const done = session.deleteTableRow(cell);
            if (!done.success) return refuse(`The row could not be deleted${why(done)}`);
            const markId = newRowMark("del");
            if (!markId) {
                session.undo();
                return refuse("The row deletion could not be recorded as a tracked change, so it was not made.");
            }
            deleted.add(place.row);
            summary.rows!.push({ ...record, delId: markId, deletedText: rowText(place.row) });
            return;
        }
        const models = partsOf(place.row, "w:tc");
        // Word shows nothing of a cell that continues a vertical merge: text given to one would travel unseen in
        // the file. Only above the row where a merge starts is the new cell known to be a cell of its own.
        const unseen = edit.cells.findIndex((text, at) => {
            const merge = text && models[at] ? verticalMerge(models[at]) : null;
            return merge !== null && !(merge === "restart" && edit.op === "insert_before");
        });
        if (unseen >= 0) return refuse(`cells[${unseen}]: that cell continues a cell merged downwards, where Word does not show text. Leave it empty ("").`);
        const done = session.insertTableRow(cell, edit.op === "insert_after" ? "after" : "before");
        const created = done.created?.map((anchor) => anchor.id) ?? [];
        if (!done.success || created.length === 0) return refuse(`The row could not be inserted${why(done)}`);
        // Each operation on the session is one step to undo.
        let steps = 1;
        const takeBack = (reason: string) => {
            while (steps-- > 0) session.undo();
            refuse(reason);
        };
        if (edit.cells.length > created.length) return takeBack(`The row has ${created.length} cell(s): cells takes at most that many texts.`);
        const markId = newRowMark("ins");
        if (!markId) return takeBack("The row insertion could not be recorded as a tracked change, so it was not made.");
        const where = session.getAnchorLocations(created).locations;
        created.sort((a, b) => where[a]!.elementPath.localeCompare(where[b]!.elementPath, "en", { numeric: true }));
        const own: InsertedParagraphJob[] = [];
        for (const [at, target] of created.entries()) {
            const token = `LITTROW${index}C${at}X${Math.random().toString(36).slice(2, 10)}`;
            const written = session.replaceCellContent(target, token);
            if (!written.success) return takeBack(`The new row could not be filled${why(written)}`);
            steps++;
            own.push({ token, text: edit.cells[at] ?? "", source: models[at] && partsOf(models[at], "w:p")[0] });
        }
        jobs.push(...own);
        extended.push(place.row);
        summary.rows!.push({ ...record, insId: markId, insertedText: edit.cells.join(" | "), contextBefore: shownText(paragraph.node).slice(0, 80) });
    });
    return jobs;
}

/** A file the ops below produced is refused unless it is a Word package LiTT accepts. */
async function assertValidPackage(bytes: Uint8Array): Promise<void> {
    if (!(await validateDocxPackage(new Uint8Array(bytes).buffer as ArrayBuffer))) throw new Error("docx_output_invalid: the produced file is not a valid Word package");
}

/** A reason as the one paragraph of plain text a comment holds. */
const reasonText = (reason: string): string =>
    stripInvalidXmlChars(reason).replace(/[\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean).join(" ");

/**
 * The comments `audience` may not read: the marked ones and the whole thread of
 * a marked first comment. Both the engine's view and the reader's are asked
 * (their marks and their threads), so neither alone lets one through.
 */
async function excludedComments(bytes: Uint8Array, session: Session, audience: CommentAudience): Promise<Set<string>> {
    const excluded = new Set<string>();
    if (audience === "internal") return excluded;
    const read = await readDocxComments(Buffer.from(bytes), Number.MAX_SAFE_INTEGER);
    if (!read.complete) throw new Error("export_comments_unread: the comments could not all be read");
    const byReader = new Set(read.comments.filter((c) => !mayRead(audience, c.mark)).map((c) => c.id));
    for (const c of read.comments) if (c.parentId !== null && byReader.has(c.parentId)) byReader.add(c.id);
    const all = session.listComments();
    const own = (c: (typeof all)[number]) => byReader.has(String(c.id)) || !mayRead(audience, commentMarkOf(c.text));
    for (const c of all) if (own(c) || own(threadRoot(c, all))) excluded.add(c.anchorId);
    return excluded;
}

/**
 * One change can be marked in several pieces with the same w:id (a later change typed inside it), and the engine
 * takes no comment on any of them. In the copy being exported, each piece after the first of the marks that are to
 * carry a reason gets an id of its own; `splitFrom` says which id it was split from.
 */
async function separatePieces(bytes: Uint8Array, changes: ExportChange[]): Promise<{ bytes: Uint8Array; splitFrom: Map<string, string> }> {
    const commented = new Set(changes.filter((c) => c.reason).map((c) => c.insId ?? c.delId));
    const splitFrom = new Map<string, string>();
    const { zip, xml } = await readBody(bytes);
    const tree = createParser().parse(xml!) as XNode[];
    const marks: XNode[] = [];
    const visit = (node: XNode) => {
        if (elName(node) === "w:ins" || elName(node) === "w:del") marks.push(node);
        elChildren(node).forEach(visit);
    };
    tree.forEach(visit);
    let last = marks.reduce((max, node) => Math.max(max, Number(elAttrs(node)["@_w:id"]) || 0), 0);
    const seen = new Set<string>();
    for (const node of marks) {
        const attrs = elAttrs(node);
        const id = attrs["@_w:id"];
        // A paragraph's or a row's mark holds nothing: it is not a piece of the text.
        if (!commented.has(id) || !elChildren(node).some(elName)) continue;
        if (!seen.has(id)) seen.add(id);
        else splitFrom.set((attrs["@_w:id"] = String(++last)), id);
    }
    if (!splitFrom.size) return { bytes, splitFrom };
    setZipEntry(zip, "word/document.xml", ensureXmlDeclaration(createBuilder().build(tree)));
    return { bytes: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), splitFrom };
}

/** Writes the reasons of the pending changes next to them. Counts what the file marks and what could not be added. */
function addReasons(session: Session, changes: ExportChange[], splitFrom: Map<string, string>, audience: CommentAudience, add: boolean, counts: ExportCounts): CommentJob[] {
    const revisions = changes.length ? session.listRevisions() : [];
    const carrying = (id: string | null) => (id ? revisions.filter((r) => r.constituentIds.some((own) => (splitFrom.get(own) ?? own) === id)) : []);
    const date = new Date().toISOString();
    const jobs: CommentJob[] = [];
    changes.forEach((change, index) => {
        if (carrying(change.insId).length || carrying(change.delId).length) counts.changesMarked++;
        const reason = reasonText(change.reason);
        if (!reason) return counts.changesWithoutReason++;
        if (!add) return;
        if (!mayRead(audience, commentMarkOf(reason))) return counts.reasonsWithheld++;
        // On the insertion when there is one, else on the deletion; and only on the text that was recorded.
        const [id, type, text] = change.insId ? [change.insId, "insert", change.insertedText] : [change.delId, "delete", change.deletedText];
        // The pieces of a split mark are read together and the comment goes on the first. A paragraph's
        // revision ends with its mark, shown as «¶».
        const found = carrying(id).filter((r) => r.type === type);
        if (!found.length || found.map((r) => r.text.replace(/¶$/, "")).join("") !== text) return counts.reasonsNotAdded++;
        const token = `LITTWHY${index}X${Math.random().toString(36).slice(2, 10)}`;
        const done = session.addCommentToRevision(found[0].id, assistantCommentAuthor(found[0].author ?? ""), token, { initials: ASSISTANT_COMMENT_INITIALS, date });
        if (!done.success) return counts.reasonsNotAdded++;
        counts.reasonsAdded++;
        jobs.push({ token, text: reason });
    });
    return jobs;
}

async function exportFile(input: Uint8Array, args: Extract<DocxEditArgs, { kind: "export" }>): Promise<{ summary: DocxEditSummary; bytes: Uint8Array }> {
    const summary = emptySummary("export");
    if (!(await bodyIsEditable(input))) return { summary: { ...summary, tooLarge: true }, bytes: new Uint8Array(0) };
    const counts: ExportCounts = { commentsKept: 0, commentsRemoved: 0, changesMarked: 0, changesWithoutReason: 0, reasonsAdded: 0, reasonsWithheld: 0, reasonsNotAdded: 0 };
    const { openDocxSession } = await loadEngine();
    const source = args.addReasons ? await separatePieces(input, args.changes) : { bytes: input, splitFrom: new Map<string, string>() };
    const session = openDocxSession(source.bytes);
    let jobs: CommentJob[];
    let bytes: Uint8Array;
    try {
        const before = session.listComments().length;
        const excluded = await excludedComments(input, session, args.audience);
        for (const anchorId of excluded) session.removeComment(anchorId);
        const left = session.listComments();
        // Fails closed: a comment that stays when it must go means nothing is made.
        if (left.length !== before - excluded.size || left.some((c) => excluded.has(c.anchorId)))
            throw new Error("export_comment_unremovable: a marked comment could not be removed");
        counts.commentsKept = left.length;
        counts.commentsRemoved = excluded.size;
        jobs = addReasons(session, args.changes, source.splitFrom, args.audience, args.addReasons, counts);
        bytes = session.save();
    } finally {
        session.close();
    }
    const worded = await finishCommentTexts(bytes, jobs);
    if (worded.failed.length) throw new Error("comment_incomplete: a comment could not be completed");
    if (args.audience !== "internal") {
        // The produced file, read back: nothing its reader may not see is in it.
        const read = await readDocxComments(Buffer.from(worded.bytes), Number.MAX_SAFE_INTEGER);
        if (!read.complete || read.comments.some((c) => !mayRead(args.audience, c.mark)))
            throw new Error("export_comment_unremovable: a marked comment is still in the file");
    }
    await assertValidPackage(worded.bytes);
    return { summary: { ...summary, exported: counts }, bytes: worded.bytes };
}

const ZONE_MARKS = { movedFrom: "moved from here", movedTo: "moved to here", enclosed: "inside a link or control" } as const;

/** The pieces of one zone, each change marked; a replacement is written old first. */
function markedSpans(pieces: ParagraphPiece[]): string {
    // Adjacent pieces with the same change read as one mark.
    const spans: ParagraphPiece[] = [];
    for (const piece of pieces) {
        const last = spans[spans.length - 1];
        if (last && last.ins === piece.ins && last.del === piece.del) last.text += piece.text;
        else spans.push({ ...piece });
    }
    for (let i = 1; i < spans.length; i++) {
        const [first, second] = [spans[i - 1], spans[i]];
        if (first.ins && !first.del && second.del && !second.ins) {
            spans.splice(i - 1, 2, second, first);
            i++;
        }
    }
    return spans
        .map((s) => {
            const struck = s.del ? `{--${s.text}--}` : s.text;
            return s.ins ? `{++${struck}++}` : struck;
        })
        .join("");
}

/**
 * A paragraph's text in one view. «final» and «original» are the body zone only;
 * «marked» has every zone, each change in its place.
 */
function viewText(pieces: ParagraphPiece[], view: ParagraphView): string {
    if (view !== "marked") {
        return pieces.filter((p) => p.zone === "body" && !(view === "final" ? p.del : p.ins)).map((p) => p.text).join("");
    }
    const written = pieces.filter((p) => p.text);
    let out = "";
    for (let i = 0; i < written.length; ) {
        const { zone } = written[i];
        let end = i + 1;
        while (end < written.length && written[end].zone === zone) end++;
        const text = markedSpans(written.slice(i, end));
        out += zone === "body" ? text : `{${ZONE_MARKS[zone]}: ${text}}`;
        i = end;
    }
    return out;
}

/** Has text that only the marked view shows. */
const hasMarkedOnlyText = (pieces: ParagraphPiece[]): boolean => pieces.some((p) => p.zone !== "body" && p.text.trim() !== "");

/** The first `max` UTF-16 units of `text`, never half a character. */
function wholeCharacters(text: string, max: number): string {
    let out = "";
    for (const character of text) {
        if (out.length + character.length > max) break;
        out += character;
    }
    return out;
}

const childNamed = (node: XNode, name: string): XNode | undefined => elChildren(node).find((c) => elName(c) === name);

/** The w:val of the child `name` of a paragraph's or a style's properties. */
function propertyValue(holder: XNode, name: string): string | undefined {
    const pPr = childNamed(holder, "w:pPr");
    const found = pPr && childNamed(pPr, name);
    return found ? elAttrs(found)["@_w:val"] : undefined;
}

/** `w:outlineLvl` of the paragraph, else of its style (without following w:basedOn); 9 is body text. */
function headingLevel(paragraph: XNode, styles: Map<string, string>): number | null {
    const own = propertyValue(paragraph, "w:outlineLvl") ?? styles.get(propertyValue(paragraph, "w:pStyle") ?? "");
    const level = own === undefined ? NaN : Number(own);
    return Number.isInteger(level) && level >= 0 && level < 9 ? level + 1 : null;
}

/** The outline level of each style that declares one. */
async function styleOutlineLevels(zip: JSZip): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const entry = getZipEntry(zip, "word/styles.xml");
    const xml = entry ? await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES) : null;
    if (xml === null) return out;
    for (const top of createParser().parse(xml) as XNode[]) {
        if (elName(top) !== "w:styles") continue;
        for (const style of elChildren(top)) {
            const level = elName(style) === "w:style" ? propertyValue(style, "w:outlineLvl") : undefined;
            if (level !== undefined) out.set(elAttrs(style)["@_w:styleId"] ?? "", level);
        }
    }
    return out;
}

/** The most header and footer text the index carries, within its own cap. */
const MAX_HEADER_FOOTER_CHARS = 10_000;
/** How much of each paragraph the index shows. */
const OUTLINE_PARAGRAPH_CHARS = 80;
/** How many numbers of paragraphs with marked-only text an answer names. */
const MARKED_ONLY_NUMBERS = 50;

/** The header and footer parts that carry text, headers first. */
async function headersAndFooters(zip: JSZip): Promise<{ found: NonNullable<ParagraphsRead["headersAndFooters"]>; cut: boolean }> {
    const parts = Object.keys(zip.files)
        .flatMap((name) => {
            const match = /^word[\/\\](header|footer)\d*\.xml$/.exec(name);
            return match ? [{ name, kind: match[1] as "header" | "footer" }] : [];
        })
        .sort((a, b) => b.kind.localeCompare(a.kind) || a.name.localeCompare(b.name, "en", { numeric: true }));
    const found: NonNullable<ParagraphsRead["headersAndFooters"]> = [];
    let room = MAX_HEADER_FOOTER_CHARS;
    let cut = false;
    for (const { name, kind } of parts) {
        const xml = await readZipTextBounded(zip.files[name], MAX_PART_BYTES);
        if (xml === null) {
            cut = true;
            continue;
        }
        const root = (createParser().parse(xml) as XNode[]).find((n) => elName(n) === (kind === "header" ? "w:hdr" : "w:ftr"));
        // Nothing here is edited from a connection: all the text that is not deleted, of every zone.
        const text = paragraphsIn(root ? elChildren(root) : [], "")
            .map((p) => paragraphPieces(elChildren(p.node)).filter((piece) => !piece.del).map((piece) => piece.text).join(""))
            .filter((line) => line.trim())
            .join("\n");
        if (!text) continue;
        if (text.length > room) cut = true;
        if (room > 0) found.push({ kind, text: wholeCharacters(text, room) });
        room -= Math.min(room, text.length);
    }
    return { found, cut };
}

/** Paragraphs by number, as many as fit `maxChars` of lines; the file is only read. */
async function readParagraphs(input: Uint8Array, args: Extract<DocxEditArgs, { kind: "paragraphs" }>): Promise<DocxEditSummary> {
    const summary = emptySummary("paragraphs");
    const { zip, xml } = await readBody(input);
    if (xml === null) return { ...summary, tooLarge: true };
    const tree = createParser().parse(xml) as XNode[];
    const walked = bodyParagraphs(tree) ?? [];
    const styles = await styleOutlineLevels(zip);
    const first = args.from ?? 1;
    const last = Math.min(args.to ?? walked.length, walked.length);
    const read: ParagraphsRead = { paragraphs: [], paragraphCount: walked.length, next: null, cut: null };
    // Of the whole document, not of the page asked for: nothing is left out of the other views unsaid.
    const markedOnly = walked.flatMap((p, index) => (hasMarkedOnlyText(paragraphPieces(elChildren(p.node))) ? [index + 1] : []));
    if (markedOnly.length) read.markedOnly = { count: markedOnly.length, numbers: markedOnly.slice(0, MARKED_ONLY_NUMBERS) };
    let used = 0;
    if (args.outline) {
        const inventory = await inspectDocx(Buffer.from(input));
        read.comments = inventory.comments;
        read.insertions = inventory.tracked_insertions;
        read.deletions = inventory.tracked_deletions;
        let tables = 0;
        const count = (node: XNode) => {
            if (elName(node) === "w:tbl") tables++;
            for (const child of elChildren(node)) count(child);
        };
        tree.forEach(count);
        read.tables = tables;
        if (first === 1) {
            const { found, cut } = await headersAndFooters(zip);
            read.headersAndFooters = found;
            read.headersAndFootersCut = cut;
            used = found.reduce((sum, part) => sum + part.text.length, 0);
        }
    }

    // The list numbers come from the engine. A read never fails for a label: without one the paragraph says none.
    let session: Session | null = null;
    let anchors = new Map<string, string>();
    try {
        const { openDocxSession } = await loadEngine();
        session = openDocxSession(input);
        anchors = paragraphAnchors(session);
    } catch {
        // No labels for this file.
    }
    const labelOf = (path: string): string | null => {
        const id = anchors.get(path);
        // A plain paragraph («p») has no number: the engine is asked about list items and headings.
        if (!session || !id || id.startsWith("p:")) return null;
        try {
            return session.getAnchorInfo(id)?.autoNumberPrefix?.replace(/\s+/g, " ").trim() || null;
        } catch {
            return null;
        }
    };
    try {
        for (let number = first; number <= last; number++) {
            const { node, path, inTable } = walked[number - 1];
            const children = elChildren(node);
            const pieces = paragraphPieces(children);
            const outside = hasMarkedOnlyText(pieces);
            let text = viewText(pieces, args.view);
            // The index lists a paragraph whose text only the marked view shows, and says so.
            if (!text.trim() && !(args.outline && outside)) continue;
            if (args.outline) {
                const points = Array.from(text);
                if (points.length > OUTLINE_PARAGRAPH_CHARS) text = `${points.slice(0, OUTLINE_PARAGRAPH_CHARS).join("")}…`;
            }
            const mark = paragraphMark(node)?.kind;
            const paragraph: ReadParagraph = {
                number,
                label: labelOf(path),
                text,
                level: headingLevel(node, styles),
                inTable,
                changed:
                    !!mark ||
                    pieces.some((p) => p.ins || p.del || p.zone === "movedFrom" || p.zone === "movedTo") ||
                    children.some((c) => elName(c) === "w:moveFrom" || elName(c) === "w:moveTo"),
                mark: mark === "w:ins" ? "inserted" : mark === "w:del" ? "deleted" : null,
                markedOnly: outside,
            };
            const size = paragraphLine(paragraph, !!args.outline).length + 1;
            if (used + size > args.maxChars) {
                if (read.paragraphs.length) {
                    read.next = number;
                    break;
                }
                // Longer than a whole answer by itself: it is cut, and said so.
                const room = Math.max(0, args.maxChars - used - (size - paragraph.text.length));
                read.paragraphs.push({ ...paragraph, text: wholeCharacters(paragraph.text, room) });
                read.cut = number;
                if (number < walked.length) read.next = number + 1;
                break;
            }
            used += size;
            read.paragraphs.push(paragraph);
        }
    } finally {
        session?.close();
    }
    if (read.next === null && read.cut === null && last < walked.length) read.next = last + 1;
    return { ...summary, read };
}

/**
 * The side of `text[start, end)` next to a change, at most `chars` characters,
 * «…» where it was cut: the end of what comes before, the start of what comes
 * after. Only a window of the text is split into characters, however long the
 * paragraph is.
 */
function beside(text: string, start: number, end: number, chars: number, side: "before" | "after"): string {
    const window = 2 * chars + 2;
    const near = side === "before" ? text.slice(Math.max(start, end - window), end) : text.slice(start, Math.min(end, start + window));
    const points = Array.from(near);
    if (end - start <= window && points.length <= chars) return near;
    return side === "before" ? `…${points.slice(1 - chars).join("")}` : `${points.slice(0, chars - 1).join("")}…`;
}

/**
 * The text of its paragraph around each change, one walk of the body for all of
 * them. A change is the pieces under a mark with one of its `w:id`s; its answer
 * is what the paragraph reads before the first and after the last of them, with
 * every change applied (as the «final» view reads). Null when no piece is the
 * change's, or its pieces are in more than one paragraph.
 */
async function readAround(input: Uint8Array, args: Extract<DocxEditArgs, { kind: "around" }>): Promise<DocxEditSummary> {
    const around: (AroundText | null)[] = args.changes.map(() => null);
    const summary = { ...emptySummary("around"), around };
    const { xml } = await readBody(input);
    if (xml === null) return { ...summary, tooLarge: true };
    const owners = new Map<string, number[]>();
    args.changes.forEach((ids, change) => {
        for (const id of ids) owners.set(id, [...(owners.get(id) ?? []), change]);
    });
    const seen = new Set<number>();
    for (const { node } of bodyParagraphs(createParser().parse(xml) as XNode[]) ?? []) {
        const pieces = paragraphPieces(elChildren(node), true);
        // Where each change of this paragraph starts and ends, among its pieces.
        const spans = new Map<number, { first: number; last: number }>();
        pieces.forEach((piece, index) => {
            for (const id of piece.ids ?? [])
                for (const change of owners.get(id) ?? []) {
                    const span = spans.get(change);
                    if (span) span.last = index;
                    else spans.set(change, { first: index, last: index });
                }
        });
        if (!spans.size) continue;
        // The paragraph as it reads, and where each piece begins in it.
        let text = "";
        const offsets = pieces.map((piece) => {
            const offset = text.length;
            if (piece.zone === "body" && !piece.del) text += piece.text;
            return offset;
        });
        offsets.push(text.length);
        for (const [change, { first, last }] of spans) {
            around[change] = seen.has(change)
                ? null
                : { before: beside(text, 0, offsets[first], args.chars, "before"), after: beside(text, offsets[last + 1], text.length, args.chars, "after") };
            seen.add(change);
        }
    }
    return summary;
}

/**
 * The tracked changes of the body that no pending change marks; null when the
 * body is past the editable size. A pending change is known by its `w:id`s, and
 * one that is a whole paragraph or row by that of its mark, which stands for
 * the marks inside it of the same kind and author (`paragraphRevisionIds`).
 */
async function readOtherMarks(input: Uint8Array, ownMarkIds: string[]): Promise<OtherTrackedMarks | null> {
    const entry = getZipEntry(await JSZip.loadAsync(input), "word/document.xml");
    // A package without a body has no tracked changes to count.
    const xml = entry ? await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES) : "";
    if (xml === null) return null;
    const own = new Set(ownMarkIds);
    if (ownMarkIds.length)
        for (const ids of Object.values(await paragraphRevisionIds(input, ownMarkIds))) for (const id of ids) own.add(id);
    return otherTrackedMarks(xml, own);
}

/**
 * The pending changes of the file that was current looked for in the one that replaces it. A new file
 * that is not a Word file, and a body past the editable size in either, are answered for the whole call.
 */
async function refind(input: ArrayBuffer, args: Extract<DocxEditArgs, { kind: "refind" }>): Promise<DocxEditSummary> {
    const summary = emptySummary("refind");
    const { original, modified } = unpackComparePair(input);
    const previous = (await readBody(original)).xml;
    let next: string | null;
    try {
        next = (await readBody(modified)).xml;
    } catch (error) {
        // Not being able to hold the file says nothing about the file.
        if (isAllocationFailure(error)) throw error;
        return { ...summary, unreadable: true };
    }
    if (previous === null || next === null) return { ...summary, tooLarge: true };
    const refound = refindPendingChanges(previous, next, args.changes);
    return refound ? { ...summary, refound } : { ...summary, unreadable: true };
}

/** The op: runs only in the parser process. Returns the packed result (see packEditResult). */
export async function runDocxEdit(input: ArrayBuffer, rawArgs: DocxEditArgs): Promise<Uint8Array> {
    // The one XML rule for every kind of text (xmlText.ts), before the file is opened.
    assertXmlSafeArgs(rawArgs);
    const args: DocxEditArgs = rawArgs.kind === "edit" ? { ...rawArgs, author: stripInvalidXmlChars(rawArgs.author) || "LiTT" } : rawArgs;
    let bytes: Uint8Array = new Uint8Array(input);
    if (args.kind === "resolve") {
        const summary = emptySummary("resolve");
        const out = await resolveTrackedChange(Buffer.from(bytes), args.changeIds, args.mode, args.otherPending ?? []);
        summary.found = out.found;
        summary.foundIds = out.foundIds;
        summary.removedIds = out.removedIds;
        summary.rejectedWithIds = out.rejectedWithIds;
        summary.madeOnPendingIds = out.madeOnPendingIds;
        if (out.tooLarge) summary.tooLarge = true;
        return packEditResult(summary, out.bytes);
    }
    if (args.kind === "comments") {
        const read = await readDocxComments(Buffer.from(bytes));
        const otherMarks = args.ownMarkIds ? await readOtherMarks(bytes, args.ownMarkIds) : undefined;
        return packEditResult({ ...emptySummary("comments"), commentList: read.comments, commentListComplete: read.complete && read.placed, otherMarks }, new Uint8Array(0));
    }
    if (args.kind === "paragraphs") return packEditResult(await readParagraphs(bytes, args), new Uint8Array(0));
    if (args.kind === "around") return packEditResult(await readAround(bytes, args), new Uint8Array(0));
    if (args.kind === "refind") return packEditResult(await refind(input, args), new Uint8Array(0));
    if (args.kind === "export") {
        const out = await exportFile(bytes, args);
        return packEditResult(out.summary, out.bytes);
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
        const rows = args.rows ?? [];
        const comments = args.comments ?? [];
        if (args.formats.length || paragraphs.length || rows.length || comments.length) {
            const { xml } = await readBody(bytes);
            if (xml === null) {
                summary.tooLarge = true;
                summary.formatErrors = args.formats.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
                summary.paragraphErrors = paragraphs.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
                summary.rowErrors = rows.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
                summary.commentErrors = comments.map((_, index) => ({ index, reason: DOCUMENT_TOO_LARGE_TO_EDIT }));
            } else {
                const { openDocxSession } = await loadEngine();
                const session = openDocxSession(bytes);
                // The substitutions above add and remove no paragraph: the numbers are those of the file read.
                const body = paragraphs.length || rows.length || comments.length ? walkBody(xml) : { path: null, children: [], paragraphs: [] };
                let jobs: InsertedParagraphJob[] = [];
                let rowJobs: InsertedParagraphJob[] = [];
                let commentJobs: CommentJob[] = [];
                try {
                    // Only a mode of 1 records changes: 0 and 2 write directly, silently.
                    session.setRevisionAuthor(args.author);
                    session.setTrackedChanges(1);
                    const anchors = paragraphAnchors(session);
                    const cells = rows.length ? cellAnchors(session) : new Map<string, string>();
                    const numbered = numberedParagraphs(anchors, body.paragraphs);
                    // Each paragraph as it was read, substitutions of this call included.
                    const read = new Map(body.paragraphs.flatMap(({ node, path }) => (anchors.has(path) ? [[anchors.get(path)!, node] as const] : [])));
                    // Comments first: they refer to the text the model read, before this call moves anything.
                    commentJobs = addCommentTokens(session, comments, args.author, args.commentLocale ?? "es-MX", summary.comments!, summary.commentErrors!, numbered);
                    applyFormats(session, args.formats, summary);
                    jobs = applyParagraphs(session, paragraphs, summary, numbered, body.path, read, args.author).jobs;
                    rowJobs = applyRows(session, rows, summary, numbered, body, cells, args.author);
                    if (summary.formats.length || summary.paragraphs!.length || summary.rows!.length || summary.comments!.length) bytes = session.save();
                } finally {
                    session.close();
                }
                if (jobs.length !== summary.paragraphs!.filter((p) => p.op !== "delete").length)
                    throw new Error("paragraph_source_unlocated: an inserted paragraph could not be completed");
                const finished = await finishInsertedParagraphs(bytes, [...jobs, ...rowJobs]);
                if (finished.failed.length) throw new Error("paragraph_insert_incomplete: an inserted paragraph could not be completed");
                bytes = finished.bytes;
                const worded = await finishCommentTexts(bytes, commentJobs);
                if (worded.failed.length) throw new Error("comment_incomplete: a comment could not be completed");
                bytes = worded.bytes;
                // The ids each added or removed paragraph or row carries, for whoever looks for it in the editor.
                const whole = [...summary.paragraphs!, ...summary.rows!];
                const all = await paragraphRevisionIds(bytes, whole.map((c) => c.insId ?? c.delId).filter((id): id is string => !!id));
                for (const change of whole) {
                    const ids = all[change.insId ?? change.delId ?? ""];
                    if (ids?.length) change.wIds = ids;
                }
            }
        }
        return packEditResult(summary, summary.changes.length || summary.formats.length || summary.paragraphs!.length || summary.rows!.length || summary.comments!.length ? bytes : new Uint8Array(input));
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
            for (const comment of comments) session.removeComment(comment.anchorId);
            // Fails closed: a copy asked without comments carries none, or is not made.
            if (session.listComments().length) throw new Error("clean_copy_unresolvable: a comment could not be removed");
            if (comments.length) summary.commentsRemoved = comments.length;
        }
        bytes = session.save();
    } finally {
        session.close();
    }
    await assertValidPackage(bytes);
    return packEditResult(summary, bytes);
}
