// The pending changes of a document looked for in a file another program saved, through the isolated
// docxEdit op. The files are built with LiTT's own engine on invented text, then rewritten the way such
// a program would: new numbers, a mark gone, another author, a mark in pieces.

import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";
import JSZip from "jszip";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTrackedEdits, refindChangesBytes, type PendingMarks, type Refound, type RefindClosedReason } from "../docxEditClient";
import type { ParagraphEditInput, RowEditInput } from "../docxEditInput";
import { createBuilder, createParser, elAttrs, elChildren, elName, ensureXmlDeclaration, setChildren, type EditInput, type XNode } from "../docxTrackedChanges";
import { stopExtractionProcess } from "../extraction/isolated";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

const AUTHOR = "Persona Alfa";
const OTHER = "Parte B";

// ---- building the files ----

const paragraph = (text: string) => new Paragraph({ children: [new TextRun(text)] });
const wordFile = (...children: (Paragraph | Table)[]) => Packer.toBuffer(new Document({ sections: [{ children }] }));

const edit = (find: string, replace: string, context_before = "", context_after = "", over: Partial<EditInput> = {}): EditInput => ({ find, replace, context_before, context_after, ...over });

type Proposals = { edits?: EditInput[]; paragraphs?: ParagraphEditInput[]; rows?: RowEditInput[] };

/** The file with the proposals as tracked changes, and each change as its record would hold it: edits, paragraphs, rows. */
async function propose(base: Buffer, { edits = [], paragraphs, rows }: Proposals, author = AUTHOR) {
    const done = await applyTrackedEdits(base, edits, { author, paragraphs, rows });
    expect([done.errors, done.paragraphErrors, done.rowErrors]).toEqual([[], [], []]);
    const changes: PendingMarks[] = [...done.changes, ...done.paragraphs, ...done.rows].map((change) => ({ del: change.delId ?? null, ins: change.insId ?? null }));
    return { bytes: done.bytes, changes };
}

// ---- what another program does to a file ----

const isMark = (node: XNode) => elName(node) === "w:ins" || elName(node) === "w:del";
const attribute = (node: XNode, name: string): string => elAttrs(node)[`@_${name}`];
const idOf = (node: XNode) => attribute(node, "w:id");
const setAttribute = (node: XNode, name: string, value: string) => void (elAttrs(node)[`@_${name}`] = value);

