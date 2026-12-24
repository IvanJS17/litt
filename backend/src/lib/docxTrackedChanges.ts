/**
 * DOCX tracked-changes helpers.
 *
 * `applyTrackedEdits` rewrites a .docx so that the requested substitutions
 * appear as `<w:ins>` / `<w:del>` tracked changes rather than direct text
 * replacements. `resolveTrackedChange` accepts or rejects one change by
 * its `w:id`, producing a new .docx with only that change collapsed.
 *
 * Only text inside `<w:p><w:r><w:t>` is considered. Headers, footers,
 * comments, footnotes are left alone. Pre-existing tracked changes in the
 * paragraph are presented to the matcher in *accepted view*: w:ins runs are
 * treated as normal text, w:del wrappers are invisible. When a new edit's
 * range lands on runs inside a pre-existing w:ins, the wrapper is dropped
 * (accepting that insertion) before the new change is emitted.
 */

import { isWordChar, widenToWords } from "./docxEditDisplay";
import JSZip from "jszip";
import { XMLParser, XMLBuilder } from "fast-xml-parser";

// ---------------------------------------------------------------------------
// JSZip path helpers
// ---------------------------------------------------------------------------
//
// Some older Windows/Word archives store entries with backslash path
// separators (e.g. `word\document.xml`) even though the zip spec requires
// forward slashes. JSZip looks up entries by exact string, so
// `zip.file("word/document.xml")` misses those files. These helpers accept
// the canonical forward-slash form and transparently fall back to the
// backslash variant for both reads and writes.

