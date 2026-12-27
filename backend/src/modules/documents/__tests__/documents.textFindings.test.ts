import { describe, expect, it } from "vitest";
import { expectLinearCost } from "../../../__tests__/helpers/linearCost";
import { companyNamesIn, companyNameVariants } from "../documents.companyNames";
import { datesIn, readTextFindings, underscoreRunsIn } from "../documents.textFindings";

const namesOf = (text: string) => new Map(companyNamesIn(text).map((name) => [name, 1]));

describe("the searches of a document's text", () => {
    it("puts each bracket, underscore run and date in one class, at its edges", () => {
        const found = readTextFindings([
            "Firma [•] y [●], casilla [ ], línea [__________] y [Anexo [•] final].",
            "Nombre: [Nombre del Cliente] [NOTA: confirmar], notas [1] y [12, 13].",
            "Firma: ______ y ___ pero __ no.",
            "El 15 de marzo de 2027, el 15/03/2027 y el 2027-03-15.",
            "Vence el 03/04/2027 o el 31 de febrero de 2027; folio 115/03/2027.",
        ]);

        // Signs only; of nested brackets, the innermost.
        expect(found.placeholders.map((p) => [p.text, p.count])).toEqual([["[•]", 2], ["[●]", 1], ["[ ]", 1], ["[__________]", 1]]);
        expect(found.bracketed_texts.map((t) => t.text)).toEqual(["[Nombre del Cliente]", "[NOTA: confirmar]"]);
        expect(found.bracketed_numbers).toBe(2);
        // The underscores of a marker are not counted again.
        expect(found.underscore_runs).toBe(2);
        expect(found.dates).toEqual([
            { date: "2027-03-15", forms: ["15 de marzo de 2027", "15/03/2027", "2027-03-15"].map((text) => ({ text, count: 1 })), forms_not_shown: 0 },
        ]);
        expect(found.unread_dates.map((d) => d.text)).toEqual(["03/04/2027", "31 de febrero de 2027"]);
    });

    it("groups the names that differ only in how they are written, and says in what", () => {
        const { total, groups } = companyNameVariants([
            { document_id: "a", names: namesOf("Contrato con la sociedad Comercializadora Alfa, S.A. de C.V., en adelante.") },
            { document_id: "b", names: namesOf("COMERCIALIZADORA ALFA SA DE CV") },
            // One letter apart is another name, and a short ending without its dots is not one.
            { document_id: "c", names: namesOf("Comercializadora Alba, S.A. de C.V.") },
            { document_id: "d", names: namesOf("Servicios Beta SAS") },
        ]);

        expect(total).toBe(1);
        expect(groups).toEqual([
            {
                differs: ["capitals", "punctuation"],
                forms: [
                    { written: "Comercializadora Alfa, S.A. de C.V.", documents: [{ document_id: "a", count: 1 }] },
                    { written: "COMERCIALIZADORA ALFA SA DE CV", documents: [{ document_id: "b", count: 1 }] },
                ],
                forms_not_shown: 0,
            },
        ]);
        expect(companyNamesIn("Servicios Beta SAS")).toEqual([]);
    });

    const size = { small: 4_000, large: 128_000 };
    it("reads brackets, and numbers the appearances of a marker, at a cost linear in the text", () => {
        expectLinearCost((n) => readTextFindings(["[".repeat(n)]), size);
        expectLinearCost((n) => readTextFindings(["[a".repeat(n / 2)]), size);
        expectLinearCost((n) => readTextFindings(["[•]".repeat(n / 3)]), size);
        expectLinearCost((n) => readTextFindings(Array<string>(n / 4).fill("[•] ")), size);
    });

    it("counts underscore runs at a linear cost", () => {
        expectLinearCost((n) => underscoreRunsIn("__ ".repeat(n / 3)), size);
        expectLinearCost((n) => underscoreRunsIn("_".repeat(n)), size);
    });

    it("finds dates at a linear cost", () => {
        for (const unit of ["1 de ", "de de ", "12/", "1-1-"]) expectLinearCost((n) => datesIn(unit.repeat(n / unit.length)), size);
        expectLinearCost((n) => datesIn(`1${" ".repeat(n)}de`), size);
    });

    it("finds company names at a linear cost", () => {
        for (const unit of ["S.", "de S.A. ", "x,S.A.,", "A, "]) expectLinearCost((n) => companyNamesIn(unit.repeat(n / unit.length)), size);
        expectLinearCost((n) => companyNamesIn(`${"de ".repeat(n / 3)}S.A.`), size);
        expectLinearCost((n) => companyNamesIn(`Alfa${",".repeat(n)} S.A.`), size);
    });
});
