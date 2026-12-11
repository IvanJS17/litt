// Makes the small synthetic Word files the FRONTEND editor test opens
// (frontend/src/app/components/shared/views/__fixtures__/docxEdit). Each one is
// the output of the real docxEdit op, run in the isolated parser process, for one
// kind of change. Nothing here is a real document.
//
// Regenerate (from backend/):
//   GENERATE_EDITOR_FIXTURES=1 npx vitest run src/lib/__tests__/generateEditorFixtures.test.ts
// Without the variable this file only checks that the committed fixtures carry
// the markup each kind is meant to have.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { AlignmentType, Document, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTrackedEdits, cleanCopyBytes } from "../docxEditClient";
import { stopExtractionProcess } from "../extraction/isolated";

const DIR = path.resolve(__dirname, "../../../../frontend/src/app/components/shared/views/__fixtures__/docxEdit");
const GENERATE = process.env.GENERATE_EDITOR_FIXTURES === "1";

export const CLAUSE_A = "Primera. El arrendatario pagará la renta mensual de $8,000.00.";
export const CLAUSE_B = "Segunda. El arrendador entregará el inmueble en buen estado.";
export const CLAUSE_C = "Tercera. Las partes se someten a los tribunales de Monterrey.";

/** A is the model: Arial 12 bold, centered, 1.5 line spacing. B and C are plain. */
const base = () =>
  Packer.toBuffer(
    new Document({
      sections: [
        {
          children: [
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 360 }, children: [new TextRun({ text: CLAUSE_A, font: "Arial", size: 24, bold: true })] }),
            new Paragraph({ children: [new TextRun(CLAUSE_B)] }),
            new Paragraph({ children: [new TextRun(CLAUSE_C)] }),
          ],
        },
      ],
    }),
  );

export const N_TITLE = "CONTRATO DE ARRENDAMIENTO";
export const N1 = "Uno. El arrendatario pagará la renta mensual.";
export const N1A = "Sub uno. El pago se hará por transferencia.";
export const N2 = "Dos. El arrendador entregará el inmueble.";
export const N3 = "Tres. Las partes se someten a Monterrey.";
export const N_CLOSING = "Leído el contrato, lo firman las partes.";
export const NEW_CLAUSE = "Nueva. El arrendatario conservará el inmueble limpio.";

/** A title, three automatically numbered clauses (1., 2., 3.; a sub-item (a) under the first) and a plain closing paragraph. */
const numberedBase = () =>
  Packer.toBuffer(
    new Document({
      numbering: { config: [{ reference: "c", levels: [
        { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT },
        { level: 1, format: LevelFormat.LOWER_LETTER, text: "(%2)", alignment: AlignmentType.LEFT },
      ] }] },
      sections: [{ children: [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun(N_TITLE)] }),
        new Paragraph({ numbering: { reference: "c", level: 0 }, children: [new TextRun({ text: N1, font: "Arial", size: 22 })] }),
        new Paragraph({ numbering: { reference: "c", level: 1 }, children: [new TextRun({ text: N1A, font: "Arial", size: 22 })] }),
        new Paragraph({ numbering: { reference: "c", level: 0 }, children: [new TextRun({ text: N2, font: "Arial", size: 22 })] }),
        new Paragraph({ numbering: { reference: "c", level: 0 }, children: [new TextRun({ text: N3, font: "Arial", size: 22 })] }),
        new Paragraph({ spacing: { after: 240 }, children: [new TextRun(N_CLOSING)] }),
      ] }],
    }),
  );

const xmlPart = async (bytes: Buffer, name: string) => (await (await JSZip.loadAsync(bytes)).file(name)!.async("string"));
const xml = (bytes: Buffer) => xmlPart(bytes, "word/document.xml");