export function getZipEntry(zip: JSZip, pathSlash: string) {
    const direct = zip.file(pathSlash);
    if (direct) return direct;
    return zip.file(pathSlash.replace(/\//g, "\\"));
}

export function setZipEntry(
    zip: JSZip,
    pathSlash: string,
    content: string | Buffer,
): void {
    const backslash = pathSlash.replace(/\//g, "\\");
    // If the archive already stores the entry under backslashes, keep it
    // there so we don't emit both variants side by side.
    if (!zip.file(pathSlash) && zip.file(backslash)) {
        zip.file(backslash, content);
        return;
    }
    zip.file(pathSlash, content);
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface EditInput {
    find: string;
    replace: string;
    context_before: string;
    context_after: string;
    reason?: string;
    /**
     * Which appearance of `find` (with its context as given) to change, counted in document
     * order: a number from 1, or "all". Without it the appearance has to be the only one.
     */
    occurrence?: number | "all";
    /** Only this paragraph is searched (its number, from 1: see `bodyParagraphs`); `occurrence` counts inside it. */
    paragraph?: number;
}

export interface AppliedChange {
    id: string;
    delId?: string;
    insId?: string;
    /** Every revision id the change carries in the file (a paragraph's mark and its words). */
    wIds?: string[];
    deletedText: string;
    insertedText: string;
    contextBefore: string;
    contextAfter: string;
    reason?: string;
    /** The index, among the edits of the call, of the text edit that made this change. */
    editIndex?: number;
    /** The same texts as the change, sent when it was widened to whole words (docxEditDisplay.ts). */
    displayDeleted?: string;
    displayInserted?: string;
}

export interface EditError {
    index: number;
    reason: string;
}

export interface ApplyTrackedEditsResult {
    bytes: Buffer;
    changes: AppliedChange[];
    errors: EditError[];
    /** Per edit: how many places its `find` and context matched. */
    matches: number[];
}

// ---------------------------------------------------------------------------
// Preserve-order tree helpers
// ---------------------------------------------------------------------------

export type XNode = Record<string, unknown>;

const ATTR_KEY = ":@";
export const TEXT_KEY = "#text";

export function elName(n: unknown): string | null {
    if (!n || typeof n !== "object") return null;
    for (const k of Object.keys(n as XNode)) {
        if (k === ATTR_KEY || k === TEXT_KEY) continue;
        return k;
    }
    return null;
}

export function isTextNode(n: unknown): n is { [TEXT_KEY]: string } {
    if (!n || typeof n !== "object") return false;
    const obj = n as XNode;
    return TEXT_KEY in obj && elName(n) === null;
}

export function elChildren(n: unknown): XNode[] {
    const name = elName(n);
    if (!name) return [];
    const v = (n as XNode)[name];
    return Array.isArray(v) ? (v as XNode[]) : [];
}

export function setChildren(n: XNode, children: XNode[]): void {
    const name = elName(n);
    if (!name) return;
    n[name] = children;
}

export function elAttrs(n: unknown): Record<string, string> {
    if (!n || typeof n !== "object") return {};
    const a = (n as XNode)[ATTR_KEY];
    return (a as Record<string, string>) ?? {};
}

function makeEl(
    name: string,
    children: XNode[] = [],
    attrs?: Record<string, string>,
): XNode {
    const el: XNode = { [name]: children };
    if (attrs) {
        const attrObj: Record<string, string> = {};
        for (const [k, v] of Object.entries(attrs)) {
            attrObj[`@_${k}`] = v;
        }
        el[ATTR_KEY] = attrObj;
    }
    return el;
}

function makeText(s: string): XNode {
    return { [TEXT_KEY]: s };
}

function getTextContent(wtEl: XNode): string {
    // A w:t node has only a single text child (or nothing).
    const kids = elChildren(wtEl);
    let out = "";
    for (const k of kids) {
        if (isTextNode(k)) out += String(k[TEXT_KEY] ?? "");
    }
    return out;
}

// Build a w:r element that wraps a piece of text. Newlines in the text are
// emitted as <w:br/> soft line breaks (interleaved with w:t/w:delText
// segments) so models can request multi-line replacements without the
// literal "\n" showing up as visible text.
function buildRun(rPr: XNode | null, text: string, tagName: "w:t" | "w:delText"): XNode {
    const children: XNode[] = [];
    if (rPr) children.push(cloneNode(rPr));
    const segments = text.split("\n");
    for (let i = 0; i < segments.length; i++) {
        if (i > 0) children.push(makeEl("w:br", []));
        const seg = segments[i];
        if (seg.length > 0) {
            children.push(
                makeEl(tagName, [makeText(seg)], { "xml:space": "preserve" }),
            );
        }
    }
    return makeEl("w:r", children);
}

function cloneNode<T>(n: T): T {
    return JSON.parse(JSON.stringify(n)) as T;
}

// ---------------------------------------------------------------------------
// Paragraph flattening
// ---------------------------------------------------------------------------

interface RunSlot {
    childIndex: number;         // index in paragraph.children
    rPr: XNode | null;          // reference (not cloned)
    /**
     * Per-w:t info. Slots preserve the relative order of the run's textual
     * children. Non-textual run children (w:tab, w:br, ...) are ignored for
     * the char stream but left in place via their surrounding w:r.
     */
    textNodes: { wtEl: XNode; text: string; paraStart: number; paraEnd: number }[];
    /** The run's other content (tab, break, note reference, picture…), each at its text offset. */
    objects: { el: XNode; at: number }[];
}

interface Flattened {
    paraText: string;
    runs: RunSlot[];          // order corresponds to their paragraph position
    /** Offsets of paraText where something that is not text sits: no word goes across one. */
    breaks: number[];
    /** Built on first use by charMaps(); only edited paragraphs need it. */
    maps?: CharMaps;
}

/** For each char index in paraText: which run slot and which of its w:t nodes. */
interface CharMaps {
    charRun: Int32Array;      // runIdx
    charTextNode: Int32Array; // index into slot.textNodes
}

/**
 * Flatten a paragraph to its accepted-view text and run slots. Each w:t
 * records its [paraStart, paraEnd) span, which is all the per-character maps
 * are derived from, so those are built lazily by charMaps() for the few
 * paragraphs an edit actually rewrites — not for every paragraph read.
 */
function flattenParagraph(paraChildren: XNode[]): Flattened {
    const runs: RunSlot[] = [];
    const breaks: number[] = [];
    let paraText = "";

    const processRun = (rEl: XNode, topChildIdx: number) => {
        const rKids = elChildren(rEl);
        let rPr: XNode | null = null;
        const textNodes: RunSlot["textNodes"] = [];
        const objects: RunSlot["objects"] = [];
        for (const rk of rKids) {
            const name = elName(rk);
            if (name === "w:rPr") {
                rPr = rk;
            } else if (name === "w:t") {
                const txt = getTextContent(rk);
                const start = paraText.length;
                textNodes.push({
                    wtEl: rk,
                    text: txt,
                    paraStart: start,
                    paraEnd: start + txt.length,
                });
                paraText += txt;
            } else if (name) {
                if (!ZERO_WIDTH.has(name)) breaks.push(paraText.length);
                // A field's characters and code are not carried into a rewritten run.
                if (name !== "w:fldChar" && name !== "w:instrText") objects.push({ el: rk, at: paraText.length });
            }
        }
        runs.push({ childIndex: topChildIdx, rPr, textNodes, objects });
    };

    for (let ci = 0; ci < paraChildren.length; ci++) {
        const child = paraChildren[ci];
        const name = elName(child);
        if (name === "w:r") {
            processRun(child, ci);
        } else if (name === "w:ins") {
            // Accepted view: include inner runs as if bare. childIndex points
            // at the w:ins wrapper so reconstruction can drop the wrapper
            // whole when a new edit touches any of these runs.
            for (const inner of elChildren(child)) {
                if (elName(inner) === "w:r") processRun(inner, ci);
                else breaks.push(paraText.length);
            }
        } else if (name && name !== "w:del" && !ZERO_WIDTH.has(name)) {
            // A link, a content control, a simple field, an equation: its text is not in paraText.
            breaks.push(paraText.length);
        }
        // w:del: skip entirely — accepted view excludes deleted text.
    }

    return { paraText, runs, breaks };
}

/**
 * A stretch of a paragraph's text. `body` is what `flattenParagraph`, and so the
 * matcher, can see; the other zones are text it does not read.
 */
export type ParagraphPiece = {
    zone: "body" | "movedFrom" | "movedTo" | "enclosed";
    /** Under a tracked insertion, a tracked deletion, or both. */
    ins: boolean;
    del: boolean;
    text: string;
};

/**
 * A paragraph's text, in file order, with its zones and tracked changes told
 * apart. The body pieces without the deleted ones are the accepted view, without
 * the inserted ones the original. Text under w:moveFrom or w:moveTo, and under
 * anything else that wraps runs (a link, a content control, a field, a smart
 * tag, custom XML), is outside the body. Runs are not entered.
 */
export function paragraphPieces(paraChildren: XNode[]): ParagraphPiece[] {
    const pieces: ParagraphPiece[] = [];
    type Wrapped = Exclude<ParagraphPiece["zone"], "body"> | null;
    const walk = (nodes: XNode[], wrapped: Wrapped, ins: boolean, del: boolean, depth: number) => {
        for (const node of nodes) {
            const name = elName(node);
            if (name === "w:r") {
                // The matcher reads the paragraph's own runs and those directly in w:ins or w:del.
                const zone = wrapped ?? (depth > 1 && !(ins && del) ? "enclosed" : "body");
                for (const rk of elChildren(node)) {
                    const kind = elName(rk);
                    if (zone === "body" ? kind === (del ? "w:delText" : "w:t") : kind === "w:t" || kind === "w:delText")
                        pieces.push({ zone, ins, del, text: getTextContent(rk) });
                }
            } else if (name) {
                const moved = name === "w:moveFrom" ? "movedFrom" : name === "w:moveTo" ? "movedTo" : null;
                const tracked = name === "w:ins" || name === "w:del";
                walk(elChildren(node), moved ?? (tracked ? wrapped : (wrapped ?? "enclosed")), ins || name === "w:ins", del || name === "w:del", depth + 1);
            }
        }
    };
    walk(paraChildren, null, false, false, 0);
    return pieces;
}

// ---------------------------------------------------------------------------
// The paragraphs of a document, in the order they are numbered
// ---------------------------------------------------------------------------

export type WalkedParagraph = {
    node: XNode;
    /** Its element path (1-based index among element children at each level): what the engine calls `elementPath`. */
    path: string;
    inTable: boolean;
};

const PARAGRAPH_CONTAINERS = new Set(["w:tbl", "w:tr", "w:tc", "w:sdt", "w:sdtContent"]);

/** An element of the XML (not text, a comment or a processing instruction): what an element path counts. */
export const isElement = (n: XNode): boolean => elName(n)?.startsWith("?") === false;

/** The w:p elements under `nodes` (the children of the element at `path`), into tables and content controls. */
export function paragraphsIn(nodes: XNode[], path: string): WalkedParagraph[] {
    const out: WalkedParagraph[] = [];
    const collect = (children: XNode[], parent: string, inTable: boolean) => {
        children.filter(isElement).forEach((node, index) => {
            const name = elName(node) as string;
            const here = `${parent}/*[${index + 1}]`;
            if (name === "w:p") out.push({ node, path: here, inTable });
            else if (PARAGRAPH_CONTAINERS.has(name)) collect(elChildren(node), here, inTable || name === "w:tbl");
        });
    };
    collect(nodes, path, false);
    return out;
}

/**
 * The body of word/document.xml: its element path (a page colour, w:background,
 * puts it second) and its children. Null when the document has no w:body.
 */
export function bodyOf(tree: XNode[]): { path: string; children: XNode[] } | null {
    for (const top of tree) {
        if (elName(top) !== "w:document") continue;
        const parts = elChildren(top).filter(isElement);
        const index = parts.findIndex((c) => elName(c) === "w:body");
        if (index >= 0) return { path: `/*[1]/*[${index + 1}]`, children: elChildren(parts[index]) };
    }
    return null;
}

/**
 * The paragraphs of the body; a paragraph's number is its position here, from 1.
 * One walk for the reader, the matcher and whoever names a paragraph by number.
 * Null when the document has no w:body.
 */
export function bodyParagraphs(tree: XNode[]): WalkedParagraph[] | null {
    const body = bodyOf(tree);
    return body ? paragraphsIn(body.children, body.path) : null;
}

/** Markers that take no room on the page: a word can go across them. */
const ZERO_WIDTH = new Set([
    "w:pPr", "w:proofErr", "w:lastRenderedPageBreak", "w:commentReference",
    "w:bookmarkStart", "w:bookmarkEnd", "w:commentRangeStart", "w:commentRangeEnd", "w:permStart", "w:permEnd",
]);

/** Per-character maps for a paragraph, filled span-by-span into typed arrays. */
function charMaps(flat: Flattened): CharMaps {
    if (flat.maps) return flat.maps;
    const charRun = new Int32Array(flat.paraText.length);
    const charTextNode = new Int32Array(flat.paraText.length);
    flat.runs.forEach((slot, runIdx) => {
        slot.textNodes.forEach((tn, tnIdx) => {
            charRun.fill(runIdx, tn.paraStart, tn.paraEnd);
            charTextNode.fill(tnIdx, tn.paraStart, tn.paraEnd);
        });
    });
    flat.maps = { charRun, charTextNode };
    return flat.maps;
}

// ---------------------------------------------------------------------------
// Planning edits on a paragraph
// ---------------------------------------------------------------------------

/**
 * A single logical change. Spans a contiguous [start, end) character range in
 * the paragraph text (may be empty for a pure insert) and may carry an
 * inserted string appended at `start`.
 */
interface PlannedChange {
    editIndex: number;            // source edit index
    deleteStart: number;          // paragraph text offset (inclusive)
    deleteEnd: number;            // paragraph text offset (exclusive); may equal start
    deletedText: string;          // substring of paraText in [start, end)
    insertedText: string;         // may be empty
    contextBefore: string;
    contextAfter: string;
    reason?: string;
    changeId: string;             // logical id (not the w:id)
    delWId?: string;              // w:id of w:del wrapper (if deletedText non-empty)
    insWId?: string;              // w:id of w:ins wrapper (if insertedText non-empty)
}

/**
 * Collapse a find/replace pair into a minimal `{deletedText, insertedText}`
 * tuple anchored at a single start position. A character-level diff would
 * produce sequences like EQ-DEL-EQ-INS; for the tracked-change UI we want one
 * "replace this substring with that substring" card per edit, so only the
 * common prefix and suffix are trimmed and the rest is one span.
 */
function collapseDiff(find: string, replace: string): { leadingEq: number; trailingEq: number } {
    // Find leading/trailing common substrings so the tracked range is minimal
    let leading = 0;
    const minLen = Math.min(find.length, replace.length);
    while (leading < minLen && find[leading] === replace[leading]) leading++;
    let trailing = 0;
    while (
        trailing < minLen - leading &&
        find[find.length - 1 - trailing] === replace[replace.length - 1 - trailing]
    ) {
        trailing++;
    }
    return { leadingEq: leading, trailingEq: trailing };
}

/**
 * Whether text typed at `at` starts a word there, rather than continuing what comes before
 * (a suffix, punctuation, a space): where an object sits at `at`, it goes after the object.
 */
function opensWord(paraText: string, at: number, inserted: string): boolean {
    return isWordChar((i) => inserted[i] ?? "", 0) && !isWordChar((i) => paraText[i] ?? "", at - 1);
}

/**
 * The change that replacing paraText[findStart, findEnd) makes: the minimal diff, widened to
 * whole words and figures (docxEditDisplay.ts) within the plain text around it.
 */
function changeInWords(
    flat: Flattened,
    findStart: number,
    findEnd: number,
    replace: string,
): { start: number; end: number; inserted: string; widened: boolean } {
    const { paraText, breaks } = flat;
    const { leadingEq, trailingEq } = collapseDiff(paraText.slice(findStart, findEnd), replace);
    const start = findStart + leadingEq;
    const end = findEnd - trailingEq;
    const inserted = replace.slice(leadingEq, replace.length - trailingEq);
    // Typed right where an object sits, the text is judged with one side of it.
    const onBreak = start === end && breaks.includes(start);
    const after = onBreak && opensWord(paraText, start, inserted);
    let from = 0;
    let to = paraText.length;
    for (const at of breaks) {
        if ((onBreak && !after ? at < start : at <= start) && at > from) from = at;
        if ((after ? at > end : at >= end) && at < to) to = at;
    }
    if (onBreak && !after) to = start;
    const clamp = (offset: number) => Math.max(0, Math.min(offset, to) - from);
    const change = widenToWords(paraText.slice(from, to), clamp(findStart), clamp(findEnd), {
        start: start - from,
        end: end - from,
        inserted,
    });
    return { ...change, start: change.start + from, end: change.end + from };
}

// ---------------------------------------------------------------------------
// Paragraph reconstruction
// ---------------------------------------------------------------------------

/**
 * Given a paragraph's children and a sorted, non-overlapping list of
 * `PlannedChange`s that fall within it, return a new children array with
 * tracked changes inserted.
 */
function reconstructParagraph(
    paraChildren: XNode[],
    flat: Flattened,
    plan: PlannedChange[],
    now: string,
    author: string,
): XNode[] {
    if (plan.length === 0) return paraChildren;
    const { charRun, charTextNode } = charMaps(flat);

    // Determine the run-index span that edits touch.
    let firstRunIdx = flat.runs.length;
    let lastRunIdx = -1;
    for (const p of plan) {
        for (let pos = p.deleteStart; pos < p.deleteEnd; pos++) {
            const r = charRun[pos];
            if (r < firstRunIdx) firstRunIdx = r;
            if (r > lastRunIdx) lastRunIdx = r;
        }
        // Also include the run to the left/right of a pure insertion so we
        // can inherit its rPr.
        if (p.deleteStart === p.deleteEnd && p.deleteStart < flat.paraText.length) {
            const r = charRun[p.deleteStart];
            if (r < firstRunIdx) firstRunIdx = r;
            if (r > lastRunIdx) lastRunIdx = r;
        } else if (p.deleteStart === p.deleteEnd && p.deleteStart > 0) {
            const r = charRun[p.deleteStart - 1];
            if (r < firstRunIdx) firstRunIdx = r;
            if (r > lastRunIdx) lastRunIdx = r;
        }
    }
    if (firstRunIdx > lastRunIdx) {
        // No runs touched (edits against empty paragraph?) — nothing to do.
        return paraChildren;
    }

    // Child-index range in paragraph.children we are going to replace.
    const startChildIdx = flat.runs[firstRunIdx].childIndex;
    const endChildIdx = flat.runs[lastRunIdx].childIndex;

    // Paragraph-text range that this run span covers.
    const firstRun = flat.runs[firstRunIdx];
    const lastRun = flat.runs[lastRunIdx];
    const spanStart =
        firstRun.textNodes.length > 0 ? firstRun.textNodes[0].paraStart : 0;
    const spanEnd =
        lastRun.textNodes.length > 0
            ? lastRun.textNodes[lastRun.textNodes.length - 1].paraEnd
            : spanStart;

    // Walk [spanStart, spanEnd) in paraText, producing a new children array.
    const newRunGroup: XNode[] = [];

    // What the rewritten runs hold besides text, put back where it was.
    const objects = flat.runs
        .slice(firstRunIdx, lastRunIdx + 1)
        .flatMap((slot, i) => slot.objects.map((o) => ({ ...o, rPr: slot.rPr, runIdx: firstRunIdx + i })));
    let nextObject = 0;
    /** The objects that come before offset `pos` of run `runIdx` (and at it, when `including`). */
    const putObjects = (into: XNode[], runIdx: number, pos: number, including = true) => {
        for (; nextObject < objects.length; nextObject++) {
            const o = objects[nextObject];
            if (o.runIdx > runIdx) return;
            if (o.runIdx === runIdx && (including ? o.at > pos : o.at >= pos)) return;
            into.push(makeEl("w:r", [...(o.rPr ? [cloneNode(o.rPr)] : []), cloneNode(o.el)]));
        }
    };

    // Helper: get the rPr for the run containing paragraph offset `pos`
    // (clamped to the touched span). Used to inherit formatting for
    // insertions that fall exactly on a boundary.
    const rPrForPos = (pos: number): XNode | null => {
        if (pos < 0) pos = 0;
        if (pos >= flat.paraText.length) pos = flat.paraText.length - 1;
        if (pos < 0) return firstRun.rPr;
        return flat.runs[charRun[pos]].rPr;
    };

    // Emit a "normal" run fragment covering [a, b) of paraText, grouping
    // consecutive chars that belong to the same source text node.
    const emitNormal = (a: number, b: number) => {
        if (a >= b) return;
        let i = a;
        while (i < b) {
            const runIdx = charRun[i];
            const tnIdx = charTextNode[i];
            let j = i + 1;
            while (
                j < b &&
                charRun[j] === runIdx &&
                charTextNode[j] === tnIdx
            ) {
                j++;
            }
            const slot = flat.runs[runIdx];
            const rPr = slot.rPr;
            // An object inside the fragment cuts it.
            const cut = slot.objects.find((o) => o.at > i && o.at < j);
            if (cut) j = cut.at;
            const slice = flat.paraText.slice(i, j);
            putObjects(newRunGroup, runIdx, i);
            newRunGroup.push(buildRun(rPr, slice, "w:t"));
            i = j;
        }
    };

    // Emit a w:del wrapping run fragments covering [a, b) of paraText.
    const emitDel = (a: number, b: number, wId: string) => {
        if (a >= b) return;
        const inner: XNode[] = [];
        let i = a;
        while (i < b) {
            const runIdx = charRun[i];
            const tnIdx = charTextNode[i];
            let j = i + 1;
            while (
                j < b &&
                charRun[j] === runIdx &&
                charTextNode[j] === tnIdx
            ) {
                j++;
            }
            const slot = flat.runs[runIdx];
            const cut = slot.objects.find((o) => o.at > i && o.at < j);
            if (cut) j = cut.at;
            const slice = flat.paraText.slice(i, j);
            // One inside the deleted range goes with it; one right before it stays outside.
            if (i === a) putObjects(newRunGroup, runIdx, i);
            else putObjects(inner, runIdx, i);
            inner.push(buildRun(slot.rPr, slice, "w:delText"));
            i = j;
        }
        newRunGroup.push(
            makeEl("w:del", inner, {
                "w:id": wId,
                "w:author": author,
                "w:date": now,
            }),
        );
    };

    // Emit a w:ins at position `pos` inheriting rPr from there.
    const emitIns = (pos: number, text: string, wId: string) => {
        if (!text) return;
        const rPr = rPrForPos(pos === spanEnd ? pos - 1 : pos);
        const run = buildRun(rPr, text, "w:t");
        newRunGroup.push(
            makeEl("w:ins", [run], {
                "w:id": wId,
                "w:author": author,
                "w:date": now,
            }),
        );
    };

    let cursor = spanStart;
    for (const p of plan) {
        // Untouched slice before this edit
        emitNormal(cursor, p.deleteStart);
        // An object right here comes before new text that replaces what follows it or that opens a
        // word there; anything else continues the text before it.
        if (p.insertedText && p.deleteStart < flat.paraText.length)
            putObjects(newRunGroup, charRun[p.deleteStart], p.deleteStart, p.deletedText !== "" || opensWord(flat.paraText, p.deleteStart, p.insertedText));
        // Insertion fires at the edit boundary
        if (p.insertedText) emitIns(p.deleteStart, p.insertedText, p.insWId!);
        // Deletion wraps the span
        if (p.deleteEnd > p.deleteStart)
            emitDel(p.deleteStart, p.deleteEnd, p.delWId!);
        cursor = p.deleteEnd;
    }
    emitNormal(cursor, spanEnd);
    putObjects(newRunGroup, lastRunIdx, Number.MAX_SAFE_INTEGER);

    // Replace only the w:r children that the edits touch; preserve any other
    // interleaved elements (bookmarks, existing tracked-changes, w:sdt …) at
    // their original positions.
    const droppedChildIdx = new Set<number>();
    for (let r = firstRunIdx; r <= lastRunIdx; r++) {
        droppedChildIdx.add(flat.runs[r].childIndex);
    }
    // Any w:del wrappers that sit inside the span we're rewriting are also
    // dropped, which accepts their deletions (their text is already absent
    // from paraText in the accepted view).
    for (let i = startChildIdx; i <= endChildIdx; i++) {
        if (elName(paraChildren[i]) === "w:del") droppedChildIdx.add(i);
    }
    const firstDroppedIdx = startChildIdx;
    void endChildIdx;
    const out: XNode[] = [];
    for (let i = 0; i < paraChildren.length; i++) {
        if (i === firstDroppedIdx) {
            for (const n of newRunGroup) out.push(n);
        }
        if (droppedChildIdx.has(i)) continue;
        out.push(paraChildren[i]);
    }
    return out;
}

// ---------------------------------------------------------------------------
// Locating context in the document
// ---------------------------------------------------------------------------

interface ParagraphRef {
    paraNode: XNode;
    paraChildren: XNode[];
    flat: Flattened;
    globalStart: number; // where this paragraph starts in the full doc text
}

// --- Whitespace / punctuation normalization for anchor matching -------------
// The text LLMs see (via mammoth's extractRawText) does not line up 1:1 with
// the raw w:t concatenation: smart quotes, non-breaking spaces, tabs, and
// runs of whitespace all differ. We normalize both haystack and needle to
// a canonical form for matching, then map matched offsets back to the
// original paragraph text.

function preNormalize(s: string): string {
    // All 1-to-1 character replacements — preserves length for straightforward
    // index mapping.
    return s
        .replace(/[\u2018\u2019\u2032]/g, "'")
        .replace(/[\u201C\u201D\u2033]/g, '"')
        .replace(/[\u2013\u2014]/g, "-")
        .replace(/\u00A0/g, " ")
        .replace(/\u200B/g, " ");
}

interface Normalized {
    norm: string;
    // origIdx[i] = index in the *original* string for norm[i]
    origIdx: number[];
}

function normalizeWs(input: string): Normalized {
    const s = preNormalize(input);
    const norm: string[] = [];
    const origIdx: number[] = [];
    let prevSpace = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (/\s/.test(ch)) {
            if (!prevSpace) {
                norm.push(" ");
                origIdx.push(i);
                prevSpace = true;
            }
        } else {
            norm.push(ch);
            origIdx.push(i);
            prevSpace = false;
        }
    }
    return { norm: norm.join(""), origIdx };
}

/**
 * The positions in `hayNorm` where `findNorm` appears preceded by
 * `ctxBeforeNorm` and followed by `ctxAfterNorm`, in order and without
 * overlapping one another, and whether there is more than one (an overlapping
 * second place counts). The context check compares in place (`startsWith` at an
 * offset) rather than against a concatenation, so boundary-whitespace
 * collapsing doesn't matter, and never copies a substring.
 *
 * Candidates always come from `indexOf` on a non-empty needle: `findNorm`
 * itself, or — for a pure insertion, where `findNorm` is empty — whichever
 * context side is present. The scan steps over each match, so it costs in
 * proportion to the text however many there are.
 */
function findAnchors(
    hayNorm: string,
    findNorm: string,
    ctxBeforeNorm: string,
    ctxAfterNorm: string,
): { positions: number[]; ambiguous: boolean } {
    const checkCtx = (pos: number): boolean => {
        if (ctxBeforeNorm) {
            const start = pos - ctxBeforeNorm.length;
            if (start < 0 || !hayNorm.startsWith(ctxBeforeNorm, start))
                return false;
        }
        if (ctxAfterNorm && !hayNorm.startsWith(ctxAfterNorm, pos + findNorm.length))
            return false;
        return true;
    };

    // The needle that drives the scan and how far a hit at `idx` sits from
    // the anchor position it implies.
    let needle = findNorm;
    let shift = 0;
    if (!needle) {
        if (ctxBeforeNorm) {
            needle = ctxBeforeNorm;
            shift = ctxBeforeNorm.length;
        } else if (ctxAfterNorm) {
            needle = ctxAfterNorm;
        } else {
            // Empty find, no context: every one of the hay.length + 1
            // positions matches, so only an empty paragraph is unique.
            return hayNorm.length === 0
                ? { positions: [0], ambiguous: false }
                : { positions: [], ambiguous: true };
        }
    }

    const positions: number[] = [];
    let overlapping = false;
    for (let from = 0; ; ) {
        const idx = hayNorm.indexOf(needle, from);
        if (idx < 0) break;
        if (!checkCtx(idx + shift)) {
            from = idx + 1;
            continue;
        }
        positions.push(idx + shift);
        from = idx + Math.max(1, findNorm.length);
        if (positions.length === 1)
            for (let next = hayNorm.indexOf(needle, idx + 1); !overlapping && next >= 0 && next < from; next = hayNorm.indexOf(needle, next + 1))
                overlapping = checkCtx(next + shift);
    }
    return { positions, ambiguous: overlapping || positions.length > 1 };
}

/** Map a normalized [start, end) range back to the original string range. */
function mapNormRangeToOriginal(
    paraNorm: Normalized,
    origLen: number,
    normStart: number,
    normEnd: number,
): { start: number; end: number } {
    const origStart =
        normStart < paraNorm.origIdx.length
            ? paraNorm.origIdx[normStart]
            : origLen;
    const origEnd =
        normEnd === normStart
            ? origStart
            : normEnd - 1 < paraNorm.origIdx.length
              ? paraNorm.origIdx[normEnd - 1] + 1
              : origLen;
    return { start: origStart, end: origEnd };
}

// ---------------------------------------------------------------------------
// Main: applyTrackedEdits
// ---------------------------------------------------------------------------

export function createParser() {
    return new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        preserveOrder: true,
        trimValues: false,
        parseTagValue: false,
        parseAttributeValue: false,
        processEntities: true,
    });
}

export function createBuilder() {
    return new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        preserveOrder: true,
        suppressEmptyNode: false,
        processEntities: true,
    });
}