async function treeOf(bytes: Buffer): Promise<XNode[]> {
    return createParser().parse(await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string")) as XNode[];
}

/** Every w:ins and w:del of the body, in document order. */
function marksIn(nodes: XNode[]): XNode[] {
    return nodes.flatMap((node) => [...(isMark(node) ? [node] : []), ...marksIn(elChildren(node))]);
}

async function rewritten(bytes: Buffer, change: (tree: XNode[]) => void): Promise<Buffer> {
    const zip = await JSZip.loadAsync(bytes);
    const tree = await treeOf(bytes);
    change(tree);
    zip.file("word/document.xml", ensureXmlDeclaration(createBuilder().build(tree)));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** The file with a new number on every mark, and which number each old one became. */
async function renumbered(bytes: Buffer, next: (old: string, at: number) => string) {
    const now = new Map<string, string>();
    const out = await rewritten(bytes, (tree) =>
        marksIn(tree).forEach((mark, at) => {
            const old = idOf(mark);
            now.set(old, next(old, at));
            setAttribute(mark, "w:id", now.get(old)!);
        }),
    );
    return { bytes: out, now };
}
const inOrder = (_old: string, at: number) => String(at);

/** Deleted text read as text again. */
function restored(node: XNode): XNode {
    const name = elName(node);
    if (!name) return node;
    const attrs = (node as Record<string, unknown>)[":@"];
    if (name === "w:delText") return { "w:t": elChildren(node), ...(attrs ? { ":@": attrs } : {}) };
    setChildren(node, elChildren(node).map(restored));
    return node;
}

/** The file without the marks with these numbers: what each held stays as ordinary text, or leaves with it. */
async function without(bytes: Buffer, ids: (string | null)[], held: "stays" | "leaves"): Promise<Buffer> {
    let removed = 0;
    const strip = (nodes: XNode[]): XNode[] =>
        nodes.flatMap((node) => {
            if (!elName(node)) return [node];
            setChildren(node, strip(elChildren(node)));
            if (!isMark(node) || !ids.includes(idOf(node))) return [node];
            removed++;
            return held === "leaves" ? [] : elChildren(node).map(restored);
        });
    const out = await rewritten(bytes, (tree) => strip(tree));
    expect(removed).toBeGreaterThan(0);
    return out;
}

/** An accepted change: what it deleted leaves, what it inserted stays. */
const accepted = async (bytes: Buffer, { del, ins }: PendingMarks) => without(await without(bytes, [del], "leaves"), [ins], "stays");

const withDates = (bytes: Buffer, length: number) =>
    rewritten(bytes, (tree) => {
        for (const mark of marksIn(tree)) setAttribute(mark, "w:date", `${attribute(mark, "w:date").slice(0, length)}${length === 16 ? ":00" : ""}Z`);
    });

// ---- the documents ----

const CONTRACT = [
    "Contrato de servicios entre Alfa y Beta.",
    "La Parte A pagará a la Parte B la cantidad de 100 pesos.",
    "El plazo será de 10 días hábiles.",
    "La Parte B entregará los bienes en el domicilio de Alfa.",
    "Penalidad de la Parte A: 5 por ciento mensual.",
    "Penalidad de la Parte B: 5 por ciento mensual.",
    "Este párrafo sobra.",
    "La cuota de Beta es mensual.",
    "Cierre del contrato entre Alfa y Beta.",
];

let contractFile: ReturnType<typeof buildContract> | undefined;
async function buildContract() {
    const { bytes, changes } = await propose(await wordFile(...CONTRACT.map(paragraph)), {
        edits: [
            edit(" en el domicilio de Alfa", ""),
            edit("", " contados desde la firma", "10 días hábiles"),
            edit("100", "200"),
            edit("mensual", "anual", "", "", { paragraph: 6 }),
            edit("mensual", "anual", "", "", { paragraph: 5 }),
        ],
        // The new paragraph is the last of the document.
        paragraphs: [
            { op: "insert_after", anchor: 9, text: "Anexo de Alfa y Beta." },
            { op: "delete", paragraph: 7 },
        ],
    });
    const [del, ins, sub, twinB, twinA, addedParagraph, deletedParagraph] = changes;
    return { bytes, changes, del, ins, sub, twinB, twinA, addedParagraph, deletedParagraph };
}
const contract = () => (contractFile ??= buildContract());

/** The same substitution in two paragraphs, which read differently or the same. */
async function twins(first: string, second: string) {
    const { bytes, changes } = await propose(await wordFile(paragraph(first), paragraph(second)), {
        edits: [edit("mensual", "anual", "", "", { paragraph: 1 }), edit("mensual", "anual", "", "", { paragraph: 2 })],
    });
    return { bytes, changes, one: changes[0], two: changes[1] };
}
const DIFFERENT = ["Penalidad de la Parte A: 5 por ciento mensual.", "Penalidad de la Parte B: 5 por ciento mensual."] as const;
const SAME = ["Penalidad: 5 por ciento mensual.", "Penalidad: 5 por ciento mensual."] as const;

// ---- the forms ----

type Form = { previous: Buffer; next: Buffer; changes: PendingMarks[]; expected: Refound[] };

const found = ({ del, ins }: PendingMarks, now?: Map<string, string>): Refound => {
    const at = (id: string | null) => (id === null || !now ? id : now.get(id)!);
    return { found: true, del: at(del), ins: at(ins) };
};
const closed = (reason: RefindClosedReason): Refound => ({ found: false, reason });

/** The contract saved as `next`: all found with the same numbers but the changes named in `but`. */
async function savedContract(next: (file: Awaited<ReturnType<typeof contract>>) => Promise<Buffer>, but: (file: Awaited<ReturnType<typeof contract>>) => [PendingMarks, Refound][] = () => []): Promise<Form> {
    const file = await contract();
    const exceptions = new Map(but(file));
    return { previous: file.bytes, next: await next(file), changes: file.changes, expected: file.changes.map((change) => exceptions.get(change) ?? found(change)) };
}

/** The contract with all its marks numbered anew by `next`, after `change`. */
async function renumberedContract(
    next: (file: Awaited<ReturnType<typeof contract>>) => (old: string, at: number) => string,
    change: (file: Awaited<ReturnType<typeof contract>>) => Promise<Buffer> = async (file) => file.bytes,
) {
    const file = await contract();
    const saved = await renumbered(await change(file), next(file));
    return { file, ...saved, form: { previous: file.bytes, next: saved.bytes, changes: file.changes, expected: file.changes.map((c) => found(c, saved.now)) } };
}

/** The contract with what another party typed inside LiTT's insertion «contados desde la firma». */
async function insideInsertion(change: EditInput) {
    const file = await contract();
    const { bytes } = await propose(file.bytes, { edits: [change] }, OTHER);
    return { file, bytes, pieces: marksIn(await treeOf(bytes)).filter((mark) => idOf(mark) === file.ins.ins) };
}
const typedInside = () => insideInsertion(edit("", "muy ", "contados ", "desde"));

const FORMS: Record<string, () => Promise<Form>> = {
    "C: the same file": () => savedContract(async (file) => file.bytes),

    "R1: every number changed for one that did not exist": async () => (await renumberedContract(() => (old) => String(Number(old) + 50_000))).form,

    "R1s: numbered from 0 in document order, dates to the second, the last inserted paragraph without its paragraph mark": async () => {
        const { file, now, form } = await renumberedContract(
            () => inOrder,
            async (saved) => withDates(await without(saved.bytes, [saved.addedParagraph.ins], "leaves"), 19),
        );
        // The recorded number of one change is now that of another mark.
        expect([...now.values()]).toContain(file.sub.del);
        expect(now.get(file.sub.del!)).not.toBe(file.sub.del);
        return { ...form, expected: file.changes.map((change) => (change === file.addedParagraph ? closed("partial") : found(change, now))) };
    },

    "R1c: the number of a paragraph change now on a text mark of another change": async () =>
        (
            await renumberedContract((file) => {
                const pairs: [string, string][] = [
                    [file.sub.del!, file.addedParagraph.ins!],
                    [file.ins.ins!, file.deletedParagraph.del!],
                ];
                const swapped = new Map(pairs.flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]));
                return (old) => swapped.get(old) ?? old;
            })
        ).form,

    "R2: marks of another party added and everything numbered anew": async () =>
        (
            await renumberedContract(
                () => inOrder,
                async (file) => (await propose(file.bytes, { edits: [edit("Contrato", "Convenio", "", " de servicios"), edit("mensual", "anual", "Beta es "), edit("Cierre", "Fin")] }, OTHER)).bytes,
            )
        ).form,

    "A1: the other party accepted an insertion": () => savedContract((file) => without(file.bytes, [file.ins.ins], "stays"), (file) => [[file.ins, closed("gone")]]),

    "A2: the other party rejected an insertion": () => savedContract((file) => without(file.bytes, [file.ins.ins], "leaves"), (file) => [[file.ins, closed("gone")]]),

    "A3: only the insertion of a substitution is left": () => savedContract((file) => without(file.bytes, [file.sub.del], "leaves"), (file) => [[file.sub, closed("partial")]]),

    "D1a: two changes with the same words in paragraphs that read differently": async () => {
        const file = await twins(...DIFFERENT);
        const swapped = new Map(
            [[file.one.del!, file.two.del!], [file.one.ins!, file.two.ins!]].flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]),
        );
        const saved = await renumbered(file.bytes, (old) => swapped.get(old)!);
        return { previous: file.bytes, next: saved.bytes, changes: file.changes, expected: file.changes.map((c) => found(c, saved.now)) };
    },

    "D1b: two alike in paragraphs that read differently, and the first is no longer there": async () => {
        const file = await twins(...DIFFERENT);
        const saved = await renumbered(await accepted(file.bytes, file.one), (old) => String(Number(old) + 100));
        return { previous: file.bytes, next: saved.bytes, changes: file.changes, expected: [closed("gone"), found(file.two, saved.now)] };
    },

    "D1c: two alike in paragraphs that read the same, and one is no longer there": async () => {
        const file = await twins(...SAME);
        return { previous: file.bytes, next: await accepted(file.bytes, file.one), changes: file.changes, expected: [closed("ambiguous"), closed("ambiguous")] };
    },

    "D1o: two alike in paragraphs that read the same, both there, each with the number the other had": async () => {
        const file = await twins(...SAME);
        const swapped = new Map(
            [[file.one.del!, file.two.del!], [file.one.ins!, file.two.ins!]].flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]),
        );
        const saved = await renumbered(file.bytes, (old) => swapped.get(old)!);
        // Nothing but their order tells them apart, and they were made at the same moment.
        return { previous: file.bytes, next: saved.bytes, changes: file.changes, expected: file.changes.map((c) => found(c, saved.now)) };
    },

    "D1x: the mark is no longer there, and its author made one alike at another time, elsewhere": async () => {
        const base = await wordFile(...DIFFERENT.map(paragraph));
        const file = await propose(base, { edits: [edit("mensual", "anual", "", "", { paragraph: 1 })] });
        const later = await propose(await accepted(file.bytes, file.changes[0]), { edits: [edit("mensual", "anual", "", "", { paragraph: 2 })] });
        const next = await rewritten(later.bytes, (tree) => {
            for (const mark of marksIn(tree)) setAttribute(mark, "w:date", "2031-01-01T00:00:00Z");
        });
        // As many alike in both files, of the same author: only when each was made tells them apart.
        expect(marksIn(await treeOf(next)).map((mark) => attribute(mark, "w:author"))).toEqual([AUTHOR, AUTHOR]);
        return { previous: file.bytes, next, changes: file.changes, expected: [closed("ambiguous")] };
    },

    "P1: a whole inserted paragraph and a whole deleted one, numbered anew": async () => {
        const file = await propose(await wordFile(paragraph("Objeto: Alfa."), paragraph("Plazo: Beta."), paragraph("Firmas.")), {
            paragraphs: [
                { op: "insert_after", anchor: 1, text: "Anexo de la Parte A." },
                { op: "delete", paragraph: 2 },
            ],
        });
        const saved = await renumbered(file.bytes, inOrder);
        return { previous: file.bytes, next: saved.bytes, changes: file.changes, expected: file.changes.map((c) => found(c, saved.now)) };
    },

    "T1: an inserted table row and a deleted one, numbered anew": async () => {
        const row = (...cells: string[]) => new TableRow({ children: cells.map((text) => new TableCell({ children: [paragraph(text)] })) });
        const table = new Table({ rows: [row("Concepto", "Monto"), row("Alfa", "100"), row("Beta", "200")] });
        const file = await propose(await wordFile(paragraph("Anexo."), table, paragraph("Firmas.")), {
            rows: [
                { op: "insert_after", paragraph: 4, cells: ["Gama", "300"] },
                { op: "delete", paragraph: 6 },
            ],
        });
        const saved = await renumbered(file.bytes, inOrder);
        return { previous: file.bytes, next: saved.bytes, changes: file.changes, expected: file.changes.map((c) => found(c, saved.now)) };
    },

    "E1: the other party typed inside an insertion and its pieces keep the number": async () => {
        const { file, bytes, pieces } = await typedInside();
        expect(pieces).toHaveLength(2);
        return { previous: file.bytes, next: bytes, changes: file.changes, expected: file.changes.map((c) => found(c)) };
    },

    "E1m: the same, and the second piece got another number": async () => {
        const { file, bytes } = await typedInside();
        const next = await rewritten(bytes, (tree) => setAttribute(marksIn(tree).filter((mark) => idOf(mark) === file.ins.ins)[1], "w:id", "90001"));
        return { previous: file.bytes, next, changes: file.changes, expected: file.changes.map((c) => (c === file.ins ? closed("split") : found(c))) };
    },

    "E2: the other party deleted, tracked, part of an insertion": async () => {
        const { file, bytes, pieces } = await insideInsertion(edit("desde ", "", "contados ", "la firma"));
        // The insertion still holds all its words under its number, part of them now inside a deletion.
        expect(pieces).toHaveLength(1);
        expect(marksIn(elChildren(pieces[0])).map((mark) => attribute(mark, "w:author"))).toEqual([OTHER]);
        return { previous: file.bytes, next: bytes, changes: file.changes, expected: file.changes.map((c) => found(c)) };
    },

    "F1: dates rounded to the minute": () => savedContract((file) => withDates(file.bytes, 16)),

    "F2: the author of the marks changed": () =>
        savedContract(
            (file) =>
                rewritten(file.bytes, (tree) => {
                    for (const mark of marksIn(tree)) setAttribute(mark, "w:author", "Autor");
                }),
            (file) => file.changes.map((change) => [change, closed("gone")]),
        ),

    "N1: a record whose number the previous file lacks, and one whose deletion names an insertion": async () => {
        const file = await contract();
        const changes: PendingMarks[] = [{ del: "999999", ins: null }, { del: file.ins.ins, ins: null }];
        return { previous: file.bytes, next: file.bytes, changes, expected: [closed("not_in_previous"), closed("not_in_previous")] };
    },
};