const KINDS: Record<string, () => Promise<Buffer>> = {
  "substitution.docx": async () =>
    (await applyTrackedEdits(await base(), [{ find: "$8,000.00", replace: "$9,500.00", context_before: "renta mensual de ", context_after: "." }], { author: "LiTT" })).bytes,
  "font.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "LiTT", formats: [{ paragraph: "Segunda. El arrendador", font_family: "Calibri", font_size_pts: 14 }] })).bytes,
  "emphasis.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "LiTT", formats: [{ paragraph: "Tercera. Las partes", find: "tribunales", bold: true, italic: true }] })).bytes,
  "like.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "LiTT", formats: [{ paragraph: "Segunda. El arrendador", like: "Primera. El arrendatario" }] })).bytes,
  // Whole paragraphs (stage 2): the editor must show the same numbers Word computes.
  "insert-numbered.docx": async () =>
    (await applyTrackedEdits(await numberedBase(), [], { author: "LiTT", paragraphs: [{ op: "insert_after", anchor: "Dos. El arrendador", text: NEW_CLAUSE }] })).bytes,
  "insert-sub.docx": async () =>
    (await applyTrackedEdits(await numberedBase(), [], { author: "LiTT", paragraphs: [{ op: "insert_after", anchor: "Sub uno.", text: "Otra. Con recibo." }] })).bytes,
  "insert-plain.docx": async () =>
    (await applyTrackedEdits(await numberedBase(), [], { author: "LiTT", paragraphs: [{ op: "insert_after", anchor: "Leído el contrato", text: "Firmado en Monterrey." }] })).bytes,
  "delete-numbered.docx": async () =>
    (await applyTrackedEdits(await numberedBase(), [], { author: "LiTT", paragraphs: [{ op: "delete", paragraph: "Dos. El arrendador" }] })).bytes,
  "delete-plain.docx": async () =>
    (await applyTrackedEdits(await numberedBase(), [], { author: "LiTT", paragraphs: [{ op: "delete", paragraph: "Leído el contrato" }] })).bytes,
  // Comments by the assistant: a native Word comment, plain text, «<person> (LiTT)».
  "comment.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "Ana Pérez", comments: [{ anchor: "tribunales de Monterrey", text: "Confirmar la jurisdicción: ¿Monterrey o Guadalajara? Ver *cláusula 9* [x](http://ejemplo.invalid)." }] })).bytes,
  "comment-numbered.docx": async () =>
    (await applyTrackedEdits(await numberedBase(), [], { author: "Ana Pérez", comments: [{ anchor: "El arrendador entregará", text: "¿Fecha de entrega?" }] })).bytes,
  "clean.docx": async () => {
    const edited = await applyTrackedEdits(
      await base(),
      [{ find: "$8,000.00", replace: "$9,500.00", context_before: "renta mensual de ", context_after: "." }],
      { author: "LiTT", formats: [{ paragraph: "Segunda. El arrendador", like: "Primera. El arrendatario" }] },
    );
    return (await cleanCopyBytes(edited.bytes, "keep")).bytes;
  },
};

describe("editor fixtures", () => {
  beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(stopExtractionProcess);

  it.runIf(GENERATE)("writes one fixture per kind of change", async () => {
    mkdirSync(DIR, { recursive: true });
    for (const [name, make] of Object.entries(KINDS)) writeFileSync(path.join(DIR, name), await make());
  }, 120_000);

  it.skipIf(GENERATE)("the committed fixtures carry the markup of their kind", async () => {
    const read = (name: string) => xml(readFileSync(path.join(DIR, name)));
    const n = (text: string, re: RegExp) => text.match(re)?.length ?? 0;
    const sub = await read("substitution.docx");
    expect([n(sub, /<w:ins[\s>]/g), n(sub, /<w:del[\s>]/g)]).toEqual([1, 1]);
    expect(n(await read("font.docx"), /<w:rPrChange[\s>]/g)).toBeGreaterThan(0);
    expect(n(await read("emphasis.docx"), /<w:rPrChange[\s>]/g)).toBe(1);
    const like = await read("like.docx");
    expect([n(like, /<w:rPrChange[\s>]/g) > 0, n(like, /<w:pPrChange[\s>]/g)]).toEqual([true, 1]);
    // a paragraph insert or delete is a mark on the content AND on the paragraph mark
    const n1 = await read("insert-numbered.docx");
    expect([n(n1, /<w:ins[\s>]/g), n(n1, /<w:numPr>/g)]).toEqual([2, 5]);
    expect(n(await read("insert-sub.docx"), /<w:ins[\s>]/g)).toBe(2);
    const p1 = await read("insert-plain.docx");
    expect([n(p1, /<w:ins[\s>]/g), n(p1, /<w:numPr>/g)]).toEqual([2, 4]);
    const d1 = await read("delete-numbered.docx");
    expect([n(d1, /<w:del[\s>]/g), n(d1, /<w:numPr>/g)]).toEqual([2, 4]);
    expect(n(await read("delete-plain.docx"), /<w:del[\s>]/g)).toBe(2);
    // a comment is a native comment, not a tracked change
    for (const name of ["comment.docx", "comment-numbered.docx"]) {
      const c = await read(name);
      expect([n(c, /<w:commentRangeStart[\s>]/g), n(c, /<w:commentReference[\s>]/g), n(c, /<w:ins[\s>]|<w:del[\s>]/g)]).toEqual([1, 1, 0]);
      expect(await xmlPart(readFileSync(path.join(DIR, name)), "word/comments.xml")).toContain('w:author="Ana Pérez (LiTT)"');
    }
    expect(n(await read("clean.docx"), /<w:ins[\s>]|<w:del[\s>]|<w:rPrChange[\s>]|<w:pPrChange[\s>]/g)).toBe(0);
  });
});
