// The synthetic numbered contract (invented parties) the paragraph and comment op tests edit.
import { AlignmentType, Document, LevelFormat, Packer, Paragraph, TextRun } from "docx";

export const CLAUSES = ["Uno alfa. El arrendatario pagará la renta.", "Dos beta. El arrendador entregará el inmueble.", "Tres gamma. Las partes se someten a Monterrey."];

/** Title (plain, centered), three numbered clauses (level 0) with a sub-item (level 1) under the first, a plain closing paragraph. */
export async function numberedContract(): Promise<Buffer> {
    const numbering = {
        config: [{ reference: "c", levels: [
            { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT },
            { level: 1, format: LevelFormat.LOWER_LETTER, text: "(%2)", alignment: AlignmentType.LEFT },
        ] }],
    };
    const clause = (text: string, level = 0) => new Paragraph({ numbering: { reference: "c", level }, children: [new TextRun({ text, font: "Arial", size: 22 })] });
    return Packer.toBuffer(new Document({
        numbering,
        sections: [{ children: [
            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun("CONTRATO DE ARRENDAMIENTO")] }),
            clause(CLAUSES[0]),
            clause("Sub alfa. Pago puntual.", 1),
            clause(CLAUSES[1]),
            clause(CLAUSES[2]),
            new Paragraph({ spacing: { after: 240 }, children: [new TextRun("Leído el contrato, lo firman las partes.")] }),
        ] }],
    }));
}