// ---- what a number names in a file ----

const textIn = (node: XNode, skip: (inner: XNode) => boolean): string => {
    const name = elName(node);
    if (name === "w:t" || name === "w:delText") return elChildren(node).map((child) => String((child as Record<string, unknown>)["#text"])).join("");
    return elChildren(node)
        .map((child) => (skip(child) ? "" : textIn(child, skip)))
        .join("");
};

/**
 * The kinds, authors and words under one number: the text a mark holds, or, for the mark of a paragraph
 * or a row, which holds nothing, the text its author marked the same way in it.
 */
function underNumber(tree: XNode[], id: string) {
    const kinds = new Set<string>();
    const authors = new Set<string>();
    let words = "";
    const visit = (node: XNode, holder: XNode | null) => {
        const name = elName(node);
        const inside = name === "w:p" || name === "w:tr" ? node : holder;
        if (isMark(node) && idOf(node) === id) {
            const author = attribute(node, "w:author");
            kinds.add(name!);
            authors.add(author);
            if (elChildren(node).length) words += textIn(node, (inner) => elName(inner) === name);
            else {
                const marked = marksIn(elChildren(holder!)).filter((mark) => elName(mark) === name && attribute(mark, "w:author") === author);
                words += marked.map((mark) => textIn(mark, () => false)).join("");
            }
        }
        for (const child of elChildren(node)) visit(child, inside);
    };
    for (const top of tree) visit(top, null);
    return { kinds: [...kinds], authors: [...authors], words };
}

