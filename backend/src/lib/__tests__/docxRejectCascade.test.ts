// Rejecting a tracked insertion also rejects, whole, the other pending changes made on its words, and
// accepting a change says which pending insertions it was made on. Real engine, through the isolated
// docxEdit op, on synthetic Word files.

import JSZip from "jszip";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTrackedEdits, readParagraphsBytes, resolveTrackedChange } from "../docxEditClient";
import type { ParagraphEditInput, RowEditInput } from "../docxEditInput";
import type { EditInput } from "../docxTrackedChanges";
import { stopExtractionProcess } from "../extraction/isolated";
import { resolveTrackedChange as resolveInProcess } from "../docxTrackedChanges";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (text: string) => `<w:p>${run(text)}</w:p>`;
const tc = (inner: string) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${inner}</w:tc>`;
const tr = (...cells: string[]) => `<w:tr>${cells.map((text) => tc(para(text))).join("")}</w:tr>`;
const tbl = (...rows: string[]) =>
    `<w:tbl><w:tblPr><w:tblW w:w="8000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>${rows.join("")}</w:tbl>`;

async function word(body: string): Promise<Buffer> {
    const zip = new JSZip();
    const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const packaged = "http://schemas.openxmlformats.org/package/2006";
    zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="${packaged}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="${packaged}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`);
    return zip.generateAsync({ type: "nodebuffer" });
}

type Proposal = { edits?: EditInput[]; paragraphs?: ParagraphEditInput[]; rows?: RowEditInput[]; author?: string };

/** The file with one more pending change, and the marks its record would hold. */
async function propose(bytes: Buffer, { edits = [], paragraphs, rows, author = "Ana Prueba" }: Proposal) {
    const done = await applyTrackedEdits(bytes, edits, { author, paragraphs, rows });
    expect([done.errors, done.paragraphErrors, done.rowErrors]).toEqual([[], [], []]);
    const change = [...done.changes, ...done.paragraphs, ...done.rows][0];
    return { bytes: done.bytes, ids: [change.delId, change.insId].filter((id): id is string => !!id) };
}

async function proposeAll(base: Buffer, proposals: Proposal[]) {
    let bytes = base;
    const changes: string[][] = [];
    for (const proposal of proposals) {
        const made = await propose(bytes, proposal);
        bytes = made.bytes;
        changes.push(made.ids);
    }
    return { bytes, changes };
}

const sub = (find: string, replace: string, context_before = "", context_after = "", paragraph?: number): Proposal => ({
    edits: [{ find, replace, context_before, context_after, ...(paragraph ? { paragraph } : {}) }],
});

const views = (bytes: Buffer) =>
    Promise.all(
        (["marked", "final", "original"] as const).map(async (view) =>
            (await readParagraphsBytes(bytes, { view, maxChars: 4000 }))!.paragraphs.map((p) => p.text),
        ),
    );

const bodyXml = async (bytes: Buffer) => (await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string"));
const marksOf = async (bytes: Buffer) => [...(await bodyXml(bytes)).matchAll(/<w:(?:ins|del) [^>]*w:id="(\d+)"/g)].map((m) => m[1]);
const sorted = (ids: string[]) => [...ids].sort();

const RENT = para("La Parte A paga la renta X cada mes.") + para("Firmas.");
/** «X» becomes «Alfa Beta»: the insertion the later changes are made on. */
const A = sub("X", "Alfa Beta", "renta ", " cada");
const INSIDE = sub("Beta", "Gamma", "Alfa ", " cada");

describe("rejecting an insertion rejects what was made on its words", () => {
    const cases: [string, string, Proposal[]][] = [
        ["1: a substitution inside it", RENT, [A, INSIDE]],
        ["1, with figures", para("El anticipo es de 300 pesos."), [sub("300", "350", "de ", " pesos"), sub("350", "360", "de ", " pesos")]],
        ["2: a deletion inside it", RENT, [A, sub(" Beta", "", "Alfa", " cada")]],
        ["3: an insertion in its middle", RENT, [A, sub("Alfa Beta", "Alfa Gamma Beta", "renta ", " cada")]],
        ["6: a substitution from inside it to outside", RENT, [A, sub("Beta cada", "Gamma todo", "Alfa ", " mes")]],
        ["6b: a substitution from outside it to inside", RENT, [A, sub("renta Alfa", "cuota Gamma", "la ", " Beta")]],
        ["6c: a deletion across its end", RENT, [A, sub(" Beta cada", "", "Alfa", " mes")]],
        ["9: another author's substitution inside it", RENT, [A, { ...INSIDE, author: "Beto Prueba" }]],
        ["10: a change made on the change made inside it", RENT, [A, sub("Beta", "Gamma Delta", "Alfa ", " cada"), sub("Delta", "Epsilon", "Gamma ", " cada")]],
        // The second change types outside the insertion, so only it leads to the third.
        ["a chain that leaves the insertion", RENT, [A, sub("renta Alfa", "cuota Gamma", "la ", " Beta"), sub("cuota", "canon", "la ", " Gamma")]],
    ];

    it.each(cases)("form %s", async (_name, body, proposals) => {
        const base = await word(body);
        const { bytes, changes: [first, ...later] } = await proposeAll(base, proposals);

        const out = await resolveTrackedChange(bytes, first, "reject", later);

        expect(await views(out.bytes)).toEqual(await views(base));
        expect(await marksOf(out.bytes)).toEqual([]);
        expect(sorted(out.rejectedWithIds)).toEqual(sorted(later.flat()));
        expect(sorted(out.foundIds)).toEqual(sorted(first));
        expect(out.removedIds).toEqual([]);
    });

    const kept: [string, Proposal[]][] = [
        ["3b: an insertion right after its words", [A, sub("Alfa Beta", "Alfa Beta Gamma", "renta ", " cada")]],
        ["11: the deletion of the whole paragraph that holds it", [A, { paragraphs: [{ op: "delete", paragraph: 1 }], author: "Beto Prueba" }]],
        ["16: an insertion beside a rejected deletion", [sub(" X", "", "renta", " cada"), sub("renta cada", "renta Gamma cada", "la ", " mes")]],
    ];

    it.each(kept)("leaves form %s pending", async (_name, proposals) => {
        const { bytes, changes: [first, later] } = await proposeAll(await word(RENT), proposals);

        const out = await resolveTrackedChange(bytes, first, "reject", [later]);

        expect(out.rejectedWithIds).toEqual([]);
        expect(await marksOf(out.bytes)).toEqual(expect.arrayContaining(later));
    });

    it.each(cases)("names what form %s was made on when it is accepted first", async (_name, body, proposals) => {
        const { bytes, changes } = await proposeAll(await word(body), proposals);
        const beneath = async (asked: number[]) => {
            const out = await resolveTrackedChange(
                bytes,
                asked.flatMap((i) => changes[i]),
                "accept",
                changes.filter((_, i) => !asked.includes(i)),
            );
            return sorted(out.madeOnPendingIds);
        };
        const named = (...indexes: number[]) => sorted(indexes.flatMap((i) => changes[i]));
        const last = changes.length - 1;

        expect(await beneath([last])).toEqual(named(...changes.keys()).filter((id) => !changes[last].includes(id)));
        expect(await beneath([0])).toEqual([]);
        expect(await beneath([...changes.keys()])).toEqual([]);
        if (last === 2) {
            expect(await beneath([1])).toEqual(named(0));
            expect(await beneath([0, 2])).toEqual(named(1));
        }
    });

    it("names nothing when the insertion the change was made on has no record", async () => {
        // The counterparty's insertion is in the file and in no record; the third change is unrelated.
        const { bytes, changes: [, later, unrelated] } = await proposeAll(await word(RENT), [
            { ...A, author: "Parte B" },
            INSIDE,
            sub("Firmas", "Rúbricas"),
        ]);

        const out = await resolveTrackedChange(bytes, later, "accept", [unrelated]);

        expect(out.madeOnPendingIds).toEqual([]);
    });

    it("leaves form 7 alone: once the insertion is accepted, the later change is decided by itself", async () => {
        const { bytes, changes: [first, later] } = await proposeAll(await word(RENT), [A, INSIDE]);

        const accepted = await resolveTrackedChange(bytes, first, "accept", [later]);
        const rejected = await resolveTrackedChange(accepted.bytes, later, "reject");

        expect(accepted.rejectedWithIds).toEqual([]);
        expect((await views(rejected.bytes))[0][0]).toBe("La Parte A paga la renta Alfa Beta cada mes.");
    });

    it("does not reject the insertion when the change made on it is the one rejected", async () => {
        const { bytes, changes: [first, later] } = await proposeAll(await word(RENT), [A, INSIDE]);

        const out = await resolveTrackedChange(bytes, later, "reject", [first]);

        expect(out.rejectedWithIds).toEqual([]);
        expect((await views(out.bytes))[1][0]).toBe("La Parte A paga la renta Alfa Beta cada mes.");
    });

    it("accepts as before: nothing else is decided", async () => {
        const { bytes, changes: [first, later] } = await proposeAll(await word(RENT), [A, INSIDE]);

        const out = await resolveTrackedChange(bytes, first, "accept", [later]);

        expect(out.rejectedWithIds).toEqual([]);
        expect(await views(out.bytes)).toEqual(await views((await resolveTrackedChange(bytes, first, "accept")).bytes));
        expect(sorted(await marksOf(out.bytes))).toEqual(sorted(later));
    });

    const containers: [string, string, Proposal[]][] = [
        ["4: an inserted paragraph", RENT, [{ paragraphs: [{ op: "insert_after", anchor: 1, text: "Cláusula nueva Alfa Beta." }] }, sub("Beta", "Gamma", "Alfa ", ".", 2)]],
        ["5: an inserted row", para("Antes.") + tbl(tr("Concepto", "Monto"), tr("Renta", "100")) + para("Después."), [{ rows: [{ op: "insert_after", paragraph: 4, cells: ["Total", "Alfa Beta"] }] }, sub("Beta", "Gamma", "Alfa ", "")]],
    ];

    it.each(containers)("reports what left with form %s as removed, not as rejected with it", async (_name, body, proposals) => {
        const base = await word(body);
        const { bytes, changes: [first, later] } = await proposeAll(base, proposals);

        const out = await resolveTrackedChange(bytes, first, "reject", [later]);

        expect(sorted(out.removedIds)).toEqual(sorted(later));
        expect(out.rejectedWithIds).toEqual([]);
        expect(await views(out.bytes)).toEqual(await views(base));
    });

    it.each(containers)("does not make a change inside form %s wait for it", async (_name, body, proposals) => {
        const { bytes, changes: [first, later] } = await proposeAll(await word(body), proposals);

        expect((await resolveTrackedChange(bytes, later, "accept", [first])).madeOnPendingIds).toEqual([]);
    });
});

describe("what counts as made on an insertion, in a file another editor saved", () => {
    const by = 'w:author="Ana Prueba" w:date="2026-01-01T00:00:00Z"';
    const ins = (id: number, inner: string) => `<w:ins w:id="${id}" ${by}>${inner}</w:ins>`;
    const decided = async (body: string) => resolveTrackedChange(await word(body), ["2"], "reject", [["3"]]);

    it.each([
        ["proofing and range markers", '<w:proofErr w:type="spellStart"/><w:commentRangeEnd w:id="0"/>'],
        ["the reference of a comment", '<w:r><w:commentReference w:id="0"/></w:r>'],
    ])("reaches an insertion between two parts with %s around it", async (_name, markers) => {
        const out = await decided(`<w:p>${ins(2, run("Alfa "))}${ins(3, run("Gamma "))}${markers}${ins(2, run("Beta"))}</w:p>`);

        expect(out.rejectedWithIds).toEqual(["3"]);
        expect(await marksOf(out.bytes)).toEqual([]);
    });

    it("does not take an insertion as between two parts when other text separates them", async () => {
        const out = await decided(`<w:p>${ins(2, run("Alfa "))}${ins(3, run("Gamma "))}${run("texto ")}${ins(2, run("Beta"))}</w:p>`);

        expect(out.rejectedWithIds).toEqual([]);
        expect(await marksOf(out.bytes)).toEqual(["3"]);
    });

    const gone = (id: number, inner: string) => `<w:del w:id="${id}" ${by}>${inner}</w:del>`;
    const deletedText = '<w:r><w:delText xml:space="preserve">Beta </w:delText></w:r>';
    const between = (middle: string) => word(`<w:p>${ins(2, run("Alfa "))}${middle}${ins(2, run("Gamma"))}</w:p>`);

    it("reaches an insertion inside a deletion written between two parts", async () => {
        const bytes = await between(gone(3, ins(4, deletedText)));

        const rejected = await resolveTrackedChange(bytes, ["2"], "reject", [["3", "4"]]);
        const accepted = await resolveTrackedChange(bytes, ["3", "4"], "accept", [["2"]]);

        expect(rejected.rejectedWithIds).toEqual(["3", "4"]);
        expect(await marksOf(rejected.bytes)).toEqual([]);
        expect(accepted.madeOnPendingIds).toEqual(["2"]);
    });

    it("does not take a deletion written between two parts as made on the insertion", async () => {
        const alone = await between(gone(3, deletedText));
        const replaced = await between(gone(3, deletedText) + ins(4, run("Delta ")));

        expect((await resolveTrackedChange(alone, ["2"], "reject", [["3"]])).rejectedWithIds).toEqual([]);
        expect((await resolveTrackedChange(alone, ["3"], "accept", [["2"]])).madeOnPendingIds).toEqual([]);
        expect((await resolveTrackedChange(replaced, ["2"], "reject", [["3"], ["4"]])).rejectedWithIds).toEqual(["4"]);
    });

    it("makes neither of two changes wait for the other when each was made on the other", async () => {
        const bytes = await word(`<w:p>${ins(2, run("Alfa "))}${ins(3, run("Beta "))}${ins(2, run("Gamma "))}${ins(3, run("Delta"))}</w:p>`);

        expect((await resolveTrackedChange(bytes, ["2"], "accept", [["3"]])).madeOnPendingIds).toEqual([]);
        expect((await resolveTrackedChange(bytes, ["3"], "accept", [["2"]])).madeOnPendingIds).toEqual([]);
    });

    const marked = `<w:ins w:id="2" ${by}/>`;
    const sharedId = `${ins(2, `${run("Alfa ")}${gone(3, deletedText)}`)}${ins(4, run("Gamma"))}`;

    it.each([
        ["paragraph", `<w:p><w:pPr><w:rPr>${marked}</w:rPr></w:pPr>${sharedId}</w:p>`],
        ["row", tbl(`<w:tr><w:trPr>${marked}</w:trPr>${tc(`<w:p>${sharedId}</w:p>`)}${tc(para("100"))}</w:tr>`)],
    ])("does not count the insertion of the %s around a change, even under the number of its text", async (_name, body) => {
        const out = await resolveTrackedChange(await word(body), ["3", "4"], "accept", [["2"]]);

        expect(out.madeOnPendingIds).toEqual([]);
    });

    it("leaves alone an insertion typed right after one that holds another change", async () => {
        const bytes = await word(`<w:p>${sharedId}</w:p>`);

        expect((await resolveTrackedChange(bytes, ["2"], "reject", [["4"]])).rejectedWithIds).toEqual([]);
        expect((await resolveTrackedChange(bytes, ["4"], "accept", [["2"]])).madeOnPendingIds).toEqual([]);
    });

    it("does not take a change's place in the document for a place between the parts of an insertion elsewhere", async () => {
        // The deletion is the second change of the document; the second of the three insertions that follow one
        // another in the next paragraph is the one between two parts.
        const elsewhere = `<w:p>${ins(5, run("Uno "))}${run("dos ")}${gone(6, deletedText)}</w:p>`;
        const bytes = await word(`${elsewhere}<w:p>${ins(2, run("Alfa "))}${ins(3, run("Beta "))}${ins(2, run("Gamma"))}</w:p>`);

        expect((await resolveTrackedChange(bytes, ["6"], "accept", [["2"], ["3"], ["5"]])).madeOnPendingIds).toEqual([]);
        expect((await resolveTrackedChange(bytes, ["3"], "accept", [["2"], ["5"], ["6"]])).madeOnPendingIds).toEqual(["2"]);
    });

    it("closes only changes that have a record: of another editor's change, what was outside the insertion stays", async () => {
        const deleted = `<w:del w:id="3" ${by}><w:r><w:delText xml:space="preserve">Beta</w:delText></w:r></w:del>`;
        const out = await resolveTrackedChange(await word(`<w:p>${ins(2, `${run("Alfa ")}${deleted}`)}${ins(4, run("Gamma"))}</w:p>`), ["2"], "reject");

        expect(out.rejectedWithIds).toEqual([]);
        expect(await marksOf(out.bytes)).toEqual(["4"]);
    });

    it("compares only tracked changes: a bookmark that shares a number is not one", async () => {
        const out = await decided(`<w:p>${ins(2, `${run("Alfa ")}<w:bookmarkStart w:id="3" w:name="marca"/><w:bookmarkEnd w:id="3"/>`)}${run(" y ")}${ins(3, run("Beta"))}</w:p>`);

        expect(out.rejectedWithIds).toEqual([]);
    });
});


describe("a file with thousands of insertions interleaved", () => {
    const PARTS = 8000;
    const ids = Array.from({ length: PARTS / 2 }, (_, i) => String(i + 2));
    const body = `<w:p>${[...ids, ...ids].map((id) => `<w:ins w:id="${id}">${run("a")}</w:ins>`).join("")}</w:p>`;

    // In process, so the time is the engine's alone. A search that pairs every insertion with every one
    // between its parts takes several seconds here.
    it.each([
        ["reject", ids.length - 1],
        ["accept", 0],
    ] as const)("is decided in time on a %s", async (mode, taken) => {
        const bytes = await word(body);
        const others = ids.slice(1).map((id) => [id]);
        const start = performance.now();

        const out = await resolveInProcess(bytes, [ids[0]], mode, others);

        expect(performance.now() - start).toBeLessThan(2000);
        expect((mode === "reject" ? out.rejectedWithIds : out.madeOnPendingIds)!.length).toBe(taken);
    });
});
