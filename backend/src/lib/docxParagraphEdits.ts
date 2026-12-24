// The second half of inserting a paragraph or a table row, inside the isolated parser process.
//
// The engine (docxodus) inserts the paragraph as a tracked change but reads its text as markdown
// and gives it no style, no numbering and no run format of the paragraph it sits next to. So the
// engine inserts a paragraph carrying a unique token, and this step, on the saved package:
//   - puts the real text in, byte for byte (no markdown reading it), and
//   - copies the paragraph properties (style, numPr, ilvl, indents, alignment…) and the direct run
//     format of the source paragraph (the anchor, or `like`) onto it, keeping its tracked-insertion
//     mark. Word computes the number: nothing is typed, later numbers shift by themselves.
// The cells of an inserted row are completed the same way, each from the cell it is modelled on.
// Nothing here runs in the API process (docxEditsIsolated guards it).

import JSZip from "jszip";
import {
    createBuilder,
    createParser,
    elAttrs,
    elChildren,
    elName,
    ensureXmlDeclaration,
    findBody,
    getZipEntry,
    MAX_EDITABLE_DOCUMENT_XML_BYTES,
    paragraphMark,
    paragraphMarks,
    readZipTextBounded,
    rowMarks,
    verticalMerge,
    setChildren,
    setZipEntry,
    TEXT_KEY,
    type XNode,
} from "./docxTrackedChanges";

export type InsertedParagraphJob = {
    token: string;
    /** "" leaves the paragraph empty, with the source's format (an empty cell of a new row). */
    text: string;
} & (
    /** 1-based position of the source paragraph among the children of w:body (the engine's element path). */
    | { sourceIndex: number }
    /** The source paragraph itself, as the file was read (a cell of the row a new one is modelled on). */
    | { source: XNode | undefined }
);

const clone = <T>(value: T): T => structuredClone(value);
const PPR_SKIP = new Set(["w:rPr", "w:sectPr", "w:pPrChange"]);
const RPR_SKIP = new Set(["w:ins", "w:del", "w:moveFrom", "w:moveTo", "w:rPrChange"]);

function paragraphText(p: XNode): string {
    let out = "";
    const visit = (n: XNode) => {
        const name = elName(n);
        if (name === "w:t" || name === "w:delText") for (const c of elChildren(n)) out += String((c as XNode)[TEXT_KEY] ?? "");
        else for (const c of elChildren(n)) visit(c);
    };
    visit(p);
    return out;
}

function firstRunProperties(p: XNode): XNode[] {
    let found: XNode[] | null = null;
    const visit = (n: XNode) => {
        if (found) return;
        if (elName(n) === "w:r") {
            const rPr = elChildren(n).find((c) => elName(c) === "w:rPr");
            found = rPr ? elChildren(rPr).filter((c) => !RPR_SKIP.has(elName(c) ?? "")) : [];
            return;
        }
        for (const c of elChildren(n)) visit(c);
    };
    for (const c of elChildren(p)) if (elName(c) !== "w:pPr") visit(c);
    return found ?? [];
}

