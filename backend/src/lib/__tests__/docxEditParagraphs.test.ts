// Inserting and deleting whole paragraphs through the isolated docxEdit op, on synthetic
// numbered contracts (invented parties). What the op saves must carry real tracked changes
// (w:ins / w:del on the content AND the paragraph mark), the numbering of the neighbour, and
// resolve (accept / reject) the way Word does. The web-editor side of the same cases is in
// DocxView.savedMatchesEditor.test.tsx.

import JSZip from "jszip";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTrackedEdits, readParagraphsBytes, resolveTrackedChange } from "../docxEditClient";
import { MAX_PARAGRAPH_EDITS, validateParagraphEdit, type ParagraphEditInput } from "../docxEditInput";
import { extractDocxBodyText, extractTrackedChangeIds } from "../docxTrackedChanges";
import { stopExtractionProcess } from "../extraction/isolated";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

import { numberedContract } from "./docxNumberedContract";

const body = async (bytes: Uint8Array | Buffer) => (await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string"));
const count = (xml: string, re: RegExp) => xml.match(re)?.length ?? 0;
const paragraphsOf = (xml: string) => xml.split("<w:p>").slice(1).concat([]).map((p) => p);
const withText = (xml: string, text: string) => xml.split(/<w:p[ >]/).find((p) => p.includes(text)) ?? "";

describe("paragraph edits: validation", () => {
    const refused = (raw: unknown) => { const r = validateParagraphEdit(raw); return r.ok ? null : r.reason; };
    it("accepts the three shapes", () => {
        expect(validateParagraphEdit({ op: "insert_after", anchor: "Dos beta", text: "Nueva." }).ok).toBe(true);
        expect(validateParagraphEdit({ op: "insert_before", anchor: "Dos beta", text: "Nueva.", like: "Uno alfa", reason: "x" }).ok).toBe(true);
        expect(validateParagraphEdit({ op: "delete", paragraph: "Dos beta" }).ok).toBe(true);
    });
    it("rejects unknown fields and says which are known", () => {
        expect(refused({ op: "insert_after", anchor: "a", text: "b", position: "x" })).toMatch(/Unsupported field.*position.*Supported: op, anchor, text, like, reason/);
        expect(refused({ op: "delete", paragraph: "a", text: "b" })).toMatch(/Unsupported field.*text/);
    });
    it("rejects a bad op, missing anchor, empty or multi-line text, huge text", () => {
        expect(refused({ op: "move", anchor: "a" })).toMatch(/op must be/);
        expect(refused({ op: "insert_after", text: "b" })).toMatch(/anchor must be/);
        expect(refused({ op: "insert_after", anchor: "a", text: "  " })).toMatch(/text must be/);
        expect(refused({ op: "insert_after", anchor: "a", text: "uno\ndos" })).toMatch(/ONE paragraph/);
        expect(refused({ op: "insert_after", anchor: "a", text: "x".repeat(5001) })).toMatch(/too long/);
        expect(refused({ op: "delete" })).toMatch(/paragraph must be/);
        expect(refused("x")).toMatch(/must be an object/);
    });
    it("has a cap per call", () => expect(MAX_PARAGRAPH_EDITS).toBe(50));
});

describe("paragraph edits: every revision id of the change is reported", () => {
    it("an inserted paragraph reports its mark and its words, an erased one the same, and each id is in the file", async () => {
        const done = await applyTrackedEdits(await numberedContract(), [], {
            author: "LiTT",
            paragraphs: [
                { op: "insert_after", anchor: "Dos beta", text: "Cuatro delta." },
                { op: "delete", paragraph: "Uno alfa" },
            ],
        });
        expect(done.paragraphErrors).toEqual([]);
        const xml = await body(done.bytes);
        const [inserted, erased] = done.paragraphs;
        for (const change of [inserted, erased]) {
            const mark = change.insId ?? change.delId!;
            expect(change.wIds).toBeDefined();
            expect(change.wIds!.length).toBeGreaterThanOrEqual(2);
            expect(change.wIds).toContain(mark);
            for (const id of change.wIds!) expect(xml).toContain(`w:id="${id}"`);
        }
        // The words' id is not the mark's: a card that knew only the mark could not find them.
        expect(new Set(inserted.wIds).size).toBe(inserted.wIds!.length);
    });
});

describe("paragraph edits: the ids a change is looked for in the editor by", () => {
    it("are those of its own marks: another person's pending insertion inside a deleted paragraph is not one of them", async () => {
        const first = await applyTrackedEdits(await numberedContract(), [{ find: "Tres gamma", replace: "Tres gamma nueva", context_before: "", context_after: "" }], { author: "Parte B" });
        const theirs = first.changes[0].insId!;

        const done = await applyTrackedEdits(first.bytes, [], { author: "Ana Prueba", paragraphs: [{ op: "delete", paragraph: "Tres gamma" }] });

        const [erased] = done.paragraphs;
        expect(erased.wIds).toContain(erased.delId);
        expect(erased.wIds!.length).toBeGreaterThanOrEqual(2);
        expect(erased.wIds).not.toContain(theirs);
    });
});

describe("paragraph edits: insert", () => {
    it("inserts after a numbered clause as a tracked change that keeps numbering, style and run format; the text is literal", async () => {
        const literal = "Cuatro delta. Pagará *10%* y _más_ [x](y) <b>& `z`";
        const done = await applyTrackedEdits(await numberedContract(), [], { author: "LiTT", paragraphs: [{ op: "insert_after", anchor: "Dos beta", text: literal }] });
        expect(done.paragraphErrors).toEqual([]);
        expect(done.paragraphs).toHaveLength(1);
        const xml = await body(done.bytes);
        const mine = withText(xml, "Cuatro delta");
        expect(mine).toMatch(/<w:numPr><w:ilvl w:val="0"(\s*\/>|><\/w:ilvl>)<w:numId w:val="\d+"(\s*\/>|><\/w:numId>)<\/w:numPr>/);
        expect(mine).toContain("ListParagraph");
        expect(mine).toContain('w:author="LiTT"');
        expect(count(mine, /<w:ins[ >]/g)).toBe(2); // the content and the paragraph mark
        expect(mine).toContain("Arial"); // the run format of the neighbour
        expect(mine).toContain(literal.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
        expect(xml).not.toContain("LITTPARA");
        // the numId is the neighbour's
        const numId = (s: string) => /<w:numId w:val="(\d+)"/.exec(s)?.[1];
        expect(numId(mine)).toBe(numId(withText(xml, "Dos beta")));
        expect(done.paragraphs[0].insId).toMatch(/^\d+$/);
    });
    it("keeps the level of a sub-item, and `like` takes numbering from another paragraph", async () => {
        const sub = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "insert_after", anchor: "Sub alfa", text: "Sub beta nueva." }] });
        expect(withText(await body(sub.bytes), "Sub beta nueva")).toMatch(/<w:ilvl w:val="1"/);
        const like = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "insert_after", anchor: "Leído el contrato", text: "Cuatro delta.", like: "Tres gamma" }] });
        const xml = await body(like.bytes);
        expect(withText(xml, "Cuatro delta")).toMatch(/<w:numPr>/);
        expect(xml.indexOf("Cuatro delta")).toBeGreaterThan(xml.indexOf("Leído el contrato"));
    });
    it("inserts before, and a plain paragraph next to a plain one stays plain with its layout", async () => {
        const before = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "insert_before", anchor: "Uno alfa", text: "Cero preliminar." }] });
        const xml = await body(before.bytes);
        expect(xml.indexOf("Cero preliminar")).toBeLessThan(xml.indexOf("Uno alfa"));
        expect(xml.indexOf("Cero preliminar")).toBeGreaterThan(xml.indexOf("CONTRATO"));
        const plain = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "insert_after", anchor: "CONTRATO DE ARRENDAMIENTO", text: "Entre las partes." }] });
        const mine = withText(await body(plain.bytes), "Entre las partes");
        expect(mine).not.toContain("<w:numPr>");
        expect(mine).toMatch(/<w:jc w:val="center"/); // alignment of its neighbour
    });
    it("refuses an anchor that is not found or ambiguous, with a reason; writes nothing for it", async () => {
        const bytes = await numberedContract();
        const done = await applyTrackedEdits(bytes, [], { paragraphs: [
            { op: "insert_after", anchor: "no existe", text: "x" },
            { op: "insert_after", anchor: "a", text: "x" },
            { op: "insert_after", anchor: "Uno alfa", text: "y", like: "tampoco" },
        ] });
        expect(done.paragraphs).toEqual([]);
        expect(done.paragraphErrors.map((e) => e.index)).toEqual([0, 1, 2]);
        expect(done.paragraphErrors[0].reason).toMatch(/not found/);
        expect(done.paragraphErrors[1].reason).toMatch(/ambiguous/);
        expect(done.paragraphErrors[2].reason).toMatch(/not found/);
        expect(Buffer.compare(done.bytes, bytes)).toBe(0);
    });
    it("accept keeps it as plain numbered content; reject removes the paragraph entirely", async () => {
        const done = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "insert_after", anchor: "Dos beta", text: "Cuatro delta nueva." }] });
        const id = done.paragraphs[0].insId!;
        const accepted = await body((await resolveTrackedChange(done.bytes, [id], "accept")).bytes);
        expect(count(accepted, /<w:ins[ >]/g)).toBe(0);
        expect(withText(accepted, "Cuatro delta nueva")).toMatch(/<w:numPr>/);
        const rejected = await resolveTrackedChange(done.bytes, [id], "reject");
        expect(rejected.found).toBe(true);
        const rx = await body(rejected.bytes);
        expect(rx).not.toContain("Cuatro delta nueva");
        expect(count(rx, /<w:ins[ >]/g)).toBe(0);
        expect(count(rx, /<w:p[ >]/g)).toBe(6);
    });
});

