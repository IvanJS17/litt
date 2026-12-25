import { describe, expect, it } from "vitest";
import { checkAskedFilename, finalExportFilenames, MAX_EXPORT_FILENAME_CHARS } from "../exportFilename";

const one = (asked: string | undefined, current = "Contrato.docx", fileType: string | null = "docx") =>
    finalExportFilenames([{ asked, current, fileType }])[0];

describe("an asked-for file name", () => {
    it("is taken without the spaces around it", () => {
        expect(checkAskedFilename("  Alfa - Contrato 01  ")).toEqual({ ok: true, name: "Alfa - Contrato 01" });
        expect(checkAskedFilename("Demanda de Parte A (v2).docx")).toEqual({ ok: true, name: "Demanda de Parte A (v2).docx" });
    });

    it("counts characters, not UTF-16 units", () => {
        expect(MAX_EXPORT_FILENAME_CHARS).toBe(200);
        expect(checkAskedFilename("𝔸".repeat(200)).ok).toBe(true);
        expect(checkAskedFilename("𝔸".repeat(201)).ok).toBe(false);
        expect(checkAskedFilename("a".repeat(200)).ok).toBe(true);
        expect(checkAskedFilename("a".repeat(201)).ok).toBe(false);
    });

    it.each(["", "   ", ".", "..", "Alfa.", "a/b", "a\\b", "a:b", "a*b", "a?b", 'a"b', "a<b", "a>b", "a|b", "a\u0000b", "a\nb", "a\u007fb", "a\ud800b"])(
        "is refused, with the rule, when it is %j",
        (name) => {
            const checked = checkAskedFilename(name);
            expect(checked).toMatchObject({ ok: false });
            expect((checked as { rule: string }).rule.length).toBeGreaterThan(0);
        },
    );

    // Characters that are not seen: a text-direction mark makes a name read as another one, and two names that look
    // the same would be two files.
    it.each(["Contrato\u202excod", "Alfa\u200bBeta", "Al\ufefffa", "Alfa\u2066Beta", "Al\u00adfa"])("is refused when it carries an invisible character: %j", (name) => {
        expect(checkAskedFilename(name)).toMatchObject({ ok: false, rule: expect.stringContaining("invisible") });
    });

    it.each(["CON", "con.docx", "Prn", "aux.pdf", "NUL.tar.gz", "COM1", "com9.docx", "LPT1", "lpt9.pdf", "CON .docx"])("is refused when it is the reserved name %j", (name) => {
        expect(checkAskedFilename(name)).toMatchObject({ ok: false, rule: expect.stringContaining("reserved") });
    });

    it.each(["CONTRATO", "Acta con anexos", "COM0", "COM10", "LPT", "nulidad.docx", "Alfa.con"])("is accepted when it only looks like one: %j", (name) => {
        expect(checkAskedFilename(name).ok).toBe(true);
    });
});

describe("the final names of a list", () => {
    it("adds the extension of the file that leaves, and leaves one that is already there", () => {
        expect(one("Alfa 01")).toBe("Alfa 01.docx");
        expect(one("Alfa 01.DOCX")).toBe("Alfa 01.DOCX");
        expect(one("Alfa 01.pdf")).toBe("Alfa 01.pdf.docx");
        expect(one("Anexo 3.1", "escaneo.pdf", "pdf")).toBe("Anexo 3.1.pdf");
        // A variant is a Word file, and an asked-for name gets no variant suffix.
        expect(one("Alfa 01", "Contrato (copia limpia).docx", "docx")).toBe("Alfa 01.docx");
        // With no known type, the stored name's extension.
        expect(one("Alfa", "nota.md", null)).toBe("Alfa.md");
        expect(one("Alfa", "sin extension", null)).toBe("Alfa");
    });

    it("keeps the current name when none is asked for", () => {
        expect(one(undefined, "Contrato (con motivos).docx")).toBe("Contrato (con motivos).docx");
    });

    it("numbers repeated names across the whole list, ignoring capitals", () => {
        expect(
            finalExportFilenames([
                { current: "Contrato.docx", fileType: "docx" },
                { current: "contrato.docx", fileType: "docx" },
                { asked: "CONTRATO", current: "Otro.docx", fileType: "docx" },
                { asked: "Contrato (2)", current: "Beta.docx", fileType: "docx" },
                { asked: "Contrato", current: "escaneo.pdf", fileType: "pdf" },
            ]),
        ).toEqual(["Contrato.docx", "contrato (2).docx", "CONTRATO (3).docx", "Contrato (2) (2).docx", "Contrato.pdf"]);
    });
});
