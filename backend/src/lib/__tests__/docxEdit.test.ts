// The docxEdit op, run for real in the isolated parser process on synthetic
// contracts (invented parties and clauses). Doubles as the consistency harness:
// for each kind of change the op offers, the result must reopen with the readers
// the app uses and carry the markup the web editor reads, and a kind it cannot
// make that way is refused with a reason.
//
// Method of the harness (stated honestly): the check is made with the app's own
// readers (extractDocxBodyText, the XML of each part, docxodus reopening the
// result), NOT with a headless @docx-editor.dev/core, which is a frontend
// dependency and not installed in the backend.

import JSZip from "jszip";
import { crc32, deflateRawSync } from "node:zlib";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlignmentType, Document, Packer, Paragraph, TextRun } from "docx";
import { applyTrackedEdits, cleanCopyBytes, exportBytes, resolveTrackedChange } from "../docxEditClient";
import { validateFormatEdit, MAX_FORMAT_EDITS, type FormatEditInput } from "../docxEditInput";
import { extractDocxBodyText } from "../docxTrackedChanges";
import { loadEngine } from "../docxCompare";
import { ExtractionLimitError, stopExtractionProcess } from "../extraction/isolated";
import { buildRichDocx } from "./docxFixtures";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

const CLAUSE_A = "Primera. El arrendatario pagará la renta mensual de $8,000.00.";
const CLAUSE_B = "Segunda. El arrendador entregará el inmueble en buen estado.";
const CLAUSE_C = "Tercera. Las partes se someten a los tribunales de Monterrey.";

/** Three clauses: A in Arial 12 bold and centered, B and C plain. */
async function contract(): Promise<Buffer> {
  return Packer.toBuffer(
    new Document({
      sections: [
        {
          children: [
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [new TextRun({ text: CLAUSE_A, font: "Arial", size: 24, bold: true })] }),
            new Paragraph({ children: [new TextRun(CLAUSE_B)] }),
            new Paragraph({ children: [new TextRun(CLAUSE_C)] }),
          ],
        },
      ],
    }),
  );
}

const part = async (bytes: Uint8Array | Buffer, name = "word/document.xml") =>
  (await (await JSZip.loadAsync(bytes)).file(name)!.async("string"));
const count = (xml: string, pattern: RegExp) => xml.match(pattern)?.length ?? 0;
const sub = (find: string, replace: string): { find: string; replace: string; context_before: string; context_after: string } =>
  ({ find, replace, context_before: "", context_after: "" });

/**
 * The consistency harness: what the op saved must reopen with the app's readers
 * and the engine, and its text must be the accepted view the editor shows.
 */
async function assertConsistent(bytes: Buffer, expectedAcceptedText: string[]): Promise<void> {
  const zip = await JSZip.loadAsync(bytes); // a package
  expect(zip.file("word/document.xml")).toBeTruthy();
  const text = await extractDocxBodyText(bytes); // the reader the app uses
  for (const line of expectedAcceptedText) expect(text).toContain(line);
  const { openDocxSession } = await loadEngine(); // the engine reopens it
  const session = openDocxSession(new Uint8Array(bytes));
  session.close();
}

describe("docxEdit: tracked substitutions through the op", () => {
  it("applies a substitution as w:del + w:ins and the accepted text shows it", async () => {
    const done = await applyTrackedEdits(await contract(), [sub("$8,000.00", "$9,500.00")], { author: "LiTT" });
    expect(done.changes).toHaveLength(1);
    const xml = await part(done.bytes);
    expect(count(xml, /<w:ins[\s>]/g)).toBe(1);
    expect(count(xml, /<w:del[\s>]/g)).toBe(1);
    expect(xml).toContain('w:author="LiTT"');
    await assertConsistent(done.bytes, ["$9,500.00"]);
  });

  it("reports a substitution that does not match, and writes nothing for it", async () => {
    const done = await applyTrackedEdits(await contract(), [sub("no existe", "x")]);
    expect(done.changes).toEqual([]);
    expect(done.errors).toHaveLength(1);
  });

  it("accepts a single change by its id through the op", async () => {
    const edited = await applyTrackedEdits(await contract(), [sub("$8,000.00", "$9,500.00")]);
    const { delId, insId } = edited.changes[0];
    const resolved = await resolveTrackedChange(edited.bytes, [delId!, insId!].filter(Boolean), "accept");
    expect(resolved.found).toBe(true);
    const xml = await part(resolved.bytes);
    expect(count(xml, /<w:ins[\s>]|<w:del[\s>]/g)).toBe(0);
    await assertConsistent(resolved.bytes, ["$9,500.00"]);
  });
});