describe("paragraph edits: delete", () => {
    it("deletes as w:del on the content and on the paragraph mark, keeping its numbering", async () => {
        const done = await applyTrackedEdits(await numberedContract(), [], { author: "LiTT", paragraphs: [{ op: "delete", paragraph: "Tres gamma" }] });
        expect(done.paragraphErrors).toEqual([]);
        const mine = (await body(done.bytes)).split(/<w:p[ >]/).find((p) => p.includes("Tres gamma"))!;
        expect(count(mine, /<w:del[ >]/g)).toBe(2);
        expect(mine).toContain("<w:delText");
        expect(mine).toMatch(/<w:numPr>/);
        expect(mine).toContain('w:author="LiTT"');
        expect(done.paragraphs[0]).toMatchObject({ op: "delete", deletedText: expect.stringContaining("Tres gamma") });
        expect(done.paragraphs[0].delId).toMatch(/^\d+$/);
        // the accepted view (what the editor shows once accepted) has no such clause
        expect(await extractDocxBodyText(done.bytes)).not.toContain("Tres gamma");
    });
    it("accept removes the paragraph entirely; reject brings it back clean", async () => {
        const done = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "delete", paragraph: "Dos beta" }] });
        const id = done.paragraphs[0].delId!;
        const accepted = await body((await resolveTrackedChange(done.bytes, [id], "accept")).bytes);
        expect(accepted).not.toContain("Dos beta");
        expect(count(accepted, /<w:del[ >]/g)).toBe(0);
        expect(count(accepted, /<w:p[ >]/g)).toBe(5);
        const rejected = await body((await resolveTrackedChange(done.bytes, [id], "reject")).bytes);
        expect(rejected).toContain("Dos beta");
        expect(rejected).not.toContain("delText");
        expect(count(rejected, /<w:del[ >]/g)).toBe(0);
        expect(count(rejected, /<w:p[ >]/g)).toBe(6);
    });
    it("refuses a paragraph that is not found or ambiguous", async () => {
        const done = await applyTrackedEdits(await numberedContract(), [], { paragraphs: [{ op: "delete", paragraph: "no existe" }, { op: "delete", paragraph: "alfa" }] });
        expect(done.paragraphs).toEqual([]);
        expect(done.paragraphErrors[0].reason).toMatch(/not found/);
        expect(done.paragraphErrors[1].reason).toMatch(/ambiguous/);
    });
    it("one call can insert and delete together", async () => {
        const ops: ParagraphEditInput[] = [{ op: "delete", paragraph: "Tres gamma" }, { op: "insert_after", anchor: "Dos beta", text: "Nueva entre dos y tres." }];
        const done = await applyTrackedEdits(await numberedContract(), [], { paragraphs: ops });
        expect(done.paragraphs).toHaveLength(2);
        const xml = await body(done.bytes);
        expect(xml).toContain("Nueva entre dos y tres");
        expect(count(xml, /<w:ins[ >]/g)).toBe(2);
        expect(count(xml, /<w:del[ >]/g)).toBe(2);
        void paragraphsOf;
    });
});

