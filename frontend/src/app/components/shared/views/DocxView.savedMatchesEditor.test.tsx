// What the assistant's edit op saved must be what the web editor shows (owner
// decision O14). Each fixture is the output of the real `docxEdit` op, in the
// isolated parser process, for ONE kind of change (backend/src/lib/__tests__/
// generateEditorFixtures.test.ts regenerates them; see docs/document-editing.md).
// Here each one is opened with the editor DocxView uses (@docx-editor.dev/react's
// DocxEditor, over @docx-editor.dev/core, same document bytes, same review module)
// and what a person would see is read back from the editor: the text, the
// insertion/deletion marks, the format-change marks, and the effective font,
// size, bold, italic, alignment and line spacing of the changed text.
// A kind whose result the editor does not show the way it was saved is NOT
// offered by edit_document (docs/document-editing.md).

import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocxEditor } from "@docx-editor.dev/react";
import type { Editor } from "@docx-editor.dev/core/contracts/editor";
import { docxModules } from "@/app/lib/docxReviewModule";
import { expandRevisionIds } from "./docxRevisionIds";

afterEach(cleanup);

const A = "Primera. El arrendatario pagará la renta mensual de $8,000.00.";
const B = "Segunda. El arrendador entregará el inmueble en buen estado.";
const C = "Tercera. Las partes se someten a los tribunales de Monterrey.";
// The numbered contract of the paragraph fixtures (generateEditorFixtures.test.ts).
const T = "CONTRATO DE ARRENDAMIENTO";
const N1 = "Uno. El arrendatario pagará la renta mensual.";
const N1A = "Sub uno. El pago se hará por transferencia.";
const N2 = "Dos. El arrendador entregará el inmueble.";
const N3 = "Tres. Las partes se someten a Monterrey.";
const CLOSING = "Leído el contrato, lo firman las partes.";
const NEW = "Nueva. El arrendatario conservará el inmueble limpio.";

async function open(name: string): Promise<Editor> {
    const bytes = new Uint8Array(readFileSync(path.join(__dirname, "__fixtures__/docxEdit", name)));
    let editor: Editor | null = null;
    render(<DocxEditor document={bytes} modules={docxModules} mode="view" menu={false} openFailure={false} onReady={(e) => { editor = e; }} />);
    await waitFor(() => expect(editor).not.toBeNull(), { timeout: 15000 });
    const opened = editor as unknown as Editor;
    expect(opened.snapshot().parseError).toBeNull();
    return opened;
}

/**
 * The effective formatting the editor reports for a paragraph, or for `within` it: the
 * range is selected the way a person would, and the editor is asked what is there.
 */
function formatOf(editor: Editor, paragraph: string, within?: string) {
    const found = editor.query({ type: "paragraphs" }).find((p) => p.text === paragraph);
    const paraId = found?.paraId;
    if (!paraId) throw new Error(`"${paragraph}" is not an addressable paragraph of the editor`);
    const range = within
        ? { from: { paraId, search: within }, to: { paraId, search: within } }
        : { from: { paraId, search: paragraph.slice(0, 8) }, to: { paraId, search: paragraph.slice(-8) } };
    expect(editor.exec({ type: "setSelection", range }).ok).toBe(true);
    const formatting = editor.query({ type: "selectionFormatting" });
    expect(formatting).toBeTruthy();
    return formatting!;
}

/** The text of each paragraph with every tracked change accepted: what the person reads once they accept. */
const paragraphs = (editor: Editor) => editor.getParagraphs().map((p) => p.acceptedText);

type Mode = "all-markup" | "proposed" | "original";
type Surface = { setRevisionDisplayMode(mode: Mode): void; layout(): { pages: { fragments: Record<string, unknown>[] }[] } };
/**
 * What a person reads, line by line, with the number the editor lays out beside it («1.», «(a)»):
 * `proposed` is the document once every change is accepted, `original` once every one is rejected,
 * `all-markup` the redline. The numbers are the editor's own layout, computed from the saved numbering
 * (never typed), which is what Word computes for the same file.
 */
