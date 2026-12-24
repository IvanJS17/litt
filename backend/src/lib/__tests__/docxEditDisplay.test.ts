import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { applyTrackedEdits } from "../docxTrackedChanges";
import { MAX_DISPLAY_GLUE, widenToWords } from "../docxEditDisplay";

const W_NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/**
 * Build a minimal in-memory .docx: a zip whose word/document.xml wraps the
 * given body XML. No [Content_Types].xml etc. — the module only reads
 * word/document.xml, so this is the smallest fixture that exercises it.
 */
async function makeDocx(bodyXml: string): Promise<Buffer> {
    const zip = new JSZip();
    zip.file(
        "word/document.xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<w:document ${W_NS}><w:body>${bodyXml}</w:body></w:document>`,
    );
    return zip.generateAsync({ type: "nodebuffer" });
}

function para(text: string): string {
    return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}


const RENT = "La renta mensual de $12,500.00 (doce mil quinientos pesos) se pagará por adelantado.";

describe("the change is widened from the REAL text around the minimal diff (M2)", () => {
    it("$12,500.00 → $13,000.00 through the real rewriter: the whole figure, whatever the agent's context said", async () => {
        const result = await applyTrackedEdits(await makeDocx(para(RENT)), [
            // The agent's context surrounds what it searched, not the diff «2,5» → «3,0».
            { find: "$12,500.00", replace: "$13,000.00", context_before: "renta mensual de ", context_after: " (doce" },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.changes).toHaveLength(1);
        const [change] = result.changes;
        expect(change).toMatchObject({ deletedText: "$12,500.00", insertedText: "$13,000.00" });
        expect(change).toMatchObject({ displayDeleted: "$12,500.00", displayInserted: "$13,000.00" });
    });

    it("a word replaced is marked whole, without the sentence's punctuation", async () => {
        const result = await applyTrackedEdits(await makeDocx(para("Se pagará (mensualmente), sin falta.")), [
            { find: "mensualmente", replace: "quincenalmente", context_before: "(", context_after: ")" },
        ]);
        expect(result.changes[0]).toMatchObject({ displayDeleted: "mensualmente", displayInserted: "quincenalmente" });
    });

    it("an insertion is shown as it is: nothing is glued to it (N3)", async () => {
        const result = await applyTrackedEdits(await makeDocx(para("Rentas: renta mensual. Fin.")), [
            { find: "", replace: " INTERESES MORATORIOS.", context_before: "renta mensual.", context_after: "" },
        ]);
        const [change] = result.changes;
        expect(change).toMatchObject({ deletedText: "", insertedText: expect.stringContaining("INTERESES") });
        expect(change).not.toHaveProperty("displayDeleted");
        expect(change).not.toHaveProperty("displayInserted");
    });

    it("a deletion is shown as it is", async () => {
        const result = await applyTrackedEdits(await makeDocx(para("La renta mensual se paga hoy.")), [
            { find: " mensual", replace: "", context_before: "renta", context_after: " se" },
        ]);
        const [change] = result.changes;
        expect(change?.deletedText).toBe(" mensual");
        expect(change).not.toHaveProperty("displayDeleted");
    });
});

/** The minimal change «deleted» → «inserted» between `before` and `after`, widened. */
function widen(deleted: string, inserted: string, before: string, after: string) {
    const text = before + deleted + after;
    const start = before.length;
    const end = start + deleted.length;
    const out = widenToWords(text, start, end, { start, end, inserted });
    return out.widened ? [text.slice(out.start, out.end), out.inserted] : null;
}

describe("widenToWords", () => {
    it("widens a change with an edge inside a word or figure, and leaves whole words alone", () => {
        expect(widen("2,5", "3,0", "La renta de $1", "00.00 (doce")).toEqual(["$12,500.00", "$13,000.00"]);
        expect(widen("", "x ", "ab ", "cd")).toBeNull();
        expect(widen("x ", "", "ab ", "cd")).toBeNull();
        expect(widen("", "x", "ab", "cd")).toEqual(["abcd", "abxcd"]);
    });

    it("does not glue to a side where the change starts or ends with a space", () => {
        expect(widen(" a", " b", "palabra", "otra")).toEqual([" aotra", " botra"]);
    });

    it("leaves a run that is not a word or a figure (a URL) alone", () => {
        const url = "x".repeat(MAX_DISPLAY_GLUE + 5);
        expect(widen("a", "b", url, url)).toBeNull();
    });

    it("is linear on long runs and long text", () => {
        const long = "a".repeat(200_000);
        const started = performance.now();
        widen("a", "b", long, long);
        expect(performance.now() - started).toBeLessThan(500);
    });
});