describe("paragraph edits: deciding a paragraph decides only what is its own", () => {
    const view = async (bytes: Buffer, which: "final" | "marked") =>
        (await readParagraphsBytes(bytes, { view: which, maxChars: 4000 }))!.paragraphs.map((p) => p.text);

    it("leaves no mark when an inserted paragraph is accepted together with the substitution inside it", async () => {
        const inserted = await applyTrackedEdits(await numberedContract(), [], {
            author: "Ana Prueba",
            paragraphs: [{ op: "insert_after", anchor: "Dos beta", text: "El anticipo es de 300 pesos." }],
        });
        const substituted = await applyTrackedEdits(inserted.bytes, [{ find: "300", replace: "350", context_before: "de ", context_after: " pesos" }], { author: "Ana Prueba" });
        const [change] = substituted.changes;

        const done = await resolveTrackedChange(substituted.bytes, [inserted.paragraphs[0].insId!, change.delId!, change.insId!], "accept");

        expect(await view(done.bytes, "marked")).toEqual(await view(done.bytes, "final"));
        expect(await view(done.bytes, "final")).toContain("El anticipo es de 350 pesos.");
        expect(await extractTrackedChangeIds(done.bytes)).toEqual([]);
    });

    it("leaves another person's pending insertion and deletion as they were when a deletion of their paragraph is rejected", async () => {
        const by = 'w:author="Parte B" w:date="2026-01-01T00:00:00Z"';
        const run = (tag: "t" | "delText", text: string) => `<w:r><w:${tag} xml:space="preserve">${text}</w:${tag}></w:r>`;
        const zip = await JSZip.loadAsync(await numberedContract());
        const xml = await zip.file("word/document.xml")!.async("string");
        const theirs = `<w:p>${run("t", "El anticipo es de 100 pesos")}<w:del w:id="7" ${by}>${run("delText", " más IVA")}</w:del><w:ins w:id="8" ${by}>${run("t", " al contado")}</w:ins>${run("t", ".")}</w:p>`;
        zip.file("word/document.xml", xml.replace("<w:body>", `<w:body>${theirs}`));
        const base = await zip.generateAsync({ type: "nodebuffer" });
        const removed = await applyTrackedEdits(base, [], { author: "Ana Prueba", paragraphs: [{ op: "delete", paragraph: "El anticipo es de 100 pesos" }] });
        expect(removed.paragraphErrors).toEqual([]);

        const done = await resolveTrackedChange(removed.bytes, [removed.paragraphs[0].delId!], "reject");

        expect(await view(done.bytes, "marked")).toEqual(await view(base, "marked"));
        expect(await extractTrackedChangeIds(done.bytes)).toEqual(await extractTrackedChangeIds(base));
    });
});