function numbered(editor: Editor, mode: Mode): string[] {
    const surface = (editor as unknown as { surface: Surface }).surface;
    surface.setRevisionDisplayMode(mode);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const page of surface.layout().pages)
        for (const fragment of page.fragments) {
            if (fragment.kind !== "paragraph" || seen.has(String(fragment.paragraphId))) continue;
            seen.add(String(fragment.paragraphId));
            const lines = fragment.lines as { spans: { text: string }[] }[];
            const text = lines.flatMap((l) => l.spans.map((sp) => sp.text)).join("").trim();
            const marker = (fragment.marker as { text: string } | undefined)?.text;
            out.push(marker ? `${marker} ${text}` : text);
        }
    return out;
}
/** The comments the editor shows (author, words, and the text of the passage each is attached to). */
function commentsShown(editor: Editor) {
    const paragraphsOfEditor = editor.getParagraphs();
    return editor.getReviewItems({ placement: false }).flatMap((entry) => {
        if (entry.kind !== "comment") return [];
        const range = entry.item.range;
        const index = Number(String(range?.start.paragraphId ?? "").split(".").pop());
        const whole = paragraphsOfEditor[index]?.acceptedText ?? "";
        const attachedTo = range && range.start.paragraphId === range.end.paragraphId ? whole.slice(range.start.offset, range.end.offset) : null;
        return [{ author: entry.author, text: entry.text, attachedTo, inParagraph: whole, resolved: entry.resolved, replies: entry.replyIds.length, orphaned: entry.item.orphaned }];
    });
}
const marks = (editor: Editor) =>
    editor.getReviewItems({ placement: false }).flatMap((item) => (item.kind === "revision" ? [item.item] : []));

