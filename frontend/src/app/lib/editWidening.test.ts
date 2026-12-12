import { describe, expect, it } from "vitest";
import { widenSubstitution } from "./editWidening";

const widen = (deleted_text: string, inserted_text: string, context_before?: string, context_after?: string) =>
    widenSubstitution({ deleted_text, inserted_text, context_before, context_after });

describe("widenSubstitution: the card reads the change as a lawyer does", () => {
    it("widens a figure marked by its differing digits to the whole figure", () => {
        // The viewer marks «2,5» → «3,0»; the person decides on «$12,500.00» → «$13,000.00».
        expect(widen("2,5", "3,0", "La renta es de $1", "00.00 mensuales")).toEqual({ before: "$12,500.00", after: "$13,000.00" });
    });

    it("keeps the figure's own punctuation and drops the sentence's", () => {
        expect(widen("2,5", "3,0", "renta ($1", "00.00).")).toEqual({ before: "$12,500.00", after: "$13,000.00" });
        expect(widen("5", "6", "el 1", ", y")).toEqual({ before: "15", after: "16" });
        expect(widen("5", "6", "el 1", "!")).toEqual({ before: "15", after: "16" });
    });

    it("widens a word with accents and an interior difference", () => {
        expect(widen("ó", "o", "se termin", " el contrato")).toEqual({ before: "terminó", after: "termino" });
        expect(widen("n", "ñ", "la ca", "ón.")).toEqual({ before: "canón", after: "cañón" });
    });

    it("does not touch a substitution that already covers whole words, however many", () => {
        expect(widen("dos meses", "tres meses", "por ", " de plazo")).toEqual({ before: "dos meses", after: "tres meses" });
        expect(widen("os meses", "res meses", "d", " de plazo")).toEqual({ before: "dos meses", after: "dres meses" });
    });

    it("widens only the side that is glued to a word", () => {
        expect(widen("30", "60", "dentro de ", " días")).toEqual({ before: "30", after: "60" });
        expect(widen("30", "60", "dentro de 1", " días")).toEqual({ before: "130", after: "160" });
        expect(widen("0", "5", "dentro de ", "00 días")).toEqual({ before: "000", after: "500" });
    });

    it("leaves pure insertions and deletions at a word edge alone", () => {
        expect(widen("", "muy ", "es ", "importante")).toEqual({ before: "", after: "muy " });
        expect(widen(" muy", "", "es", " importante")).toEqual({ before: " muy", after: "" });
        expect(widen("", "s", "plazo", " fijo")).toEqual({ before: "plazo", after: "plazos" });
        expect(widen("s", "", "plazo", " fijo")).toEqual({ before: "plazos", after: "plazo" });
    });

    it("works with no context, and never widens across a very long run", () => {
        expect(widen("a", "b")).toEqual({ before: "a", after: "b" });
        const long = "x".repeat(80);
        expect(widen("1", "2", long, long)).toEqual({ before: "1", after: "2" });
    });
});
