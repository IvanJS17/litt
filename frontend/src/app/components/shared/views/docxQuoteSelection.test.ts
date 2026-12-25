import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Editor } from "@docx-editor.dev/core/contracts/editor";
import { findDocxQuote, findDocxQuoteComment, isDocxCommentQuote } from "./docxQuoteSelection";

const row = ["P1 — Critical", "Complete loss of service; major business impact", "15 minutes", "4 hours"];

/** Paragraphs as the editor gives them. `[-text-]` is a tracked deletion: in the model text, not in the accepted one. */
function editorOf(paragraphs: string[]) {
    return {
        getParagraphs: () => paragraphs.map((source, index) => {
            let text = "";
            let acceptedText = "";
            const acceptedSpans: { start: number; length: number; acceptedStart: number }[] = [];
            for (const piece of source.split(/(\[-.*?-\])/)) {
                if (piece.startsWith("[-")) { text += piece.slice(2, -2); continue; }
                if (piece) acceptedSpans.push({ start: text.length, length: piece.length, acceptedStart: acceptedText.length });
                text += piece;
                acceptedText += piece;
            }
            return { blockId: `p${index}`, text, acceptedText, acceptedSpans, proofing: [] };
        }),
    } as unknown as Pick<Editor, "getParagraphs">;
}

describe("findDocxQuote", () => {
    it("marks a quote that covers several cells, one range per paragraph, whatever the spaces between them", () => {
        const paragraphs = ["Intro P1 — Critical", "", row[1], "15\u00a0minutes", "4\t hours remaining"];
        expect(findDocxQuote(editorOf(paragraphs), row.join("\n"))).toEqual([
            { blockId: "p0", start: 6, length: 13 },
            { blockId: "p2", start: 0, length: row[1].length },
            { blockId: "p3", start: 0, length: 10 },
            { blockId: "p4", start: 0, length: 8 },
        ]);
    });

    it("counts in UTF-16 and ignores case and accents", () => {
        expect(findDocxQuote(editorOf(["🔴 İ PENALIZACIÓN"]), "penalizacio\u0301n")).toEqual([{ blockId: "p0", start: 5, length: 12 }]);
    });

    it("finds a quote across a tracked deletion, and never the deleted words", () => {
        const editor = editorOf(["La renta será de [-veinte-]treinta mil pesos."]);
        expect(findDocxQuote(editor, "será de treinta mil")).toEqual([
            { blockId: "p0", start: 9, length: 8 },
            { blockId: "p0", start: 23, length: 11 },
        ]);
        expect(findDocxQuote(editor, "veinte")).toBeNull();
    });

    it("finds a quote that lost a bracket of the document, but not a short number with another punctuation", () => {
        expect(findDocxQuote(editorOf(["el contrato número [•]. ABC123 vigente"]), "el contrato número ABC123")).toEqual([{ blockId: "p0", start: 0, length: 30 }]);
        expect(findDocxQuote(editorOf(["una tasa de 15% anual"]), "1.5%")).toBeNull();
    });

    it("marks a quote cut in the middle of a word, as far as the quote goes", () => {
        expect(findDocxQuote(editorOf(["La renta será de treinta mil pesos."]), "renta será de trein")).toEqual([{ blockId: "p0", start: 3, length: 19 }]);
    });

    it("prefers the whole quote to an earlier text that starts like it, and marks nothing for a part of it", () => {
        expect(findDocxQuote(editorOf([row[0], "Other terms", ...row]), row.join("\n"))?.[0].blockId).toBe("p2");
        expect(findDocxQuote(editorOf([row[0], row[1], row[2], "8 hours"]), row.join("\n"))).toBeNull();
        expect(findDocxQuote(editorOf([row[0], row[1], "Unrelated text", row[2], row[3]]), row.join("\n"))).toBeNull();
        expect(findDocxQuote(editorOf(row), " \n ")).toBeNull();
    });
});

describe("findDocxQuoteComment", () => {
    const editor = {
        getReviewItems: () => [
            { kind: "revision", key: "r1", id: "9", text: "Falta el anexo B" },
            { kind: "comment", key: "c1", id: "1", text: "¿Quién firma por el arrendador?" },
            { kind: "comment", key: "c2", id: "2", parentId: "1", text: "Falta el anexo B" },
        ],
    } as unknown as Pick<Editor, "getReviewItems">;

    it("opens the thread of the comment or the reply that was quoted, with or without the label the assistant reads", () => {
        expect(findDocxQuoteComment(editor, "Comentario: ¿Quién firma por el arrendador?")).toBe("c1");
        expect(findDocxQuoteComment(editor, "Falta el anexo B")).toBe("c1");
        expect(findDocxQuoteComment(editor, "Falta el anexo C")).toBeNull();
    });

    it("knows the labels the server writes around a comment", () => {
        const server = readFileSync(path.join(__dirname, "../../../../../../backend/src/lib/docxNotes.ts"), "utf8");
        for (const label of ["Comentario: ${", "Respuesta de ${", "Texto comentado: «${"]) expect(server).toContain(label);
        expect(["Comentario: Falta", "  Respuesta de Ana (2026-12-01): Falta", "Falta"].map(isDocxCommentQuote)).toEqual([true, true, false]);
        expect(findDocxQuote(editorOf(["Firma el arrendador hoy"]), "Texto comentado: «el arrendador»")).toEqual([{ blockId: "p0", start: 6, length: 13 }]);
    });
});
