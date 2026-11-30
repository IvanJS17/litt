import { describe, expect, it } from "vitest";
import { PROMPT_LINE_MAX, promptLine } from "../promptLine";

// The earlier implementation, kept to show the output is the same for every value within the maximum.
const earlier = (value: string, max: number) => [...value.replace(/[\p{Cc}\u2028\u2029]/gu, " ")].slice(0, max).join("");

describe("promptLine", () => {
    it("leaves an ordinary value untouched", () => {
        expect(promptLine("Contrato de arrendamiento – Ñandú 😀  (2026)", 160)).toBe("Contrato de arrendamiento – Ñandú 😀  (2026)");
    });

    it.each(["\n", "\r", "\r\n", "\u0085", "\u2028", "\u2029", "\v", "\f", "\t", "\u0000", "\u001b", "\u007f"])(
        "turns %j into spaces so the value stays on one line",
        (character) => {
            const out = promptLine(`a${character}b`, 160);
            expect(out).toMatch(/^a +b$/);
            expect(out).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
        },
    );

    it("cuts on a code-point boundary", () => {
        expect(promptLine("ab😀cd", 3)).toBe("ab😀");
        expect(promptLine("a😀", 2)).toBe("a😀");
        expect(promptLine("😀😀😀", 2)).toBe("😀😀");
        expect(promptLine("abc", 3)).toBe("abc");
    });

    it("gives the same result as before for values within and beyond the maximum", () => {
        let seed = 12345;
        const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
        const pool = ["a", "Z", " ", "ñ", "😀", "\n", "\r", "\t", "\u0085", "\u2028", "\u2029", "\u0000", "\u007f", "–", "\u200b"];
        for (let i = 0; i < 2000; i++) {
            const value = Array.from({ length: next() % 40 }, () => pool[next() % pool.length]).join("");
            const max = 1 + (next() % 30);
            expect(promptLine(value, max)).toBe(earlier(value, max));
        }
    });

    it("accepts only a positive safe integer as the maximum", () => {
        for (const bad of [Infinity, 0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
            expect(() => promptLine("a", bad)).toThrow(RangeError);
        }
        expect(PROMPT_LINE_MAX).toBe(8_000);
    });

    it.each([200, PROMPT_LINE_MAX])("costs what the maximum costs, not what the value costs (max %d)", (max) => {
        const huge = "a\n".repeat(25_000_000);
        const started = performance.now();
        const out = promptLine(huge, max);
        // A ceiling for a busy machine, not the proof: without the first cut this took many seconds.
        expect(performance.now() - started).toBeLessThan(2_000);
        expect(out).toBe("a ".repeat(max / 2));
    });
});