describe("docxEdit: tracked format changes (comfort 1)", () => {
  it("changes font family and size of a paragraph as w:rPrChange", async () => {
    const done = await applyTrackedEdits(await contract(), [], {
      formats: [{ paragraph: "Segunda. El arrendador", font_family: "Calibri", font_size_pts: 14 }],
    });
    expect(done.formatErrors).toEqual([]);
    expect(done.formats[0].changes.sort()).toEqual(["font_family=Calibri", "font_size_pts=14"]);
    const xml = await part(done.bytes);
    expect(count(xml, /<w:rPrChange[\s>]/g)).toBeGreaterThanOrEqual(1);
    expect(xml).toMatch(/w:rFonts[^>]*w:ascii="Calibri"/);
    expect(xml).toMatch(/<w:sz w:val="28"/); // 14 pt in half-points: the size DID apply (fontSize would be ignored)
    expect(xml).toContain('w:author="LiTT"');
    await assertConsistent(done.bytes, [CLAUSE_B, CLAUSE_A, CLAUSE_C]);
  });

  it("changes bold and italic of a range inside a paragraph, not the rest", async () => {
    const done = await applyTrackedEdits(await contract(), [], {
      formats: [{ paragraph: "Tercera. Las partes", find: "tribunales", bold: true, italic: true }],
    });
    expect(done.formats).toHaveLength(1);
    const xml = await part(done.bytes);
    const changed = [...xml.matchAll(/<w:r>(?:(?!<\/w:r>)[\s\S])*?<w:rPrChange[\s\S]*?<\/w:r>/g)].map((m) => m[0]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toContain("tribunales");
    expect(changed[0]).toMatch(/<w:b\s*\/>/);
    expect(changed[0]).toMatch(/<w:i\s*\/>/);
    await assertConsistent(done.bytes, [CLAUSE_C]);
  });

  it("«formats like» another paragraph: font, size, bold and layout, tracked", async () => {
    const done = await applyTrackedEdits(await contract(), [], {
      formats: [{ paragraph: "Segunda. El arrendador", like: "Primera. El arrendatario" }],
    });
    expect(done.formatErrors).toEqual([]);
    expect(done.formats[0].changes.join(" ")).toMatch(/font_family=Arial/);
    expect(done.formats[0].changes.join(" ")).toMatch(/alignment=center/);
    const xml = await part(done.bytes);
    expect(count(xml, /<w:rPrChange[\s>]/g)).toBeGreaterThanOrEqual(1);
    expect(count(xml, /<w:pPrChange[\s>]/g)).toBe(1);
    const second = xml.slice(xml.indexOf("Segunda"));
    expect(xml.slice(xml.lastIndexOf("<w:p>", xml.indexOf("Segunda")), xml.indexOf("Segunda"))).toMatch(/<w:jc w:val="center"/);
    expect(second).toBeTruthy();
    await assertConsistent(done.bytes, [CLAUSE_A, CLAUSE_B, CLAUSE_C]);
  });

  it("applies substitutions and format changes of one call to one file", async () => {
    const done = await applyTrackedEdits(await contract(), [sub("$8,000.00", "$9,500.00")], {
      formats: [{ paragraph: "Tercera. Las partes", bold: true }],
    });
    expect(done.changes).toHaveLength(1);
    expect(done.formats).toHaveLength(1);
    const xml = await part(done.bytes);
    expect(count(xml, /<w:ins[\s>]/g)).toBe(1);
    expect(count(xml, /<w:rPrChange[\s>]/g)).toBeGreaterThanOrEqual(1);
    await assertConsistent(done.bytes, ["$9,500.00", CLAUSE_C]);
  });

  it("refuses with a reason: a paragraph not found, an ambiguous one, a no-op, like itself", async () => {
    const formats: FormatEditInput[] = [
      { paragraph: "texto que no existe", bold: true },
      { paragraph: "Las partes", bold: true, like: undefined } as FormatEditInput,
      { paragraph: "Segunda. El arrendador", like: "Segunda. El arrendador" },
      { paragraph: "Primera. El arrendatario", font_family: "Arial", font_size_pts: 12, bold: true },
    ];
    // «Las partes» is in one paragraph only: make it ambiguous with a word both B and C contain.
    formats[1] = { paragraph: "El ", bold: true };
    const done = await applyTrackedEdits(await contract(), [], { formats });
    expect(done.formats).toEqual([]);
    expect(done.formatErrors.map((e) => e.index)).toEqual([0, 1, 2, 3]);
    expect(done.formatErrors[0].reason).toMatch(/not found/);
    expect(done.formatErrors[1].reason).toMatch(/ambiguous/);
    expect(done.formatErrors[2].reason).toMatch(/itself/);
    expect(done.formatErrors[3].reason).toMatch(/already has that format/);
    expect(await part(done.bytes)).not.toMatch(/rPrChange|pPrChange/); // and the file is the original
  });
});

describe("docxEdit: what is refused before the engine sees it", () => {
  it("refuses fontSize, the field the engine would silently ignore, and names the supported ones", () => {
    const checked = validateFormatEdit({ paragraph: "Segunda", fontSize: 14 });
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.reason).toMatch(/Unsupported field: fontSize.*font_size_pts/);
  });

  it.each([
    [{ paragraph: "x", font_size_pts: 0 }, /between 1 and 200/],
    [{ paragraph: "x", font_size_pts: "14" }, /between 1 and 200/],
    [{ paragraph: "x", bold: "yes" }, /true or false/],
    [{ paragraph: "x" }, /Nothing to change/],
    [{ font_family: "Arial" }, /paragraph must be/],
    [{ paragraph: "x", like: "y", find: "z" }, /do not combine/],
    [{ paragraph: "x", font_family: 'A"><evil' }, /characters a font name cannot have/],
    ["x", /must be an object/],
  ])("refuses %j", (input, reason) => {
    const checked = validateFormatEdit(input);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.reason).toMatch(reason as RegExp);
  });

  it("accepts a valid edit and keeps only the known fields", () => {
    const checked = validateFormatEdit({ paragraph: "Segunda", font_family: "Arial", font_size_pts: 11.5, italic: false });
    expect(checked).toEqual({ ok: true, edit: { paragraph: "Segunda", font_family: "Arial", font_size_pts: 11.5, italic: false } });
    expect(MAX_FORMAT_EDITS).toBeGreaterThan(0);
  });
});

