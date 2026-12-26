// The text around a change, read from the file by the change's marks, through the
// isolated docxEdit op. The documents are synthetic (invented text).

import { Document, Packer, Paragraph, TextRun } from "docx";
import JSZip from "jszip";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTrackedEdits, readAroundBytes, type EditInput } from "../docxEditClient";
import { stopExtractionProcess } from "../extraction/isolated";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

const wordFile = (...paragraphs: string[]) =>
    Packer.toBuffer(new Document({ sections: [{ children: paragraphs.map((text) => new Paragraph({ children: [new TextRun(text)] })) }] }));

const edit = (find: string, replace: string, before = "", after = "", over: Partial<EditInput> = {}): EditInput => ({ find, replace, context_before: before, context_after: after, ...over });

/** A Word file whose body is one paragraph with this content, written by hand. */
async function fileOfParagraph(content: string) {
    const zip = await JSZip.loadAsync(await wordFile("x"));
    zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${content}</w:p></w:body></w:document>`);
    return zip.generateAsync({ type: "nodebuffer" });
}

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;

/** The file with the edits as tracked changes, and the marks of each change. */
async function propose(source: Buffer, edits: EditInput[]) {
    const done = await applyTrackedEdits(source, edits);
    expect(done.errors).toEqual([]);
    return { bytes: done.bytes, marks: done.changes.map((c) => [c.delId, c.insId].filter((id): id is string => !!id)), changes: done.changes };
}

describe("the text around a change, read from the file", () => {
    it("is the paragraph's own when the change was proposed with other words around it", async () => {
        const { bytes, marks, changes } = await propose(await wordFile("El anticipo es de 300 pesos al firmar."), [edit("300", "500", "El anticipo es de ", " dolares al entregar.")]);
        expect(changes[0].contextAfter).toBe(" dolares al entregar.");

        expect(await readAroundBytes(bytes, marks, 160)).toEqual([{ before: "El anticipo es de ", after: " pesos al firmar." }]);
    });

    it("is each change's own paragraph when the same words change in three", async () => {
        const source = await wordFile("Alfa paga 300 pesos en enero.", "Beta paga 300 pesos en febrero.", "Gama paga 300 pesos en marzo.");
        const { bytes, marks } = await propose(source, [edit("300", "500", "paga ", " pesos", { occurrence: "all" })]);

        expect(await readAroundBytes(bytes, marks, 160)).toEqual([
            { before: "Alfa paga ", after: " pesos en enero." },
            { before: "Beta paga ", after: " pesos en febrero." },
            { before: "Gama paga ", after: " pesos en marzo." },
        ]);
    });

    it("is read around a change that only deletes and one that only inserts", async () => {
        const source = await wordFile("El pago será total y anticipado.", "La entrega será en la oficina.");
        const { bytes, marks } = await propose(source, [edit("total y ", "", "será ", "anticipado"), edit("", "principal ", "en la ", "oficina")]);
        expect(marks.map((ids) => ids.length)).toEqual([1, 1]);

        expect(await readAroundBytes(bytes, marks, 160)).toEqual([
            { before: "El pago será ", after: "anticipado." },
            { before: "La entrega será en la ", after: "oficina." },
        ]);
    });

    it("shows what another pending change inserts and not what it deletes", async () => {
        const source = await wordFile("Alfa paga 300 pesos cada lunes a Beta.");
        const { bytes, marks } = await propose(source, [edit("300", "500", "paga ", " pesos"), edit("lunes", "viernes", "cada ", " a Beta")]);

        expect(await readAroundBytes(bytes, marks, 160)).toEqual([
            { before: "Alfa paga ", after: " pesos cada viernes a Beta." },
            { before: "Alfa paga 500 pesos cada ", after: " a Beta." },
        ]);
    });

    it("answers for a change made on the words of a pending insertion, without repeating its own text", async () => {
        const first = await propose(await wordFile("El plazo vence pronto."), [edit("", " en quince días hábiles", "vence pronto", ".")]);
        const second = await propose(first.bytes, [edit("quince", "diez", "en ", " días")]);

        const [outer, inner] = await readAroundBytes(second.bytes, [first.marks[0], second.marks[0]], 160);

        expect(inner).toEqual({ before: "El plazo vence pronto en ", after: " días hábiles." });
        expect(outer).toEqual({ before: "El plazo vence pronto", after: "." });
    });

    it("is null for marks that are not in the file", async () => {
        const { bytes, marks } = await propose(await wordFile("El anticipo es de 300 pesos."), [edit("300", "500", "es de ", " pesos")]);

        expect(await readAroundBytes(bytes, [["900001", "900002"], marks[0], []], 160)).toEqual([null, { before: "El anticipo es de ", after: " pesos." }, null]);
    });

    it("cuts each side at the end away from the change, on whole characters, and says so", async () => {
        const before = `${"a".repeat(30)}😀 el anticipo es de `;
        const after = ` pesos 😀${"b".repeat(30)}`;
        const { bytes, marks } = await propose(await wordFile(`${before}300${after}`), [edit("300", "500", "es de ", " pesos")]);
        const points = (text: string) => Array.from(text);

        const [around] = await readAroundBytes(bytes, marks, 20);

        expect(around).toEqual({ before: `…${points(before).slice(-19).join("")}`, after: `${points(after).slice(0, 19).join("")}…` });
    });

    it("keeps a tab and a line break of the paragraph between the words they separate", async () => {
        const bytes = await fileOfParagraph(
            `${run("Primera.")}<w:r><w:tab/></w:r>${run("Objeto del ")}` +
                `<w:del w:id="7" w:author="x"><w:r><w:delText>contrato</w:delText></w:r></w:del><w:ins w:id="8" w:author="x">${run("convenio")}</w:ins>` +
                `${run(".")}<w:r><w:br/></w:r>${run("Alfa y Beta.")}`,
        );

        expect(await readAroundBytes(bytes, [["7", "8"]], 160)).toEqual([{ before: "Primera.\tObjeto del ", after: ".\nAlfa y Beta." }]);
    });

    it("reads a paragraph of 8 000 pieces for 50 changes in time", async () => {
        const pieces = Array.from({ length: 8000 }, (_, i) => (i % 160 === 80 ? `<w:ins w:id="${i}" w:author="x">${run("N ")}</w:ins>` : run("p ")));
        const bytes = await fileOfParagraph(pieces.join(""));
        const marks = Array.from({ length: 50 }, (_, i) => [String(i * 160 + 80)]);

        const started = performance.now();
        const around = await readAroundBytes(bytes, marks, 160);

        expect(performance.now() - started).toBeLessThan(15_000);
        expect(around.every((sides) => sides !== null && sides.before.length <= 160 && sides.after.length <= 160)).toBe(true);
    }, 30_000);
});
