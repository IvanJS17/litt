// Tracked table rows through the isolated docxEdit op, on synthetic Word files: what deciding a row
// touches, and what the resolver leaves behind. The connected tools' side of the same rows is in
// __tests__/integration/mcp.tools.routes.test.ts.

import JSZip from "jszip";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEngine } from "../docxCompare";
import { applyTrackedEdits, readParagraphsBytes, resolveTrackedChange } from "../docxEditClient";
import type { RowEditInput } from "../docxEditInput";
import { finishInsertedParagraphs } from "../docxParagraphEdits";
import { createParser, elChildren, elName, type XNode } from "../docxTrackedChanges";
import { validateDocxPackage } from "../docxpackagevalidation";
import { stopExtractionProcess } from "../extraction/isolated";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

const para = (text: string, after = "") => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r>${after}</w:p>`;
const tc = (inner: string) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${inner}</w:tc>`;
const tr = (...cells: string[]) => `<w:tr>${cells.map(tc).join("")}</w:tr>`;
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

async function rows(bytes: Buffer, edits: RowEditInput[]) {
    const done = await applyTrackedEdits(bytes, [], { author: "Ana Prueba", rows: edits });
    return { ...done, ids: done.rows.map((r) => (r.insId ?? r.delId)!) };
}

/** The paragraphs in the three views: what LiTT reads of the file. */
const views = (bytes: Buffer) =>
    Promise.all(
        (["marked", "final", "original"] as const).map(async (view) =>
            (await readParagraphsBytes(bytes, { view, maxChars: 4000 }))!.paragraphs.map((p) => p.text),
        ),
    );

/** How many elements named `name` the body has, at any depth. */
async function countOf(bytes: Buffer, name: string): Promise<number> {
    const xml = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
    const visit = (node: XNode): number => (elName(node) === name ? 1 : 0) + elChildren(node).reduce((sum, child) => sum + visit(child), 0);
    return (createParser().parse(xml) as XNode[]).reduce((sum, node) => sum + visit(node), 0);
}