describe("docxEdit: export with reasons", () => {
  it("adds once the reason of a change whose insertion two later changes split in three", async () => {
    const first = await applyTrackedEdits(await contract(), [sub("buen estado", "condiciones de uso inmediato")]);
    const change = first.changes[0]!;
    const second = await applyTrackedEdits(first.bytes, [sub("uso", "goce")]);
    const third = await applyTrackedEdits(second.bytes, [{ find: "de", replace: "para", context_before: "condiciones ", context_after: " " }]);
    expect(third.errors).toEqual([]);
    expect(count(await part(third.bytes), new RegExp(`<w:ins w:id="${change.insId}"`, "g"))).toBe(3);

    const out = await exportBytes(third.bytes, {
      audience: "internal",
      addReasons: true,
      changes: [{ insId: change.insId!, delId: change.delId!, insertedText: change.insertedText, deletedText: change.deletedText, reason: "Motivo de prueba" }],
    });

    expect(out.counts).toMatchObject({ reasonsAdded: 1, reasonsNotAdded: 0 });
    expect(count(await part(out.bytes, "word/comments.xml"), /Motivo de prueba/g)).toBe(1);
  });
});

describe("docxEdit: clean copy (comfort 2)", () => {
  it("accepts every tracked change: no w:ins, w:del, rPrChange or pPrChange is left, the accepted text stays", async () => {
    const edited = await applyTrackedEdits(await contract(), [sub("$8,000.00", "$9,500.00")], {
      formats: [{ paragraph: "Segunda. El arrendador", like: "Primera. El arrendatario" }],
    });
    const before = await part(edited.bytes);
    expect(count(before, /<w:ins[\s>]|<w:del[\s>]|<w:rPrChange[\s>]|<w:pPrChange[\s>]/g)).toBeGreaterThan(2);
    const clean = await cleanCopyBytes(edited.bytes, "keep");
    expect(clean.accepted).toBeGreaterThan(0);
    const xml = await part(clean.bytes);
    expect(count(xml, /<w:ins[\s>]|<w:del[\s>]|<w:rPrChange[\s>]|<w:pPrChange[\s>]|<w:moveFrom|<w:moveTo/g)).toBe(0);
    expect(xml).not.toContain("$8,000.00");
    await assertConsistent(clean.bytes, ["$9,500.00", CLAUSE_B, CLAUSE_C]);
    // The format change stayed as plain formatting.
    expect(xml).toMatch(/w:ascii="Arial"/);
  });

  it("keeps the comments of a rich file by default and removes them on request, with no changes left either way", async () => {
    const rich = await buildRichDocx();
    const kept = await cleanCopyBytes(rich, "keep");
    const keptXml = await part(kept.bytes);
    expect(count(keptXml, /<w:ins[\s>]|<w:del[\s>]/g)).toBe(0);
    expect(count(keptXml, /<w:commentReference/g)).toBe(1);
    expect(kept.commentsRemoved).toBe(0);
    const removed = await cleanCopyBytes(rich, "remove");
    const removedXml = await part(removed.bytes);
    expect(count(removedXml, /<w:ins[\s>]|<w:del[\s>]/g)).toBe(0);
    expect(count(removedXml, /<w:commentReference|<w:commentRangeStart/g)).toBe(0);
    expect(removed.commentsRemoved).toBe(1);
    await assertConsistent(removed.bytes, ["Contrato de prestación de servicios"]);
  });

  it("returns a file with no changes unchanged in its text", async () => {
    const clean = await cleanCopyBytes(await contract(), "keep");
    expect(clean.accepted).toBe(0);
    await assertConsistent(clean.bytes, [CLAUSE_A, CLAUSE_B, CLAUSE_C]);
  });
});

