import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Focus rings are amber (`ring-focus`), never grey: a grey ring on the grey
// field is 1.26:1 in the light theme, under the 3:1 WCAG 1.4.11 asks for
// (docs/design-system.md, "Accessibility baseline"). The Tailwind variants
// that draw a ring on focus must not pair with a `ring-gray-*` color, in the
// web app, the shared packages or the Word add-in.

const repoRoot = resolve(process.cwd(), "..");
const ROOTS = ["frontend/src", "packages", "word-addin/src"];
const EXTENSIONS = /\.(?:ts|tsx|css)$/;
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", ".next"]);

// `focus:`, `focus-visible:` and `focus-within:`, with or without other
// variants in front of them (`dark:`, `md:`, `group-hover:`).
const GREY_FOCUS_RING = /\b(?:focus|focus-visible|focus-within):ring-gray-/g;

function sources(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        if (SKIPPED_DIRS.has(name)) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) out.push(...sources(path));
        else if (EXTENSIONS.test(name) && !/\.test\.[tj]sx?$/.test(name)) {
            out.push(path);
        }
    }
    return out;
}

describe("focus ring color", () => {
    const files = ROOTS.flatMap((root) => sources(resolve(repoRoot, root)));

    it("scans the three source trees", () => {
        expect(files.length).toBeGreaterThan(100);
        expect(files.some((file) => file.endsWith("AuthStylesUI.ts"))).toBe(true);
        expect(
            files.some((file) => file.includes("word-addin/src/taskpane")),
        ).toBe(true);
    });

    it("never draws a grey ring on focus", () => {
        const offenders = files.flatMap((file) =>
            readFileSync(file, "utf8")
                .split("\n")
                .flatMap((line, index) =>
                    line.match(GREY_FOCUS_RING)
                        ? [`${relative(repoRoot, file)}:${index + 1}`]
                        : [],
                ),
        );
        expect(offenders).toEqual([]);
    });

    it("detects the grey ring it forbids", () => {
        for (const bad of [
            "focus:ring-gray-300/45",
            "focus-visible:ring-gray-400",
            "md:focus-within:ring-gray-300",
        ]) {
            expect(bad.match(GREY_FOCUS_RING), bad).not.toBeNull();
        }
        expect("focus-visible:ring-focus ring-gray-900/10".match(GREY_FOCUS_RING)).toBeNull();
    });
});