describe("table row edits: deciding a row decides only what is its own", () => {
    it("leaves another person's pending insertion and deletion inside a row as they were when its deletion is rejected", async () => {
        const theirs =
            '<w:ins w:id="7" w:author="Parte B" w:date="2026-01-01T00:00:00Z"><w:r><w:t xml:space="preserve"> más IVA</w:t></w:r></w:ins>' +
            '<w:del w:id="8" w:author="Parte B" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve"> netos</w:delText></w:r></w:del>';
        const base = await word(para("Antes.") + tbl(tr(para("Concepto"), para("Monto")), tr(para("Anticipo"), para("100", theirs))));
        const done = await rows(base, [{ op: "delete", paragraph: 4 }]);
        expect(done.rowErrors).toEqual([]);

        const out = await resolveTrackedChange(done.bytes, done.ids, "reject");

        expect(await views(out.bytes)).toEqual(await views(base));
        expect([await countOf(out.bytes, "w:ins"), await countOf(out.bytes, "w:del")]).toEqual([1, 1]);
    });

    it("removes a table whose rows all leave with the decisions, and the file still opens", async () => {
        const base = await word(para("Antes.") + tbl(tr(para("Concepto"), para("Monto")), tr(para("Anticipo"), para("100"))) + para("Después."));
        const added = await rows(base, [{ op: "insert_after", paragraph: 4, cells: ["Total"] }]);
        // Paragraphs 2 to 5 are the rows the file had: the pending inserted row lets both be deleted.
        const removed = await rows(added.bytes, [{ op: "delete", paragraph: 2 }, { op: "delete", paragraph: 4 }]);
        expect(removed.rowErrors).toEqual([]);

        const accepted = await resolveTrackedChange(removed.bytes, removed.ids, "accept", [added.ids]);
        const out = await resolveTrackedChange(accepted.bytes, added.ids, "reject");

        expect(await countOf(out.bytes, "w:tbl")).toBe(0);
        expect((await views(out.bytes))[0]).toEqual(["Antes.", "Después."]);
        const { openDocxSession } = await loadEngine();
        const session = openDocxSession(new Uint8Array(out.bytes));
        try {
            expect(session.listRevisions()).toEqual([]);
        } finally {
            session.close();
        }
        expect(await validateDocxPackage(new Uint8Array(out.bytes).buffer as ArrayBuffer)).toBeTruthy();
    });

    it("leaves an empty paragraph where the table that goes was all a cell or the body held", async () => {
        const mark = '<w:trPr><w:ins w:id="5" w:author="Ana Prueba" w:date="2026-01-01T00:00:00Z"/></w:trPr>';
        const proposed = tbl(`<w:tr>${mark}${tc(para("Total"))}${tc(para("300"))}</w:tr>`);
        const blocksOf = async (bytes: Buffer, parent: string) => {
            const xml = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
            const all = (node: XNode): XNode[] => [node, ...elChildren(node).flatMap(all)];
            return (createParser().parse(xml) as XNode[]).flatMap(all)
                .filter((node) => elName(node) === parent)
                .map((node) => elChildren(node).map(elName));
        };

        const inCell = await resolveTrackedChange(await word(tbl(`<w:tr>${tc(proposed)}${tc(para("x"))}</w:tr>`) + para("Después.")), ["5"], "reject");
        const inBody = await resolveTrackedChange(await word(proposed), ["5"], "reject");

        expect((await blocksOf(inCell.bytes, "w:tc"))[0]).toEqual(["w:tcPr", "w:p"]);
        expect(await blocksOf(inBody.bytes, "w:body")).toEqual([["w:p", "w:sectPr"]]);
    });

    it("gives as a row's ids, to find it in the editor, none of another person's marks inside it", async () => {
        const theirs =
            '<w:ins w:id="7" w:author="Parte B" w:date="2026-01-01T00:00:00Z"><w:r><w:t xml:space="preserve"> más IVA</w:t></w:r></w:ins>' +
            '<w:del w:id="8" w:author="Parte B" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve"> netos</w:delText></w:r></w:del>';
        const base = await word(para("Antes.") + tbl(tr(para("Concepto"), para("Monto")), tr(para("Anticipo"), para("100", theirs))));

        const done = await rows(base, [{ op: "delete", paragraph: 4 }]);

        const ids = done.rows[0].wIds!;
        expect(ids).toContain(done.rows[0].delId);
        expect(ids.filter((one) => one === "7" || one === "8")).toEqual([]);
    });

    it("leaves the pending deletion of a row inside it whole when the deletion of the outer row is rejected", async () => {
        const inner = tbl(tr(para("dentro 1"), para("dentro 2")), tr(para("dentro 3"), para("dentro 4")));
        const base = await word(tbl(tr(para("Concepto"), para("Monto")), tr(para("fuera") + inner + para(""), para("y"))));
        const first = await rows(base, [{ op: "delete", paragraph: 4 }]);
        const second = await rows(first.bytes, [{ op: "delete", paragraph: 3 }]);
        expect([first.rowErrors, second.rowErrors]).toEqual([[], []]);

        const out = await resolveTrackedChange(second.bytes, second.ids, "reject", [first.ids]);

        expect(await views(out.bytes)).toEqual(await views(first.bytes));
    });

    it("gives text to the new cell above the row where a vertical merge starts, and to none that would continue a merge", async () => {
        const merged = (merge: string, first: string, second: string) =>
            `<w:tr><w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/>${merge}</w:tcPr>${para(first)}</w:tc>${tc(para(second))}</w:tr>`;
        const base = await word(para("Antes.") + tbl(merged('<w:vMerge w:val="restart"/>', "Concepto", "1"), merged("<w:vMerge/>", "", "2"), merged("<w:vMerge/>", "", "3")));

        // Paragraphs 2, 5 and 7 are in the first, second and last row of the merged block.
        const done = await rows(base, [
            { op: "insert_after", paragraph: 2, cells: ["oculto"] },
            { op: "insert_before", paragraph: 5, cells: ["oculto"] },
            { op: "insert_after", paragraph: 7, cells: ["oculto"] },
            { op: "insert_before", paragraph: 2, cells: ["Anticipo", "4"] },
        ]);

        expect(done.rowErrors.map((e) => e.index)).toEqual([0, 1, 2]);
        expect((await views(done.bytes))[0].slice(0, 4)).toEqual(["Antes.", "{++Anticipo++}", "{++4++}", "Concepto"]);
    });

    it("does not complete a new row's text in a cell that continues a vertical merge, should one get that far", async () => {
        const by = 'w:author="Ana Prueba"';
        const job = { token: "celda por completar", text: "Anticipo", source: undefined };
        const written = (merge: string) =>
            word(tbl(`<w:tr><w:tc><w:tcPr>${merge}</w:tcPr><w:p><w:pPr><w:rPr><w:ins w:id="1" ${by}/></w:rPr></w:pPr><w:ins w:id="2" ${by}><w:r><w:t>${job.token}</w:t></w:r></w:ins></w:p></w:tc></w:tr>`));

        expect((await finishInsertedParagraphs(await written("<w:vMerge/>"), [job])).failed).toEqual([job.token]);
        expect((await finishInsertedParagraphs(await written('<w:vMerge w:val="restart"/>'), [job])).failed).toEqual([]);
    });

    it("does not delete a row inside which the same call inserted one", async () => {
        const inner = tbl(tr(para("dentro 1"), para("dentro 2")));
        const base = await word(tbl(tr(para("Concepto"), para("Monto")), tr(para("fuera") + inner + para(""), para("y"))));

        const done = await rows(base, [{ op: "insert_after", paragraph: 4, cells: ["nueva"] }, { op: "delete", paragraph: 3 }]);

        expect(done.rowErrors).toEqual([{ index: 1, reason: expect.stringContaining("The row holds a pending insertion by the same author") }]);
    });
});