describe("what the op saved is what the editor shows", { timeout: 60_000 }, () => {
    it("substitution: one replace mark by LiTT, the old and the new amount, and the accepted text carries the new amount", async () => {
        const editor = await open("substitution.docx");
        // One decision by LiTT. The rewriter marks only the digits that differ ("$8,000.00" to
        // "$9,500.00" is "8,0" to "9,5"), and the editor shows exactly that.
        const changes = marks(editor);
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ revisionKind: "replace", replacedText: "8,0", text: "9,5", author: "LiTT" });
        expect(paragraphs(editor).some((t) => t.includes("$9,500.00"))).toBe(true);
        // The other clauses are untouched.
        expect(paragraphs(editor)).toEqual(expect.arrayContaining([B, C]));
    });

    it("font and size: the paragraph shows Calibri 14, as a format mark, and its neighbours do not change", async () => {
        const editor = await open("font.docx");
        expect(paragraphs(editor)).toEqual([A, B, C]);
        const shown = formatOf(editor, B);
        expect(shown).toMatchObject({ fontFamily: "Calibri", fontSizePt: 14 });
        const changes = marks(editor).filter((m) => m.revisionKind === "format");
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ formattingKind: "rPrChange", author: "LiTT" });
        expect(changes[0].formattingChanges).toEqual(
            expect.arrayContaining([{ property: "fontFamily", value: "Calibri" }, { property: "fontSize", value: "14" }]),
        );
        expect(formatOf(editor, C).fontFamily).not.toBe("Calibri");
    });

    it("bold and italic of a range: only that word shows them, as one format mark", async () => {
        const editor = await open("emphasis.docx");
        expect(paragraphs(editor)).toEqual([A, B, C]);
        expect(formatOf(editor, C, "tribunales")).toMatchObject({ bold: true, italic: true });
        const rest = formatOf(editor, C, "Las partes se someten");
        expect(rest.bold).toBeFalsy();
        expect(rest.italic).toBeFalsy();
        const changes = marks(editor).filter((m) => m.revisionKind === "format");
        expect(changes).toHaveLength(1);
        expect(changes[0].formattingChanges).toEqual(
            expect.arrayContaining([{ property: "bold", value: "true" }, { property: "italic", value: "true" }]),
        );
    });

    it("«format like»: the paragraph shows the model's font, size, bold, alignment and line spacing", async () => {
        const editor = await open("like.docx");
        const model = formatOf(editor, A);
        const shown = formatOf(editor, B);
        expect(shown).toMatchObject({ fontFamily: "Arial", fontSizePt: 12, bold: true, alignment: "center" });
        expect(shown.lineSpacing).toEqual(model.lineSpacing);
        expect(shown.lineSpacing).toEqual({ rule: "multiple", value: 1.5 });
        const kinds = marks(editor).filter((m) => m.revisionKind === "format").map((m) => m.formattingKind).sort();
        expect(kinds).toEqual(["pPrChange", "rPrChange"]);
        // The change card lists the alignment; the line spacing is shown on the text itself (above),
        // not in the card's summary of the change.
        const layout = marks(editor).find((m) => m.formattingKind === "pPrChange");
        expect(layout?.formattingChanges).toEqual(expect.arrayContaining([{ property: "alignment", value: "center" }]));
        // The plain paragraph is still plain.
        expect(formatOf(editor, C).alignment).not.toBe("center");
    });

    // ---- whole paragraphs (stage 2): inserted and deleted clauses keep list numbering ----

    it("insert after a numbered clause: one insert mark by LiTT; accepted view numbers 1, (a), 2, [3 new], 4; rejected view is the original", async () => {
        const editor = await open("insert-numbered.docx");
        const changes = marks(editor);
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ revisionKind: "insert", author: "LiTT" });
        expect(changes[0].text).toContain(NEW);
        // Word computes the numbers: the clause after the new one moves from 3 to 4 without being touched.
        expect(numbered(editor, "proposed")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${NEW}`, `4. ${N3}`, CLOSING]);
        expect(numbered(editor, "original")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`, CLOSING]);
        expect(numbered(editor, "all-markup")).toEqual(numbered(editor, "proposed"));
        expect(paragraphs(editor)).toContain(NEW);
    });

    it("insert after a sub-item: the new paragraph is the next sub-item (b), not a new clause", async () => {
        const editor = await open("insert-sub.docx");
        expect(marks(editor)).toHaveLength(1);
        expect(numbered(editor, "proposed")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, "(b) Otra. Con recibo.", `2. ${N2}`, `3. ${N3}`, CLOSING]);
    });

    it("insert after a plain paragraph: no number appears, the numbered clauses do not move", async () => {
        const editor = await open("insert-plain.docx");
        expect(marks(editor)).toHaveLength(1);
        expect(numbered(editor, "proposed")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`, CLOSING, "Firmado en Monterrey."]);
        expect(numbered(editor, "original")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`, CLOSING]);
    });

    it("delete a numbered clause: one delete mark by LiTT; accepted view closes the numbers (1, (a), 2 Tres); the redline still shows it numbered", async () => {
        const editor = await open("delete-numbered.docx");
        const changes = marks(editor);
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ revisionKind: "delete", author: "LiTT" });
        expect(paragraphs(editor)).not.toContain(N2);
        expect(numbered(editor, "proposed")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N3}`, CLOSING]);
        expect(numbered(editor, "original")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`, CLOSING]);
        expect(numbered(editor, "all-markup")).toEqual(numbered(editor, "original"));
    });

    it("delete a plain paragraph: one delete mark; gone once accepted, back once rejected; numbering untouched", async () => {
        const editor = await open("delete-plain.docx");
        expect(marks(editor)).toHaveLength(1);
        expect(marks(editor)[0]).toMatchObject({ revisionKind: "delete", author: "LiTT" });
        expect(numbered(editor, "proposed")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`]);
        expect(numbered(editor, "original")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`, CLOSING]);
    });

    // ---- comments (stage 2 part 2): a native comment by «<person> (LiTT)», plain text, on the anchor ----

    it("comment: the editor shows ONE comment by «Ana Pérez (LiTT)» attached to exactly the anchor, its words literal (no markdown, no link); no tracked change, text unchanged", async () => {
        const editor = await open("comment.docx");
        expect(paragraphs(editor)).toEqual([A, B, C]);
        expect(marks(editor)).toEqual([]);
        const shown = commentsShown(editor);
        expect(shown).toEqual([{
            author: "Ana Pérez (LiTT)",
            text: "Confirmar la jurisdicción: ¿Monterrey o Guadalajara? Ver *cláusula 9* [x](http://ejemplo.invalid).",
            attachedTo: "tribunales de Monterrey",
            inParagraph: C,
            resolved: false,
            replies: 0,
            orphaned: false,
        }]);
    });

    it("comment on a numbered clause: attached to the anchor inside that clause, numbering and text untouched", async () => {
        const editor = await open("comment-numbered.docx");
        expect(marks(editor)).toEqual([]);
        expect(commentsShown(editor)).toEqual([expect.objectContaining({ author: "Ana Pérez (LiTT)", text: "¿Fecha de entrega?", attachedTo: "El arrendador entregará", inParagraph: N2, orphaned: false })]);
        expect(numbered(editor, "proposed")).toEqual([T, `1. ${N1}`, `(a) ${N1A}`, `2. ${N2}`, `3. ${N3}`, CLOSING]);
    });

    it("clean copy: no mark of any kind, the accepted text, and the formatting that was proposed", async () => {
        const editor = await open("clean.docx");
        expect(marks(editor)).toEqual([]);
        expect(paragraphs(editor)).toEqual([A.replace("$8,000.00", "$9,500.00"), B, C]);
        expect(formatOf(editor, B)).toMatchObject({ fontFamily: "Arial", fontSizePt: 12, bold: true, alignment: "center" });
    });

    it("an added or removed paragraph is ONE change of two ids in the editor, so a card knowing only the mark's id finds all of it", async () => {
        for (const [name, mark] of [["insert-numbered.docx", "1002"], ["delete-numbered.docx", "1002"], ["insert-plain.docx", "1002"]] as const) {
            const editor = await open(name);
            const items = editor.getReviewItems({ placement: false });
            expect(items.filter((item) => item.kind === "revision")).toHaveLength(1);
            expect(expandRevisionIds(items, [mark]).sort()).toEqual(["1001", "1002"]);
            expect(expandRevisionIds(items, ["1001"]).sort()).toEqual(["1001", "1002"]);
        }
        // A substitution is a replacement: its two ids stay as the card has them.
        const substitution = await open("substitution.docx");
        expect(expandRevisionIds(substitution.getReviewItems({ placement: false }), ["2"])).toEqual(["2"]);
    });
});