export function findBody(doc: XNode[]): XNode[] | null {
    for (const top of doc) {
        if (elName(top) === "w:document") {
            for (const c of elChildren(top)) {
                if (elName(c) === "w:body") return elChildren(c);
            }
        }
    }
    return null;
}

/**
 * Walk a tree and collect all max w:id values in w:ins/w:del so new changes
 * can start their numbering safely above it.
 */
function maxTrackedId(doc: XNode[]): number {
    let max = 0;
    const visit = (n: unknown) => {
        const name = elName(n);
        if (!name) return;
        if (name === "w:ins" || name === "w:del") {
            const a = elAttrs(n);
            const raw = a["@_w:id"];
            if (raw != null) {
                const v = parseInt(String(raw), 10);
                if (Number.isFinite(v) && v > max) max = v;
            }
        }
        for (const c of elChildren(n as XNode)) visit(c);
    };
    for (const top of doc) visit(top);
    return max;
}

/**
 * Extract the body text of a .docx using the same flattening rules as the
 * tracked-changes matcher. Paragraphs are joined by a single newline. The
 * output is what the LLM should base its `find` / `context_before` /
 * `context_after` strings on, since it exactly mirrors the string the
 * anchor matcher operates against.
 */
export async function extractDocxBodyText(bytes: Buffer): Promise<string> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) return "";
    const docXmlRaw = await docXmlFile.async("string");
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    return (bodyParagraphs(tree) ?? []).map((p) => flattenParagraph(elChildren(p.node)).paraText).join("\n");
}

