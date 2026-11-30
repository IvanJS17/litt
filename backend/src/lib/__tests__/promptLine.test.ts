import { describe, expect, it } from "vitest";
import { promptLine } from "../promptLine";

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
});
