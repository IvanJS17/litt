import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { extractDocxBodyText } from "../docxTrackedChanges";
import { extractDocumentText } from "../extraction/documentText";
import { EXTRACTION_OPS } from "../extraction/ops";
import {
    DOCX_COMMENTS_HEADING,
    DOCX_ENDNOTES_HEADING,
    DOCX_FOOTNOTES_HEADING,
    MAX_ANCHOR_CHARS,
    MAX_NOTES_SECTION_CHARS,
    withDocxNotes,
} from "../docxNotes";
import { createQuoteVerifier } from "../../modules/chat/engine/verifyCitations";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"';
const run = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;

type Opts = { comments?: boolean; notes?: boolean; body?: string; commentsXml?: string };

async function build(opts: Opts = {}): Promise<Buffer> {
    const zip = new JSZip();
    const body = opts.body ?? (
        `<w:p>${run("La parte ")}<w:commentRangeStart w:id="0"/>${run("arrendataria pagará la renta")}<w:commentRangeEnd w:id="0"/>`
        + `<w:r><w:commentReference w:id="0"/></w:r>${run(" puntualmente.")}`
        + `<w:r><w:footnoteReference w:id="2"/></w:r></w:p>`
        + `<w:p><w:commentRangeStart w:id="1"/><w:commentRangeStart w:id="3"/>${run("Plazo de treinta días")}</w:p>`
        + `<w:p>${run("naturales.")}<w:commentRangeEnd w:id="1"/><w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="1"/></w:r>`
        + `<w:r><w:endnoteReference w:id="2"/></w:r></w:p>`
    );
    zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
    if (opts.comments !== false) {
        zip.file("word/comments.xml", opts.commentsXml ?? `<?xml version="1.0"?><w:comments ${W}>`
            + `<w:comment w:id="0" w:author="Ana Pérez" w:date="2026-03-04T10:00:00Z" w:initials="AP"><w:p w14:paraId="0000000A">${run("¿Es renta mensual o anual?")}</w:p></w:comment>`
            + `<w:comment w:id="1" w:author="Luis Gómez" w:date="2026-03-05T09:30:00Z"><w:p w14:paraId="0000000B">${run("Ampliar a sesenta días.")}</w:p></w:comment>`
            + `<w:comment w:id="3" w:author="Ana Pérez" w:date="2026-03-06T08:00:00Z"><w:p w14:paraId="0000000C">${run("De acuerdo, queda sesenta.")}</w:p></w:comment>`
            + `</w:comments>`);
        zip.file("word/commentsExtended.xml", `<?xml version="1.0"?><w15:commentsEx ${W}>`
            + `<w15:commentEx w15:paraId="0000000A" w15:done="1"/>`
            + `<w15:commentEx w15:paraId="0000000B" w15:done="0"/>`
            + `<w15:commentEx w15:paraId="0000000C" w15:paraIdParent="0000000B" w15:done="0"/>`
            + `</w15:commentsEx>`);
    }
    if (opts.notes !== false) {
        zip.file("word/footnotes.xml", `<?xml version="1.0"?><w:footnotes ${W}>`
            + `<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>`
            + `<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>`
            + `<w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r>${run(" Véase el artículo 2448 del Código Civil.")}</w:p></w:footnote>`
            + `</w:footnotes>`);
        zip.file("word/endnotes.xml", `<?xml version="1.0"?><w:endnotes ${W}>`
            + `<w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>`
            + `<w:endnote w:id="2"><w:p>${run("Nota final de prueba.")}</w:p></w:endnote>`
            + `</w:endnotes>`);
    }
    return zip.generateAsync({ type: "nodebuffer" });
}

const BODY = "La parte arrendataria pagará la renta puntualmente.\nPlazo de treinta días\nnaturales.";