/**
 * Walk document.xml in document order and collect the w:id for every
 * w:ins / w:del wrapper. No production caller remains; the tests use it to
 * check which tracked changes applyTrackedEdits and resolveTrackedChange
 * leave behind.
 */
export async function extractTrackedChangeIds(
    bytes: Buffer,
): Promise<{ kind: "ins" | "del"; w_id: string }[]> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) return [];
    const docXmlRaw = await readZipTextBounded(docXmlFile, MAX_EDITABLE_DOCUMENT_XML_BYTES);
    if (docXmlRaw === null) throw new Error(DOCUMENT_TOO_LARGE_TO_EDIT);
    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];
    const out: { kind: "ins" | "del"; w_id: string }[] = [];
    const visit = (n: unknown) => {
        const name = elName(n);
        if (!name) return;
        if (name === "w:ins" || name === "w:del") {
            const a = elAttrs(n);
            const raw = a["@_w:id"];
            if (raw != null) {
                out.push({
                    kind: name === "w:ins" ? "ins" : "del",
                    w_id: String(raw),
                });
            }
        }
        for (const c of elChildren(n as XNode)) visit(c);
    };
    for (const top of tree) visit(top);
    return out;
}

/**
 * Largest word/document.xml an edit rewrites in the API process. Rewriting
 * reads, parses and rebuilds the whole part synchronously, so its cost grows
 * with the inflated size, which a small compressed file does not limit.
 */
