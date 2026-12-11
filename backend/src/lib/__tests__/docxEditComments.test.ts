// The assistant writes native Word comments through the isolated docxEdit op, on synthetic
// contracts (invented parties). What the op saves must be a real `w:comment` anchored on the
// exact text, by the person «(LiTT)», with the model's words stored as PLAIN text (never read as
// markdown, never a hyperlink or a field). The web-editor side is in
// DocxView.savedMatchesEditor.test.tsx.

import JSZip from "jszip";
import { Document, Packer, Paragraph, TextRun } from "docx";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTrackedEdits } from "../docxEditClient";
import {
    assistantCommentAuthor,
    ASSISTANT_COMMENT_INITIALS,
    MAX_COMMENT_CHARS,
    MAX_COMMENT_EDITS,
    validateCommentEdit,
} from "../docxEditInput";
import { docxNotesSection } from "../docxNotes";
import { stopExtractionProcess } from "../extraction/isolated";
import { numberedContract } from "./docxNumberedContract";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(() => vi.unstubAllEnvs());
afterAll(stopExtractionProcess);

const part = async (bytes: Uint8Array | Buffer, name: string) => (await (await JSZip.loadAsync(bytes)).file(name)?.async("string")) ?? "";
const count = (xml: string, re: RegExp) => xml.match(re)?.length ?? 0;
/** The text between a comment's start and end marks in the body (what Word highlights). */
const rangeText = (xml: string, id: string) => {
    const from = xml.indexOf(`<w:commentRangeStart w:id="${id}"`);
    const to = xml.indexOf(`<w:commentRangeEnd w:id="${id}"`);
    if (from < 0 || to < from) return null;
    return [...xml.slice(from, to).matchAll(/<w:(?:t|delText)[^>]*>([^<]*)</g)].map((m) => m[1]).join("");
};

describe("comment edits: validation", () => {
    const refused = (raw: unknown) => { const r = validateCommentEdit(raw); return r.ok ? null : r.reason; };
    it("accepts anchor + text", () => {
        expect(validateCommentEdit({ anchor: "Dos beta", text: "Revisar el plazo." })).toEqual({ ok: true, edit: { anchor: "Dos beta", text: "Revisar el plazo." } });
    });
    it("rejects unknown fields and says which are known", () => {
        expect(refused({ anchor: "a", text: "b", author: "Otra persona" })).toMatch(/Unsupported field.*author.*Supported: anchor, text/);
        expect(refused({ anchor: "a", text: "b", range: [0, 3] })).toMatch(/Unsupported field.*range/);
    });
    it("rejects a bad anchor, empty / control-character / huge text, and a non-object", () => {
        expect(refused({ text: "b" })).toMatch(/anchor must be/);
        expect(refused({ anchor: "x".repeat(401), text: "b" })).toMatch(/anchor must be/);
        expect(refused({ anchor: "a", text: "   " })).toMatch(/text must be/);
        expect(refused({ anchor: "a", text: "x".repeat(MAX_COMMENT_CHARS + 1) })).toMatch(/too long/);
        expect(refused({ anchor: "a", text: "uno\u0000dos" })).toMatch(/U\+0000 at position 3/);
        expect(refused("x")).toMatch(/must be an object/);
    });
    it("turns line breaks into spaces: a comment is one paragraph of plain text", () => {
        expect(validateCommentEdit({ anchor: "a", text: "uno\r\ndos\ntres" })).toMatchObject({ ok: true, edit: { text: "uno dos tres" } });
    });
    it("has a cap per call and a size per comment", () => {
        expect(MAX_COMMENT_EDITS).toBe(30);
        expect(MAX_COMMENT_CHARS).toBe(2000);
    });
});

describe("comment author", () => {
    it("is the person on whose behalf the assistant writes, marked «(LiTT)»; initials LiTT", () => {
        expect(assistantCommentAuthor("Ana Pérez")).toBe("Ana Pérez (LiTT)");
        expect(ASSISTANT_COMMENT_INITIALS).toBe("LiTT");
    });
    it("is just «LiTT» when no person is known, and never grows past Word's limit", () => {
        expect(assistantCommentAuthor("LiTT")).toBe("LiTT");
        expect(assistantCommentAuthor("x".repeat(400)).length).toBeLessThanOrEqual(120);
        expect(assistantCommentAuthor("x".repeat(400)).endsWith(" (LiTT)")).toBe(true);
    });
});