describe("docxEdit: limits of the parser process", () => {
  /** A package whose word/document.xml inflates to `inflated` bytes but declares 1,000 (built with native zlib: JSZip's deflate is far slower). */
  function lyingDocx(inflated: number): Buffer {
    const name = Buffer.from("word/document.xml");
    const content = Buffer.alloc(inflated, 0x20);
    const data = deflateRawSync(content, { level: 9 });
    const crc = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(1000, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(1000, 24);
    central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + name.length, 12);
    end.writeUInt32LE(local.length + name.length + data.length, 16);
    return Buffer.concat([local, name, data, central, name, end]);
  }

  /** A real body that inflates past the editable size (9 MB of paragraphs, a few KB packed). */
  async function hugeBody(): Promise<Buffer> {
    const zip = await JSZip.loadAsync(await contract());
    const xml = await zip.file("word/document.xml")!.async("string");
    const filler = "<w:p><w:r><w:t>relleno relleno relleno</w:t></w:r></w:p>".repeat(200_000);
    zip.file("word/document.xml", xml.replace("<w:body>", `<w:body>${filler}`));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }

  it("refuses to edit a body past the editable size, for substitutions, format changes and clean copy", async () => {
    const bytes = await hugeBody();
    expect(bytes.length).toBeLessThan(1024 * 1024);
    const done = await applyTrackedEdits(bytes, [sub("relleno", "x")], { formats: [{ paragraph: "relleno", bold: true }] });
    expect(done.changes).toEqual([]);
    expect(done.errors[0].reason).toMatch(/too large/);
    expect(done.formatErrors[0].reason).toMatch(/too large/);
    expect((await cleanCopyBytes(bytes, "keep")).tooLarge).toBe(true);
    expect((await resolveTrackedChange(bytes, ["1"], "accept")).tooLarge).toBe(true);
  }, 60_000);

  it("cuts a package that lies about its size at the parser's limits, without growing the API", async () => {
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", "512");
    vi.stubEnv("EXTRACTION_TIMEOUT_MS", "30000");
    await expect(applyTrackedEdits(await contract(), [sub("$8,000.00", "$9,000.00")])).resolves.toMatchObject({ changes: [expect.anything()] });
    const bytes = lyingDocx(640 * 1024 * 1024);
    expect(bytes.length).toBeLessThan(2 * 1024 * 1024);
    const before = process.memoryUsage().rss;
    // Either the parser's own limit ends it, or the body reader's bounded read refuses it: never an edit.
    const refusedOrCut = async (run: () => Promise<{ tooLarge?: boolean; errors?: { reason: string }[]; formatErrors?: { reason: string }[] }>) => {
      const outcome = await run().then((value) => value, (caught: unknown) => caught);
      if (outcome instanceof ExtractionLimitError) return true;
      const result = outcome as { tooLarge?: boolean; errors?: { reason: string }[]; formatErrors?: { reason: string }[] };
      return result.tooLarge === true || [...(result.errors ?? []), ...(result.formatErrors ?? [])].some((e) => /too large/.test(e.reason));
    };
    expect(await refusedOrCut(() => applyTrackedEdits(bytes, [sub("a", "b")]))).toBe(true);
    expect(await refusedOrCut(() => applyTrackedEdits(bytes, [], { formats: [{ paragraph: "a", bold: true }] }))).toBe(true);
    expect(await refusedOrCut(() => cleanCopyBytes(bytes, "keep"))).toBe(true);
    expect(process.memoryUsage().rss - before).toBeLessThan(100 * 1024 * 1024);
  }, 120_000);
});