export const MAX_EDITABLE_DOCUMENT_XML_BYTES = 8 * 1024 * 1024;

/** What a person is told when a body past that size is not edited, accepted, rejected or listed here. */
export const DOCUMENT_TOO_LARGE_TO_EDIT = "The document is too large to edit here.";

/** The part as text, or null when it inflates past `maxBytes`; stops reading at the limit. */
export async function readZipTextBounded(entry: JSZip.JSZipObject, maxBytes: number): Promise<string | null> {
    const declared = (entry as JSZip.JSZipObject & { _data?: { uncompressedSize?: unknown } })._data?.uncompressedSize;
    if (typeof declared === "number" && declared > maxBytes) return null;
    const stream = (entry as JSZip.JSZipObject & {
        internalStream(type: "nodebuffer"): {
            on(event: string, listener: (value?: never) => void): unknown;
            pause(): void;
        };
    }).internalStream("nodebuffer");
    const chunks: Buffer[] = [];
    let size = 0;
    return new Promise((resolve, reject) => {
        let settled = false;
        stream.on("data", ((chunk: Buffer) => {
            if (settled) return;
            size += chunk.byteLength;
            if (size > maxBytes) {
                settled = true;
                stream.pause();
                resolve(null);
                return;
            }
            chunks.push(chunk);
        }) as never);
        stream.on("error", ((error: unknown) => {
            if (!settled) {
                settled = true;
                reject(error);
            }
        }) as never);
        stream.on("end", (() => {
            if (!settled) {
                settled = true;
                resolve(Buffer.concat(chunks).toString("utf8"));
            }
        }) as never);
        (stream as unknown as { resume(): void }).resume();
    });
}