/** Returns the tokens that could not be completed (nothing is left half done: the caller refuses the package). */
export async function finishInsertedParagraphs(bytes: Uint8Array, jobs: InsertedParagraphJob[]): Promise<{ bytes: Uint8Array; failed: string[] }> {
    if (jobs.length === 0) return { bytes, failed: [] };
    const zip = await JSZip.loadAsync(bytes);
    const entry = getZipEntry(zip, "word/document.xml");
    if (!entry) throw new Error("document.xml missing from docx");
    const raw = await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES);
    if (raw === null) return { bytes, failed: jobs.map((j) => j.token) };
    const tree = createParser().parse(raw) as XNode[];
    const body = findBody(tree);
    if (!body) return { bytes, failed: jobs.map((j) => j.token) };
    const elements = body.filter((n) => elName(n) !== null);
    // A token's paragraph is in the body or, for a new row, in a cell at any depth.
    const tokens = new Set(jobs.map((j) => j.token));
    const targets = new Map<string, { node: XNode; cell: XNode | undefined }>();
    const find = (node: XNode, cell: XNode | undefined) => {
        const name = elName(node);
        if (name === "w:p") {
            const text = paragraphText(node);
            if (tokens.has(text)) targets.set(text, { node, cell });
        }
        for (const child of elChildren(node)) find(child, name === "w:tc" ? node : cell);
    };
    for (const element of elements) find(element, undefined);
    const failed: string[] = [];
    // Sources first: a source is never a paragraph that this step is about to rewrite.
    const prepared = jobs.map((job) => {
        const { node: target, cell } = targets.get(job.token) ?? {};
        // Never text where Word would not show it (a cell that continues a vertical merge): proposing the row
        // refuses it first, and the package is refused if one gets here.
        const unseen = !!job.text && !!cell && verticalMerge(cell) === "continue";
        const source = "source" in job ? job.source : elements[job.sourceIndex - 1];
        // A cell without a paragraph of its own gives no format; a paragraph of the body has to be there.
        if (!target || unseen || source === target || (!("source" in job) && (!source || elName(source) !== "w:p"))) {
            failed.push(job.token);
            return null;
        }
        const srcPPr = source && elChildren(source).find((c) => elName(c) === "w:pPr");
        return {
            job,
            target,
            pPrKids: srcPPr ? elChildren(srcPPr).filter((c) => !PPR_SKIP.has(elName(c) ?? "")).map(clone) : [],
            markKids: (() => {
                const rPr = srcPPr ? elChildren(srcPPr).find((c) => elName(c) === "w:rPr") : undefined;
                return rPr ? elChildren(rPr).filter((c) => !RPR_SKIP.has(elName(c) ?? "")).map(clone) : [];
            })(),
            runKids: source ? firstRunProperties(source).map(clone) : [],
        };
    });
    for (const item of prepared) {
        if (!item) continue;
        const { job, target, pPrKids, markKids, runKids } = item;
        const mark = paragraphMark(target);
        const ins = elChildren(target).find((c) => elName(c) === "w:ins");
        if (!mark || mark.kind !== "w:ins" || !ins) {
            failed.push(job.token);
            continue;
        }
        const markerNode = mark.owner[mark.index];
        const pPr: XNode = { "w:pPr": [...pPrKids, { "w:rPr": [markerNode, ...markKids] }] };
        const run: XNode = {
            "w:r": [
                ...(runKids.length ? [{ "w:rPr": runKids }] : []),
                { "w:t": [{ [TEXT_KEY]: job.text }], ":@": { "@_xml:space": "preserve" } },
            ],
        };
        const insAttrs = elAttrs(ins);
        const newIns: XNode = { "w:ins": [run], ...(Object.keys(insAttrs).length ? { ":@": insAttrs } : {}) };
        setChildren(target, job.text ? [pPr, newIns] : [pPr]);
    }
    if (failed.length) return { bytes, failed };
    setZipEntry(zip, "word/document.xml", ensureXmlDeclaration(createBuilder().build(tree)));
    return { bytes: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), failed };
}

/**
 * The revision ids one added or removed paragraph or table row carries in the saved package, by the id of
 * its mark: the mark's own and those inside it of the same kind and author. The mark has no size on screen;
 * the words are what a person sees, so a card or a bubble that knows only the mark cannot find the change in
 * the editor. Another person's marks inside are not this change's: a card is not matched with them.
 */
export async function paragraphRevisionIds(bytes: Uint8Array, markIds: string[]): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    if (markIds.length === 0) return out;
    const zip = await JSZip.loadAsync(bytes);
    const entry = getZipEntry(zip, "word/document.xml");
    if (!entry) return out;
    const raw = await readZipTextBounded(entry, MAX_EDITABLE_DOCUMENT_XML_BYTES);
    if (raw === null) return out;
    const body = findBody(createParser().parse(raw) as XNode[]);
    if (!body) return out;
    const wanted = new Set(markIds);
    const collect = (node: XNode, kind: string, author: string | undefined, ids: Set<string>) => {
        if (elName(node) === kind && elAttrs(node)["@_w:author"] === author) {
            const id = String(elAttrs(node)["@_w:id"] ?? "");
            if (id) ids.add(id);
        }
        for (const child of elChildren(node)) collect(child, kind, author, ids);
    };
    const visit = (node: XNode) => {
        const name = elName(node);
        // Not only the first: a paragraph proposed by one and deleted by another carries two marks.
        const marks = name === "w:p" ? paragraphMarks(node) : name === "w:tr" ? rowMarks(node) : [];
        const mark = marks.find((m) => wanted.has(m.id));
        if (mark) {
            const ids = new Set<string>([mark.id]);
            collect(node, mark.kind, elAttrs(mark.owner[mark.index])["@_w:author"], ids);
            out[mark.id] = [...ids];
        }
        for (const child of elChildren(node)) visit(child);
    };
    body.forEach(visit);
    return out;
}
