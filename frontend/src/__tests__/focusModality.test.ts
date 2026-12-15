import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { authInputUIClassName } from "@mike/ui";

const repoRoot = resolve(process.cwd(), "..");
const read = (path: string) => readFileSync(resolve(repoRoot, path), "utf8");

describe("the keyboard-only focus ring", () => {
    it("keeps the grey border on focus, so a click leaves no amber 1px border", () => {
        // InputUI draws `focus-visible:border-ring` (amber); this class wins over it.
        expect(authInputUIClassName.split(/\s+/)).toEqual(
            expect.arrayContaining([
                "keyboard-focus-ring",
                "focus-visible:border-gray-200",
                "focus-visible:ring-2",
                "focus-visible:ring-focus",
            ]),
        );
    });

    it.each(["frontend/src/app/globals.css", "word-addin/src/taskpane/styles.css"])(
        "%s clears the ring of the field and of the container that draws it",
        (path) => {
            const css = read(path);
            expect(css).toContain(
                ':root[data-input-modality="pointer"] .keyboard-focus-ring:focus-visible,',
            );
            expect(css).toContain(
                ':root[data-input-modality="pointer"] .keyboard-focus-ring:has(:focus-visible) {',
            );
        },
    );

    it("draws the playbook clause ring once, on the card and not on its field", () => {
        const form = read("frontend/src/app/components/playbooks/PlaybookRuleForm.tsx");
        expect(form).toMatch(/CLAUSE_TILE_CLASS =\s*"keyboard-focus-ring [^"]*has-\[textarea:focus-visible\]:ring-focus/);
        expect(form).toContain("focus:border-transparent focus-visible:ring-0");
        expect(form).not.toContain("focus:ring-0");
    });
});
