// One class rule (R1): text that goes into a Word file's XML never carries a
// character XML 1.0 cannot hold, whatever the kind of edit. Every kind is
// checked at its own entry point and the op itself refuses what slips past.
import { describe, expect, it } from "vitest";
import {
    validateCommentEdit,
    validateFormatEdit,
    validateParagraphEdit,
    validateTextEdit,
} from "../docxEditInput";
import { runDocxEdit } from "../docxEdit";

// U+0000–U+0008, U+000B, U+000C, U+000E–U+001F, U+FFFE, U+FFFF, lone surrogates.
const BAD: [string, string][] = [
    ["NUL", "a\u0000b"],
    ["U+0008", "a\u0008b"],
    ["VT", "a\u000bb"],
    ["FF", "a\u000cb"],
    ["U+000E", "a\u000eb"],
    ["U+001F", "a\u001fb"],
    ["U+FFFE", "a\ufffeb"],
    ["U+FFFF", "a\uffffb"],
    ["lone high surrogate", "a\ud83db"],
    ["lone low surrogate", "a\ude00b"],
    ["high surrogate at the end", "ab\ud83d"],
];
const GOOD = ["plain", "tab\tand é ñ", "emoji 😀 pair", "U+FFFD \ufffd", "NBSP\u00a0", "C1 U+0085\u0085"];

describe("every edit kind refuses text XML 1.0 cannot carry, with a reason the model can act on", () => {
    for (const [name, bad] of BAD) {
        it(`comment text with ${name}`, () => {
            const checked = validateCommentEdit({ anchor: "Primera", text: bad });
            expect(checked.ok).toBe(false);
            if (!checked.ok) expect(checked.reason).toMatch(/cannot hold|control characters/i);
        });
        it(`paragraph insert text with ${name}`, () => {
            const checked = validateParagraphEdit({ op: "insert_after", anchor: "Primera", text: bad });
            expect(checked.ok).toBe(false);
            if (!checked.ok) expect(checked.reason).toMatch(/U\+[0-9A-F]{4}|control characters/);
        });
        it(`substitution replacement with ${name}`, () => {
            const checked = validateTextEdit({ find: "Primera", replace: bad });
            expect(checked.ok).toBe(false);
            if (!checked.ok) expect(checked.reason).toMatch(/U\+[0-9A-F]{4} at position/);
        });
        it(`font family with ${name}`, () => {
            const checked = validateFormatEdit({ paragraph: "Primera", font_family: bad });
            expect(checked.ok).toBe(false);
        });
    }

    for (const text of GOOD) {
        it(`still accepts ${JSON.stringify(text)} everywhere`, () => {
            expect(validateCommentEdit({ anchor: "Primera", text }).ok).toBe(true);
            expect(validateParagraphEdit({ op: "insert_after", anchor: "Primera", text }).ok).toBe(true);
            expect(validateTextEdit({ find: "Primera", replace: text }).ok).toBe(true);
        });
    }

    it("a substitution may be empty (a deletion) and keeps its context", () => {
        const checked = validateTextEdit({ find: "Primera", replace: "", context_before: "x" });
        expect(checked).toEqual({ ok: true, edit: expect.objectContaining({ find: "Primera", replace: "" }) });
    });

    it("the op itself refuses a request that carries such text, before it opens the file", async () => {
        const args = {
            kind: "edit" as const,
            author: "LiTT",
            edits: [{ find: "a", replace: "b\u0001", context_before: "", context_after: "" }],
            formats: [],
        };
        await expect(runDocxEdit(new ArrayBuffer(8), args)).rejects.toThrow(/cannot hold/);
        await expect(
            runDocxEdit(new ArrayBuffer(8), { kind: "edit", author: "LiTT", edits: [], formats: [], comments: [{ anchor: "a", text: "x\ud83d" }] }),
        ).rejects.toThrow(/cannot hold/);
        await expect(
            runDocxEdit(new ArrayBuffer(8), { kind: "edit", author: "LiTT", edits: [], formats: [], paragraphs: [{ op: "insert_after", anchor: "a", text: "x\uffff" }] }),
        ).rejects.toThrow(/cannot hold/);
        await expect(
            runDocxEdit(new ArrayBuffer(8), { kind: "edit", author: "LiTT", edits: [], formats: [{ paragraph: "a", font_family: "Ar\u0000ial" }] }),
        ).rejects.toThrow(/cannot hold/);
    });
});