export async function applyTrackedEdits(
    bytes: Buffer,
    edits: EditInput[],
    opts?: { author?: string; maxChanges?: number },
): Promise<ApplyTrackedEditsResult> {
    const author = opts?.author ?? "LiTT";
    const now = new Date().toISOString();

    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const docXmlRaw = await readZipTextBounded(docXmlFile, MAX_EDITABLE_DOCUMENT_XML_BYTES);
    if (docXmlRaw === null) {
        const reason = DOCUMENT_TOO_LARGE_TO_EDIT;
        return { bytes, changes: [], errors: edits.map((_, index) => ({ index, reason })), matches: edits.map(() => 0) };
    }

    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];

    const walked = bodyParagraphs(tree);
    if (!walked) throw new Error("w:body missing from document.xml");

    const paragraphs: ParagraphRef[] = walked.map(({ node }) => {
        const kids = elChildren(node);
        return { paraNode: node, paraChildren: kids, flat: flattenParagraph(kids), globalStart: 0 /* set below */ };
    });

    // Assign global offsets (paragraphs joined by "\n" so context can
    // straddle a paragraph boundary, though edits themselves must stay
    // inside a single paragraph).
    {
        let off = 0;
        for (const p of paragraphs) {
            p.globalStart = off;
            off += p.flat.paraText.length + 1; // +1 for synthetic separator
        }
    }

    // Precompute normalized forms per paragraph for reuse across edits.
    const paraNorms: Normalized[] = paragraphs.map((p) =>
        normalizeWs(p.flat.paraText),
    );

    type Hit = { paraIdx: number; normStart: number; normEnd: number };

    let nextWId = maxTrackedId(tree) + 1;
    const plansPerParagraph = new Map<number, PlannedChange[]>();
    const appliedChanges: AppliedChange[] = [];
    const errors: EditError[] = [];
    const matches = edits.map(() => 0);
    // Where each edit goes, found before anything is planned: «all» can name too many places.
    const targets: Hit[][] = edits.map(() => []);

    for (let editIdx = 0; editIdx < edits.length; editIdx++) {
        const edit = edits[editIdx];
        const find = edit.find ?? "";
        const replace = edit.replace ?? "";
        const ctxBefore = edit.context_before ?? "";
        const ctxAfter = edit.context_after ?? "";
        const occurrence = edit.occurrence;
        const refuse = (reason: string) => errors.push({ index: editIdx, reason });

        if (!find && !replace) {
            refuse("Empty edit.");
            continue;
        }
        if (!find && !ctxBefore && !ctxAfter) {
            refuse("Pure insertion requires context_before or context_after.");
            continue;
        }
        if (occurrence !== undefined && occurrence !== "all" && !(Number.isInteger(occurrence) && occurrence >= 1)) {
            refuse('occurrence must be a whole number from 1, or "all".');
            continue;
        }
        const only = edit.paragraph;
        if (only !== undefined && !(Number.isInteger(only) && only >= 1 && only <= paragraphs.length)) {
            refuse(`paragraph ${only} does not exist: paragraphs run from 1 to ${paragraphs.length}.`);
            continue;
        }

        const findNorm = normalizeWs(find).norm;
        const ctxBeforeNorm = normalizeWs(ctxBefore).norm;
        const ctxAfterNorm = normalizeWs(ctxAfter).norm;

        /** Every paragraph searched (the named one alone, when there is one) with the given context sides, in document order. */
        const tryStrategy = (cb: string, ca: string): { hits: Hit[]; ambiguous: boolean } => {
            const hits: Hit[] = [];
            let ambiguous = false;
            for (let pi = only === undefined ? 0 : only - 1; pi < (only ?? paragraphs.length); pi++) {
                const r = findAnchors(paraNorms[pi].norm, findNorm, cb, ca);
                if (r.ambiguous) ambiguous = true;
                for (const start of r.positions)
                    hits.push({ paraIdx: pi, normStart: start, normEnd: start + findNorm.length });
            }
            return { hits, ambiguous: ambiguous || hits.length > 1 };
        };
        const notFound = `Could not locate find="${truncate(find, 80)}" in the document. Re-read the document and copy context verbatim (including punctuation & whitespace).`;

        // With `occurrence`, the appearances are those of find with the context as given.
        if (occurrence !== undefined) {
            const { hits } = tryStrategy(ctxBeforeNorm, ctxAfterNorm);
            matches[editIdx] = hits.length;
            if (hits.length === 0) refuse(notFound);
            else if (occurrence === "all") targets[editIdx] = hits;
            else if (occurrence > hits.length)
                refuse(`occurrence ${occurrence} does not exist: find="${truncate(find, 80)}" with that context has ${hits.length} match(es).`);
            else targets[editIdx] = [hits[occurrence - 1]];
            continue;
        }

        // Strategy:
        //   1) find + full context  (strictest — preferred)
        //   2) find + half context  (drop whichever context side is shorter)
        //   3) find alone           (only if globally unique across doc)
        // At each stage we scan every paragraph. "Unique across the doc"
        // means exactly one paragraph yields exactly one match.
        const attempts = [
            { cb: ctxBeforeNorm, ca: ctxAfterNorm },
            { cb: ctxBeforeNorm, ca: "" },
            { cb: "", ca: ctxAfterNorm },
            { cb: "", ca: "" }, // find-only
        ];
        // The strictest strategy that found several places: how many, and whether with the whole context.
        let several: { count: number; exact: boolean } | null = null;
        let sawAmbiguous = false;
        for (let i = 0; i < attempts.length; i++) {
            const r = tryStrategy(attempts[i].cb, attempts[i].ca);
            if (r.ambiguous) {
                sawAmbiguous = true;
                if (!several && r.hits.length) several = { count: r.hits.length, exact: i === 0 };
                continue;
            }
            if (r.hits.length === 1) {
                targets[editIdx] = r.hits;
                break;
            }
        }
        if (targets[editIdx].length) {
            matches[editIdx] = 1;
            continue;
        }
        matches[editIdx] = several?.count ?? 0;
        if (!sawAmbiguous) refuse(notFound);
        else if (several?.exact)
            refuse(`Ambiguous match for find="${truncate(find, 80)}": ${several.count} match(es). Add longer context_before / context_after so the anchor is unique, or set occurrence (1 to ${several.count}, or "all").`);
        else
            refuse(`Ambiguous match for find="${truncate(find, 80)}"${several ? `: ${several.count} match(es), none with exactly that context` : ""}. Add longer context_before / context_after so the anchor is unique, or set occurrence with a context that matches.`);
    }

    const planned = targets.reduce((sum, hits) => sum + hits.length, 0);
    if (opts?.maxChanges !== undefined && planned > opts.maxChanges && edits.some((e) => e.occurrence === "all")) {
        const reason = `This call would make ${planned} changes and one call makes at most ${opts.maxChanges}. Nothing was changed.`;
        return { bytes, changes: [], errors: edits.map((_, index) => ({ index, reason })), matches };
    }

    for (let editIdx = 0; editIdx < edits.length; editIdx++) {
        const edit = edits[editIdx];
        for (const [nth, hit] of targets[editIdx].entries()) {
            const { paraIdx } = hit;
            const flat = paragraphs[paraIdx].flat;
            const { start: findStart, end: findEnd } = mapNormRangeToOriginal(
                paraNorms[paraIdx],
                flat.paraText.length,
                hit.normStart,
                hit.normEnd,
            );
            // The document's own text is what gets replaced — its whitespace
            // and quote style, not the normalized needle the caller sent.
            const change = changeInWords(flat, findStart, findEnd, edit.replace ?? "");
            const deleted = flat.paraText.slice(change.start, change.end);
            const inserted = change.inserted;

            const changeId = `mike-${editIdx}${nth ? `.${nth}` : ""}-${Date.now()}`;
            const plan: PlannedChange = {
                editIndex: editIdx,
                deleteStart: change.start,
                deleteEnd: change.end,
                deletedText: deleted,
                insertedText: inserted,
                contextBefore: edit.context_before ?? "",
                contextAfter: edit.context_after ?? "",
                reason: edit.reason,
                changeId,
                delWId: deleted ? String(nextWId++) : undefined,
                insWId: inserted ? String(nextWId++) : undefined,
            };

            // Check for overlap with earlier plans in the same paragraph, on the widened ranges.
            const existing = plansPerParagraph.get(paraIdx) ?? [];
            const overlap = existing.some(
                (p) => !(plan.deleteEnd <= p.deleteStart || plan.deleteStart >= p.deleteEnd),
            );
            if (overlap) {
                errors.push({
                    index: editIdx,
                    reason: "Overlaps a previous edit in the same paragraph: both change the same word or figure. Send them as one edit.",
                });
                continue;
            }

            existing.push(plan);
            // An insertion goes before a change that starts where it does.
            existing.sort((a, b) => a.deleteStart - b.deleteStart || a.deleteEnd - b.deleteEnd);
            plansPerParagraph.set(paraIdx, existing);

            appliedChanges.push({
                id: changeId,
                delId: plan.delWId,
                insId: plan.insWId,
                deletedText: plan.deletedText,
                insertedText: plan.insertedText,
                contextBefore: plan.contextBefore,
                contextAfter: plan.contextAfter,
                reason: plan.reason,
                editIndex: editIdx,
                ...(change.widened ? { displayDeleted: deleted, displayInserted: inserted } : {}),
            });
        }
    }
    errors.sort((a, b) => a.index - b.index);

    // Apply plans per paragraph.
    for (const [paraIdx, plan] of plansPerParagraph) {
        const p = paragraphs[paraIdx];
        const newKids = reconstructParagraph(
            p.paraChildren,
            p.flat,
            plan,
            now,
            author,
        );
        setChildren(p.paraNode, newKids);
    }

    const builder = createBuilder();
    const rebuiltXml = builder.build(tree);
    const withDecl = ensureXmlDeclaration(rebuiltXml);
    setZipEntry(zip, "word/document.xml", withDecl);

    const outBuf = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
    return { bytes: outBuf, changes: appliedChanges, errors, matches };
}

