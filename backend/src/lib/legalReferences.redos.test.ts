import { describe, expect, it } from "vitest";
import { expectLinearCost } from "../__tests__/helpers/linearCost";
import { legalReferences } from "./legalReferences";

// Results recorded from the implementation before the ReDoS rewrite of its patterns:
// the rewrite must not change them.
const CASES: [string, string[]][] = [
    ["artículo 5 de la Ley Federal del Trabajo",
        ["art:5"]],
    ["Art. 14 bis, fracción III, del artículo 123 constitucional",
        ["art:14bis", "art:14bis:fr:3", "art:123", "art:123:fr:3"]],
    ["artículos 1, 2 y 3 de la LFT; art. 10 a 12 del Código Civil",
        ["art:1", "art:2", "art:3", "art:10", "art:11", "art:12"]],
    ["fracciones I y II del artículo 7 de la Ley del Impuesto sobre la Renta",
        ["art:7", "art:7:fr:1", "art:7:fr:2"]],
    ["registro digital 2012345, registro no. 2023456 y registros núm: 2034567",
        ["registro:2012345", "registro:2023456", "registro:2034567"]],
    ["Registro Digital Nº: 2045678; registro  :  2056789",
        ["registro:2056789"]],
    ["tesis: 1a./J. 12/2020 y jurisprudencia aislada P./J. 5/2019",
        ["tesis:1a./j.12/2020", "tesis:jurisprudenciaaisladap./j.5/2019", "tesis:p./j.5/2019"]],
    ["Tesis aislada : I.3o.C.123 C, jurisprudencia 2a./J. 3/2021",
        ["tesis:i.3o.c.123", "tesis:jurisprudencia2a./j.3/2021", "tesis:2a./j.3/2021"]],
    ["\"Artículo 5\", (Ley de Amparo). «art. 6 de la Ley de Amparo», 'art. 7 CPEUM'.",
        ["art:5", "art:6", "art:7"]],
    ["art.\t5\t,\tfr.\tIV\t,\tdel\tart.\t6\tde\tla\tLey Federal del Trabajo",
        ["art:5", "art:5:fr:4", "art:6", "art:6:fr:4"]],
    ["(\"art. 8 de la Constitución.\") registros digitales 2099999",
        ["art:8", "registro:2099999"]],
    ["art. 9, de la Ley General de Salud y artículo 10 según la Ley Agraria",
        ["art:9", "art:10"]],
    ["artículo 5 según la ley",
        ["art:5"]],
    ["artículo 16 ley",
        ["art:16"]],
    ["artículo 3o. constitucional; artículo 17a del CFF",
        ["art:3", "art:17a"]],
];

describe("legalReferences pattern rewrite keeps the results", () => {
    it.each(CASES)("%j", (text, plain) => {
        expect([...legalReferences(text)]).toEqual(plain);
    });
});

describe("legalReferences on hostile input", () => {
    const BUDGET_MS = 200;
    const timed = (run: () => unknown): number => {
        const started = performance.now();
        run();
        return performance.now() - started;
    };

    it.each([
        ["registro followed by 50 000 tabs", "registro" + "\t".repeat(50_000) + "x"],
        ["tesis followed by 50 000 tabs", "tesis" + "\t".repeat(50_000) + "x"],
        ["article followed by 20 000 tabs", "art\u00edculo 5" + "\t".repeat(20_000) + "x"],
        ["fraction followed by 20 000 tabs", "art\u00edculo 5, fr." + "\t".repeat(20_000) + "x"],
        ["a word of 50 000 quotes and a letter", '"'.repeat(50_000) + "a"],
        ["a letter and 50 000 closing quotes", "ley a" + '"'.repeat(50_000) + "a"],
        ["article of the law, tabs between", "art\u00edculo 5" + " de".repeat(10) + "\t".repeat(20_000) + "x"],
    ])("%s stays linear", (_name, text) => {
        expect(timed(() => legalReferences(text))).toBeLessThan(BUDGET_MS);
    });
});

