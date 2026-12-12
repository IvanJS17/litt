import { describe, expect, it } from "vitest";
import { citationSourceRows } from "../../../word-addin/src/taskpane/components/assistant/message/CitationSourcesList";

// The «Citas» list at the end of a Word answer lists every cited source, as the web does: the count in
// «Registradas n citas» has to match its rows.
describe("citationSourceRows", () => {
    it("lists a citation that has no quoted text; it just cannot be located", () => {
        const rows = citationSourceRows([
            { ref: 1, filename: "Contrato.docx", document_id: "d1", quote: "la cláusula" },
            { ref: 2, filename: "Contrato.docx", document_id: "d1" },
            { ref: 3, filename: "Anexo.docx", document_id: "d2" },
        ]);
        expect(rows.map((row) => [row.label, row.entries])).toEqual([
            ["Contrato.docx", [{ ref: 1, quote: "la cláusula" }, { ref: 2, quote: "" }]],
            ["Anexo.docx", [{ ref: 3, quote: "" }]],
        ]);
    });

    it("still leaves out a citation that does not say where it comes from", () => {
        expect(citationSourceRows([{ ref: 1, quote: "texto" }])).toEqual([]);
    });
});