// ---------------------------------------------------------------------------
// Resolve a single tracked change (Accept or Reject)
// ---------------------------------------------------------------------------

/**
 * Walk the XML tree and transform matching w:ins/w:del wrappers for the
 * given change id. Returns { found, updatedTree }.
 */
function resolveInTree(
    doc: XNode[],
    changeIds: string[],
    mode: "accept" | "reject",
    otherPendingIds: string[],
): { found: boolean; foundIds: string[]; removedIds: string[] } {
    const ids = new Set(changeIds.map((s) => String(s)));
    let touched = false;
    // Which of the asked ids the file carried: a caller deciding several changes in one pass checks each.
    const matched = new Set<string>();
    const asked: AskedDecision = { mode, ids, others: new Set(otherPendingIds.map((s) => String(s))), matched, removed: new Set() };

    const rewrite = (parentKids: XNode[]): XNode[] => {
        const out: XNode[] = [];
        for (const n of parentKids) {
            const name = elName(n);
            if (!name) {
                out.push(n);
                continue;
            }

            // A paragraph or a table row whose MARK is a tracked insertion or deletion (inserted or
            // deleted as a whole) is decided as a whole by the id of its mark. What was asked by its own
            // id and stays inside a kept one is then decided below, like any change.
            if (name === "w:p" || name === "w:tr") {
                const marks = (name === "w:p" ? paragraphMarks(n) : rowMarks(n)).filter((m) => ids.has(m.id));
                if (marks.length) {
                    touched = true;
                    const own = name === "w:p" ? asked : { ...asked, others: new Set([...asked.others, ...nestedRowIds(n, asked.others)]) };
                    if (resolveContainer(n, marks, own) === "drop") continue;
                }
            }
            const hadRows = name === "w:tbl" && partsOf(n, "w:tr").length > 0;

            // Recurse first so nested tables/sdts get processed
            const kids = elChildren(n);
            if (kids.length) {
                const newKids = rewrite(kids);
                if (newKids !== kids) setChildren(n, newKids);
            }
            // A table the decision left without any row is not a table any longer.
            if (hadRows && partsOf(n, "w:tr").length === 0) continue;

            if (name === "w:ins" || name === "w:del") {
                const a = elAttrs(n);
                const wId = String(a["@_w:id"] ?? "");
                if (ids.has(wId)) {
                    touched = true;
                    matched.add(wId);
                    if (
                        (name === "w:ins" && mode === "accept") ||
                        (name === "w:del" && mode === "reject")
                    ) {
                        // Keep children, drop wrapper. For w:del rejected, we
                        // also need to convert inner w:delText → w:t so the
                        // text reverts to normal body content.
                        const inner =
                            name === "w:del"
                                ? (elChildren(n) as XNode[]).map(unwrapDelText)
                                : (elChildren(n) as XNode[]);
                        for (const c of inner) out.push(c);
                        continue;
                    } else {
                        // accept-del / reject-ins → drop the wrapper and its
                        // inner runs entirely.
                        continue;
                    }
                }
            }

            out.push(n);
        }
        return out;
    };

    for (const top of doc) {
        if (elName(top) !== "w:document") continue;
        const docKids = elChildren(top);
        setChildren(top, rewrite(docKids));
    }

    return { found: touched, foundIds: [...matched], removedIds: [...asked.removed] };
}

/** A tracked insertion or deletion that marks a whole element, and the list that holds its marker. */
type ContainerMark = { kind: "w:ins" | "w:del"; id: string; owner: XNode[]; index: number };

/**
 * The tracked insertion/deletion markers inside w:pPr/w:rPr of a paragraph (its paragraph mark).
 * A paragraph proposed by one person and then deleted by another carries one of each.
 */
export function paragraphMarks(p: XNode): ContainerMark[] {
    const pPr = elChildren(p).find((c) => elName(c) === "w:pPr");
    return markersIn(pPr && elChildren(pPr).find((c) => elName(c) === "w:rPr"));
}

/** The tracked insertion/deletion markers inside w:trPr of a table row (its row mark). */
export function rowMarks(tr: XNode): ContainerMark[] {
    return markersIn(elChildren(tr).find((c) => elName(c) === "w:trPr"));
}