describe("comment edits: the op", () => {
    it("writes a native comment anchored on exactly the anchor text, by «<person> (LiTT)», dated, in one pass", async () => {
        const done = await applyTrackedEdits(await numberedContract(), [], { author: "Ana Pérez", comments: [{ anchor: "El arrendador entregará", text: "Confirmar la fecha de entrega." }] });
        expect(done.commentErrors).toEqual([]);
        expect(done.comments).toEqual([expect.objectContaining({ index: 0, anchor: "El arrendador entregará", text: "Confirmar la fecha de entrega.", author: "Ana Pérez (LiTT)" })]);
        const comments = await part(done.bytes, "word/comments.xml");
        expect(comments).toContain('w:author="Ana Pérez (LiTT)"');
        expect(comments).toContain('w:initials="LiTT"');
        expect(comments).toMatch(/w:date="\d{4}-\d\d-\d\dT/);
        expect(comments).toContain("Confirmar la fecha de entrega.");
        const body = await part(done.bytes, "word/document.xml");
        expect(rangeText(body, "1")).toBe("El arrendador entregará");
        expect(count(body, /<w:commentReference /g)).toBe(1);
        // a comment is not a tracked change
        expect(count(body, /<w:ins[ >]|<w:del[ >]/g)).toBe(0);
        expect(body).not.toContain("LITTCMT");
        expect(comments).not.toContain("LITTCMT");
    });

    it("stores the model's words as PLAIN text: no markdown, no hyperlink, no field, no markup", async () => {
        const evil = "Ver *esto* [aquí](http://evil.example/x) {=HYPERLINK \"http://evil.example\"} <b>&amp; `z` =SUM(A1) \u202e";
        const done = await applyTrackedEdits(await numberedContract(), [], { author: "LiTT", comments: [{ anchor: "Tres gamma", text: evil.replace("\u202e", "") }] });
        expect(done.commentErrors).toEqual([]);
        const comments = await part(done.bytes, "word/comments.xml");
        expect(count(comments, /<w:r>/g)).toBe(2); // the reference mark and ONE run of text
        expect(comments).not.toMatch(/<w:hyperlink|<w:fldSimple|<w:fldChar|<w:instrText|<w:i[ />]|<w:b[ />]/);
        // the literal characters are in the text, escaped
        expect(comments).toContain('Ver *esto* [aquí](http://evil.example/x) {=HYPERLINK "http://evil.example"} &lt;b&gt;&amp;amp; `z` =SUM(A1)');
        // read back by the app's own reader, the text is the model's, verbatim
        expect(await docxNotesSection(done.bytes)).toContain("Ver *esto* [aquí](http://evil.example/x)");
    });

    it("anchors on text after a tracked change of the same call, and keeps the change", async () => {
        const done = await applyTrackedEdits(
            await numberedContract(),
            [{ find: "renta", replace: "renta mensual", context_before: "pagará la ", context_after: "." }],
            { author: "Ana Pérez", comments: [{ anchor: "Dos beta", text: "Ojo." }] },
        );
        expect(done.changes).toHaveLength(1);
        expect(done.comments).toHaveLength(1);
        const body = await part(done.bytes, "word/document.xml");
        expect(count(body, /<w:ins[ >]/g)).toBeGreaterThan(0);
        expect(rangeText(body, "1")).toBe("Dos beta");
    });

    it("refuses an anchor that is not found, ambiguous across paragraphs or repeated inside one; writes nothing", async () => {
        const bytes = await numberedContract();
        const done = await applyTrackedEdits(bytes, [], { author: "LiTT", comments: [
            { anchor: "no existe", text: "x" },
            { anchor: "alfa", text: "x" },
            { anchor: "a", text: "x" },
        ] });
        expect(done.comments).toEqual([]);
        expect(done.commentErrors.map((e) => e.index)).toEqual([0, 1, 2]);
        expect(done.commentErrors[0].reason).toMatch(/not found/);
        expect(done.commentErrors[1].reason).toMatch(/ambiguous/);
        expect(done.commentErrors[2].reason).toMatch(/ambiguous/);
        expect(Buffer.compare(done.bytes, bytes)).toBe(0);
    });

    it("refuses an anchor that occurs twice inside ONE paragraph (it would be the wrong place half of the time)", async () => {
        const bytes = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Pagará la renta el día uno; pagará la renta el día cinco.")] })] }] }));
        const done = await applyTrackedEdits(bytes, [], { author: "LiTT", comments: [{ anchor: "la renta", text: "x" }, { anchor: "día cinco", text: "y" }] });
        expect(done.commentErrors).toEqual([expect.objectContaining({ index: 0, reason: expect.stringMatching(/more than once/) })]);
        expect(done.comments).toEqual([expect.objectContaining({ index: 1, anchor: "día cinco" })]);
    });

    it("several comments in one call, each anchored where it says; keeps the comments the file already had", async () => {
        const first = await applyTrackedEdits(await numberedContract(), [], { author: "Ana Pérez", comments: [{ anchor: "Uno alfa", text: "Primero." }] });
        const second = await applyTrackedEdits(first.bytes, [], { author: "Ana Pérez", comments: [{ anchor: "Dos beta", text: "Segundo." }, { anchor: "Tres gamma", text: "Tercero." }] });
        expect(second.comments).toHaveLength(3 - 1);
        const comments = await part(second.bytes, "word/comments.xml");
        expect(count(comments, /<w:comment /g)).toBe(3);
        const ids = [...comments.matchAll(/<w:comment w:id="(\d+)"/g)].map((m) => m[1]);
        expect(new Set(ids).size).toBe(3);
        const body = await part(second.bytes, "word/document.xml");
        expect(ids.map((id) => rangeText(body, id)).sort()).toEqual(["Dos beta", "Tres gamma", "Uno alfa"]);
    });

    it("a comment alone makes a new file; nothing applied leaves the bytes exactly as they were", async () => {
        const bytes = await numberedContract();
        const done = await applyTrackedEdits(bytes, [], { author: "LiTT", comments: [{ anchor: "Tres gamma", text: "Ver." }] });
        expect(Buffer.compare(done.bytes, bytes)).not.toBe(0);
        const none = await applyTrackedEdits(bytes, [], { author: "LiTT", comments: [{ anchor: "nada", text: "Ver." }] });
        expect(Buffer.compare(none.bytes, bytes)).toBe(0);
    });
});