describe("docx comments and notes for readers", () => {
    it("appends comments (anchor, author, date, replies, resolved) and notes after an unchanged body", async () => {
        const bytes = await build();
        const body = await extractDocxBodyText(bytes);
        expect(body).toBe(BODY);
        const text = await withDocxNotes(body, bytes);
        expect(text.startsWith(BODY)).toBe(true);
        expect(text).toContain(DOCX_COMMENTS_HEADING);
        expect(text).toContain("Texto comentado: «arrendataria pagará la renta»");
        expect(text).toContain("Ana Pérez");
        expect(text).toContain("2026-03-04");
        expect(text).toContain("¿Es renta mensual o anual?");
        expect(text).toContain("Resuelto");
        expect(text).toContain("Texto comentado: «Plazo de treinta días naturales.»");
        // The reply sits under its parent and is not a comment of its own.
        const parent = text.indexOf("Ampliar a sesenta días.");
        const reply = text.indexOf("De acuerdo, queda sesenta.");
        expect(parent).toBeGreaterThan(-1);
        expect(reply).toBeGreaterThan(parent);
        expect(text).toMatch(/Respuesta de Ana Pérez/);
        expect(text).toContain(DOCX_FOOTNOTES_HEADING);
        expect(text).toContain("Véase el artículo 2448 del Código Civil.");
        expect(text).toContain(DOCX_ENDNOTES_HEADING);
        expect(text).toContain("Nota final de prueba.");
        // Separators are not notes.
        expect(text).not.toContain("separator");
    });

    it("a document without comments or notes is unchanged: no empty headings", async () => {
        const bytes = await build({ comments: false, notes: false });
        const body = await extractDocxBodyText(bytes);
        expect(await withDocxNotes(body, bytes)).toBe(body);
        const onlySeparators = new JSZip();
        onlySeparators.file("word/document.xml", `<w:document ${W}><w:body><w:p>${run("x")}</w:p></w:body></w:document>`);
        onlySeparators.file("word/comments.xml", `<w:comments ${W}/>`);
        onlySeparators.file("word/footnotes.xml", `<w:footnotes ${W}><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote></w:footnotes>`);
        const b = await onlySeparators.generateAsync({ type: "nodebuffer" });
        expect(await withDocxNotes("x", b)).toBe("x");
    });

    it("the reader operations carry the notes; the body operation stays body-only", async () => {
        const bytes = await build();
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const doc = await extractDocumentText(ab, "docx");
        expect(doc.text.startsWith(BODY)).toBe(true);
        expect(doc.text).toContain("¿Es renta mensual o anual?");
        expect(await EXTRACTION_OPS.docxText(ab)).toBe(doc.text);
        expect(await EXTRACTION_OPS.docxBodyText(ab)).toBe(BODY);
    });

    it("the docxNotes operation is the notes section alone, and empty for a file without or an unreadable one", async () => {
        const bytes = await build();
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const section = await EXTRACTION_OPS.docxNotes(ab);
        expect(section.startsWith(DOCX_COMMENTS_HEADING)).toBe(true);
        expect(section).not.toContain("La parte arrendataria pagará");
        const plain = await build({ comments: false, notes: false });
        expect(await EXTRACTION_OPS.docxNotes(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer)).toBe("");
        expect(await EXTRACTION_OPS.docxNotes(new TextEncoder().encode("not a zip").buffer as ArrayBuffer)).toBe("");
    });

    it("a citation quoting a comment still verifies against the reader text", async () => {
        const bytes = await build();
        const text = await withDocxNotes(await extractDocxBodyText(bytes), bytes);
        const verify = createQuoteVerifier(text);
        expect(verify("¿Es renta mensual o anual?").verified).toBe(true);
        expect(verify("La parte arrendataria pagará la renta").verified).toBe(true);
    });

    it("bounds the anchor text, a single comment and the whole section", async () => {
        const long = "palabra ".repeat(500);
        const many = Array.from({ length: 400 }, (_, i) =>
            `<w:comment w:id="${i}" w:author="A"><w:p>${run("c".repeat(5000))}</w:p></w:comment>`).join("");
        const body = `<w:p><w:commentRangeStart w:id="0"/>${run(long)}<w:commentRangeEnd w:id="0"/></w:p>`;
        const bytes = await build({ body, notes: false, commentsXml: `<w:comments ${W}>${many}</w:comments>` });
        const text = await withDocxNotes("x", bytes);
        const anchor = /Texto comentado: «([^»]*)»/.exec(text)?.[1] ?? "";
        expect(anchor.length).toBeGreaterThan(0);
        expect(anchor.length).toBeLessThanOrEqual(MAX_ANCHOR_CHARS + 1);
        expect(text.length).toBeLessThanOrEqual(1 + MAX_NOTES_SECTION_CHARS + 200);
        expect(text).not.toContain("c".repeat(4001));
    });

    it("an unreadable notes part never fails the read", async () => {
        const bytes = await build({ commentsXml: "<w:comments><w:comment" });
        const text = await withDocxNotes(BODY, bytes);
        expect(text.startsWith(BODY)).toBe(true);
    });
});