describe("rewritten heads match exactly what the previous patterns matched", () => {
    const OLD_REGISTRY = /\bregistros?(?:\s+digital(?:es)?)?\s*(?:(?:no\.?|num\.?|nums\.?|numeros?)\s*)?(?::\s*)?/g;
    const NEW_REGISTRY = /\bregistros?\s*(?:(?<=\s)digital(?:es)?\s*)?(?:(?:no\.?|num\.?|nums\.?|numeros?)\s*)?(?::\s*)?/g;
    const OLD_THESIS = /\b(?:tesis|jurisprudencias?)(?:\s+aisladas?)?\s*(?::\s*)?/g;
    const NEW_THESIS = /\b(?:tesis|jurisprudencias?)\s*(?:(?<=\s)aisladas?\s*)?(?::\s*)?/g;

    const matches = (re: RegExp, text: string): [number, number][] => {
        re.lastIndex = 0;
        const out: [number, number][] = [];
        for (let m = re.exec(text); m; m = re.exec(text)) {
            out.push([m.index, m[0].length]);
            if (m[0].length === 0) re.lastIndex += 1;
        }
        return out;
    };

    const generate = (seed: number, head: string[], tail: string[], count: number): string[] => {
        let state = seed >>> 0;
        const next = (n: number): number => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state % n;
        };
        const alphabet = [...head, " ", "\t", ...tail, "no.", "num", "n\u00fameros", ":", "123456", "x"];
        return Array.from({ length: count }, () =>
            Array.from({ length: 1 + next(8) }, () => alphabet[next(alphabet.length)]).join(""));
    };

    it.each([
        ["registry", OLD_REGISTRY, NEW_REGISTRY, ["registro", "registros"], ["digital", "digitales"]],
        ["thesis", OLD_THESIS, NEW_THESIS, ["tesis", "jurisprudencia", "jurisprudencias"], ["aislada", "aisladas"]],
    ] as const)("%s head: identical position and length on 60 000 strings", (_n, oldRe, newRe, head, tail) => {
        const strings = generate(20260508, [...head], [...tail], 60_000);
        expect(strings.length).toBe(60_000);
        let withMatch = 0;
        for (const text of strings) {
            const before = matches(oldRe, text);
            if (before.length > 0) withMatch += 1;
            expect(matches(newRe, text), JSON.stringify(text)).toEqual(before);
        }
        expect(withMatch).toBeGreaterThan(10_000);
    });

    it("does not read digital glued to the word", () => {
        expect(matches(NEW_REGISTRY, "registrodigital 5")).toEqual(matches(OLD_REGISTRY, "registrodigital 5"));
        expect(matches(NEW_REGISTRY, "registrosdigitales 5")).toEqual(matches(OLD_REGISTRY, "registrosdigitales 5"));
    });
});

describe("registry head on tabs followed by a near miss", () => {
    it("stays linear", () => {
        // Cost against input size, not a time: the bound is a wide multiple of what the
        // 1 000-tab run projects to 50 000, so a busy machine passes and a quadratic one does not.
        expectLinearCost((n) => legalReferences("registro" + "\t".repeat(n) + "digitax"), { small: 1_000, large: 50_000 });
    });
});

// CodeQL alert 76: every pattern read through sticky() starts with `^`.
describe("anchored sticky patterns stay linear", () => {
    // Each case builds its text from a size n (tabs, digits or dotted pairs), so the cost is
    // compared between 1 000 and 50 000 instead of against a time that depends on the machine.
    it.each([
        ["list separator", (t: string) => "artículo 5" + t + ", y 6"],
        ["list separator, word form", (t: string) => "artículo 5" + t + " y 6"],
        ["range separator", (t: string) => "artículo 5" + t + " a 7"],
        ["fraction after the article", (t: string) => "artículo 5" + t + ", fracción II"],
        ["fraction of the article", (t: string) => "fracción II" + t + ", del artículo 6"],
        ["thesis subject", (t: string) => "tesis I.3o.C.123" + t + "C, y I.4o.C.5 C"],
        ["law separator", (t: string) => "artículo 5" + t + "de la Ley Federal del Trabajo"],
        ["constitutional adjective", (t: string) => "artículo 5" + t + "constitucional" + t + "local"],
        ["law written bare", (t: string) => "artículo 5" + t + "(lft"],
        ["near misses", (t: string) => "artículo 5" + t + "x"],
    ])("%s on 50 000 characters stays linear", (_name, build) => {
        expectLinearCost((n) => legalReferences(build("\t".repeat(n))), { small: 1_000, large: 50_000 });
    });

    it.each([
        ["long digits", (n: number) => "tesis " + "0".repeat(n) + "/x"],
        ["long digits, registry", (n: number) => "registro " + "0".repeat(n)],
        ["long dotted run", (n: number) => "tesis " + "0.".repeat(n / 2) + "x"],
    ])("%s on 50 000 characters stays linear", (_name, build) => {
        expectLinearCost((n) => legalReferences(build(n)), { small: 1_000, large: 50_000 });
    });
});