function markersIn(properties: XNode | undefined): ContainerMark[] {
    if (!properties) return [];
    const owner = elChildren(properties);
    return owner.flatMap((c, index) => {
        const kind = elName(c);
        return kind === "w:ins" || kind === "w:del" ? [{ kind, id: String(elAttrs(c)["@_w:id"] ?? ""), owner, index }] : [];
    });
}

/** The first of those markers, if any. */
export function paragraphMark(p: XNode): ContainerMark | null {
    return paragraphMarks(p)[0] ?? null;
}

/**
 * The elements named `name` of a table (w:tr), a row (w:tc) or a cell (w:p), also those a content
 * control or custom XML wraps; never those of a table within.
 */
export function partsOf(node: XNode, name: "w:tr" | "w:tc" | "w:p"): XNode[] {
    return elChildren(node).flatMap((child) => {
        const found = elName(child);
        if (found === name) return [child];
        return !found || found === "w:tbl" ? [] : partsOf(child, name);
    });
}

/** How a table cell takes part in a vertical merge (w:tcPr/w:vMerge); null when it does not. */
export function verticalMerge(cell: XNode): "restart" | "continue" | null {
    const tcPr = elChildren(cell).find((c) => elName(c) === "w:tcPr");
    const merge = tcPr && elChildren(tcPr).find((c) => elName(c) === "w:vMerge");
    if (!merge) return null;
    return elAttrs(merge)["@_w:val"] === "restart" ? "restart" : "continue";
}

/**
 * What another pending change's row, inside this one, marks as its own: every insertion or deletion in
 * it of the kind and author of its row mark. Deciding the row around it leaves them as they were.
 */
function nestedRowIds(row: XNode, others: Set<string>): string[] {
    const out: string[] = [];
    const collect = (node: XNode, own: readonly { kind: string; author: string | undefined }[]) => {
        const name = elName(node);
        if (own.some((mark) => mark.kind === name && mark.author === elAttrs(node)["@_w:author"]))
            out.push(String(elAttrs(node)["@_w:id"] ?? ""));
        const pending = name === "w:tr" ? rowMarks(node).filter((mark) => others.has(mark.id)) : [];
        const marked = [...own, ...pending.map((mark) => ({ kind: mark.kind, author: elAttrs(mark.owner[mark.index])["@_w:author"] }))];
        for (const child of elChildren(node)) collect(child, marked);
    };
    for (const child of elChildren(row)) collect(child, []);
    return out;
}

/** One decision over the file: what was asked, the other pending changes, and what it reports. */
type AskedDecision = {
    mode: "accept" | "reject";
    ids: Set<string>;
    /** Ids of the document's pending changes that are not being decided. */
    others: Set<string>;
    matched: Set<string>;
    /** Those of `others` that left the file with a container. */
    removed: Set<string>;
};

/**
 * Decides a container of tracked changes (a paragraph, by its paragraph mark; a table row, by its row
 * mark) by the marks of its own that were asked. Deciding it decides only what is its own.
 *
 * It leaves (a rejected insertion, an accepted deletion) with everything in it: the asked ids inside
 * count as decided and the other pending ones are reported as removed.
 *
 * It stays (an accepted insertion, a rejected deletion) and loses its own marks: the container mark,
 * and every mark inside, at any depth, of the same kind and author that belongs to no other pending
 * change. Everything else inside stays as it was.
 */
function resolveContainer(container: XNode, marks: ContainerMark[], asked: AskedDecision): "drop" | "kept" {
    const { mode, ids, others, matched, removed } = asked;
    const own = marks.map(({ kind, id, owner, index }) => ({ kind, id, owner, node: owner[index], author: elAttrs(owner[index])["@_w:author"] }));
    for (const mark of own) matched.add(mark.id);

    if (own.some((mark) => (mark.kind === "w:ins") === (mode === "reject"))) {
        const gone = (node: XNode) => {
            const name = elName(node);
            if (name === "w:ins" || name === "w:del") {
                const id = String(elAttrs(node)["@_w:id"] ?? "");
                if (ids.has(id)) matched.add(id);
                if (others.has(id)) removed.add(id);
            }
            elChildren(node).forEach(gone);
        };
        gone(container);
        return "drop";
    }

    for (const mark of own) mark.owner.splice(mark.owner.indexOf(mark.node), 1);
    // Bottom up, so what an unwrapped mark held is already clean.
    const strip = (node: XNode): XNode[] => {
        const name = elName(node);
        if (!name) return [node];
        setChildren(node, elChildren(node).flatMap(strip));
        const id = String(elAttrs(node)["@_w:id"] ?? "");
        const author = elAttrs(node)["@_w:author"];
        if (others.has(id) || !own.some((mark) => mark.kind === name && mark.author === author)) return [node];
        if (ids.has(id)) matched.add(id);
        return name === "w:del" ? elChildren(node).map(restoreDeletedText) : elChildren(node);
    };
    setChildren(container, elChildren(container).flatMap(strip));
    return "kept";
}

/** Deleted text that no deletion covers any longer reads as text again, however deep it sits. */
function restoreDeletedText(node: XNode): XNode {
    const name = elName(node);
    if (!name || name === "w:del") return node;
    if (name === "w:delText") return unwrapDelText(node);
    setChildren(node, elChildren(node).map(restoreDeletedText));
    return node;
}

function unwrapDelText(n: XNode): XNode {
    const name = elName(n);
    if (!name) return n;
    if (name === "w:r") {
        const kids = elChildren(n).map(unwrapDelText);
        setChildren(n, kids);
        return n;
    }
    if (name === "w:delText") {
        const attrs = elAttrs(n);
        return {
            "w:t": elChildren(n),
            ...(Object.keys(attrs).length ? { [ATTR_KEY]: attrs } : {}),
        };
    }
    return n;
}

/**
 * Accepts or rejects the changes with these ids. `otherPendingIds` are the ids of the document's other
 * pending changes: deciding a paragraph does not take them as its own, and `removedIds` says which of
 * them left the file with a paragraph that was removed.
 */
export async function resolveTrackedChange(
    bytes: Buffer,
    changeIds: string[],
    mode: "accept" | "reject",
    otherPendingIds: string[] = [],
): Promise<{ bytes: Buffer; found: boolean; foundIds: string[]; removedIds?: string[]; tooLarge?: true }> {
    const zip = await JSZip.loadAsync(bytes);
    const docXmlFile = getZipEntry(zip, "word/document.xml");
    if (!docXmlFile) throw new Error("document.xml missing from docx");
    const docXmlRaw = await readZipTextBounded(docXmlFile, MAX_EDITABLE_DOCUMENT_XML_BYTES);
    if (docXmlRaw === null) return { bytes, found: false, foundIds: [], tooLarge: true };

    const parser = createParser();
    const tree = parser.parse(docXmlRaw) as XNode[];

    const { found, foundIds, removedIds } = resolveInTree(tree, changeIds, mode, otherPendingIds);

    const builder = createBuilder();
    const rebuilt = ensureXmlDeclaration(builder.build(tree));
    setZipEntry(zip, "word/document.xml", rebuilt);
    const out = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
    return { bytes: out, found, foundIds, removedIds };
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

export function ensureXmlDeclaration(xml: string): string {
    if (xml.startsWith("<?xml")) return xml;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`;
}

function truncate(s: string, n: number): string {
    if (!s) return "";
    return s.length > n ? s.slice(0, n) + "…" : s;
}
