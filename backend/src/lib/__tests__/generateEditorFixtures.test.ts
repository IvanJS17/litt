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
import { AlignmentType, Document, Packer, Paragraph, TextRun } from "docx";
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

const xml = async (bytes: Buffer) => (await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string"));

const KINDS: Record<string, () => Promise<Buffer>> = {
  "substitution.docx": async () =>
    (await applyTrackedEdits(await base(), [{ find: "$8,000.00", replace: "$9,500.00", context_before: "renta mensual de ", context_after: "." }], { author: "LiTT" })).bytes,
  "font.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "LiTT", formats: [{ paragraph: "Segunda. El arrendador", font_family: "Calibri", font_size_pts: 14 }] })).bytes,
  "emphasis.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "LiTT", formats: [{ paragraph: "Tercera. Las partes", find: "tribunales", bold: true, italic: true }] })).bytes,
  "like.docx": async () =>
    (await applyTrackedEdits(await base(), [], { author: "LiTT", formats: [{ paragraph: "Segunda. El arrendador", like: "Primera. El arrendatario" }] })).bytes,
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
    expect(n(await read("clean.docx"), /<w:ins[\s>]|<w:del[\s>]|<w:rPrChange[\s>]|<w:pPrChange[\s>]/g)).toBe(0);
  });
});