describe("a pending change in a file another program saved", () => {
    it.each(Object.keys(FORMS))("%s", async (name) => {
        const { previous, next, changes, expected } = await FORMS[name]();

        expect(await refindChangesBytes(previous, next, changes)).toEqual({ changes: expected });
    });

    it("is never pointed at a mark of another kind, author or words, and no mark is given to two", async () => {
        let checked = 0;
        for (const [name, form] of Object.entries(FORMS)) {
            const { previous, next, changes } = await form();
            const answer = await refindChangesBytes(previous, next, changes);
            const [old, now] = [await treeOf(previous), await treeOf(next)];
            const given: string[] = [];
            answer.changes!.forEach((change, index) => {
                if (!change.found) return;
                for (const [side, kind] of [["del", "w:del"], ["ins", "w:ins"]] as const) {
                    expect(change[side] === null, name).toBe(changes[index][side] === null);
                    if (change[side] === null) continue;
                    const mark = underNumber(now, change[side]);
                    expect(mark.kinds, name).toEqual([kind]);
                    expect(mark, name).toEqual(underNumber(old, changes[index][side]!));
                    given.push(change[side]);
                    checked++;
                }
            });
            expect(new Set(given).size, name).toBe(given.length);
        }
        expect(checked).toBeGreaterThan(50);
    });

    it("G1: is not looked for when either body is past the editable size", async () => {
        const file = await twins(...DIFFERENT);
        const long = await wordFile(...Array.from({ length: 200 }, () => paragraph("Relleno de Alfa y Beta. ".repeat(8))));
        // The cap is lowered for this test alone, so it runs in this process.
        vi.stubEnv("EXTRACTION_ISOLATION", "off");
        vi.resetModules();
        vi.doMock("../docxTrackedChanges", async (original) => ({ ...(await original<typeof import("../docxTrackedChanges")>()), MAX_EDITABLE_DOCUMENT_XML_BYTES: 20_000 }));
        try {
            const capped = (await import("../docxEditClient.js")).refindChangesBytes;

            expect(await capped(file.bytes, file.bytes, file.changes)).toEqual({ changes: file.changes.map((c) => found(c)) });
            expect(await capped(long, file.bytes, file.changes)).toEqual({ changes: null, failed: "tooLarge" });
            expect(await capped(file.bytes, long, file.changes)).toEqual({ changes: null, failed: "tooLarge" });
        } finally {
            vi.doUnmock("../docxTrackedChanges");
            vi.resetModules();
        }
    });
});
