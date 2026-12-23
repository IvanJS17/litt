// The DOCX editor must not make network requests of its own: documents are
// confidential, so even a font lookup would tell a third party what is being
// opened (ledger §16.3 "DOCX viewer and editor"). Fonts come from
// @docx-editor.dev/fonts (packaged files bundled with the app). This guards
// the two ways that could change: importing an opt-in subpath that fetches
// (`fonts/google`, and `fonts/emoji` since 2.45), and an editor release that
// starts to fetch from a CDN.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..", "..");
const repo = resolve(root, "..");

function sources(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) sources(path, out);
        else if (/\.(tsx?|mjs|cjs|js)$/.test(name) && !path.endsWith("docxEditorNetwork.test.ts")) out.push(path);
    }
    return out;
}

const editorDist = (name: string) => join(root, "node_modules", "@docx-editor.dev", name, "dist");
const CDN = /cdn\.jsdelivr|fonts\.googleapis|fonts\.gstatic|unpkg\.com|cdnjs/;
/** Every script and stylesheet under `dist`, in its subfolders too. */
const shipped = (dist: string) =>
    (readdirSync(dist, { recursive: true }) as string[]).filter((file) => /\.(js|cjs|mjs|css)$/.test(file));
// Every subpath of the fonts package but its root is opt-in, and several load code that names a CDN
// (`google`; since 2.45 also `emoji`, `server` and the command line).
const OPT_IN_FONTS = /@docx-editor\.dev\/fonts\/[a-z]/;

/** The files of `dist` that loading `entries` loads, following relative imports. */
function reachable(dist: string, entries: string[]): string[] {
    const seen = new Set<string>();
    const todo = entries.map((entry) => join(dist, entry));
    for (let file = todo.pop(); file; file = todo.pop()) {
        const name = relative(dist, file);
        if (seen.has(name)) continue;
        seen.add(name);
        const imports = readFileSync(file, "utf8").matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](\.\.?\/[^'"]+)['"]/g);
        for (const [, path] of imports) todo.push(join(dirname(file), path!));
    }
    return [...seen];
}

describe("DOCX editor makes no network requests of its own", () => {
    it("imports the fonts package by its root only, never an opt-in source", () => {
        const offenders = [
            ...sources(join(root, "src")),
            ...sources(join(repo, "packages")),
            ...sources(join(root, "docx-roundtrip")),
            // Nor does the editor itself load one.
            ...sources(editorDist("core")),
            ...sources(editorDist("react")),
        ].filter((file) => OPT_IN_FONTS.test(readFileSync(file, "utf8")));
        expect(offenders).toEqual([]);
    });

    it.each(["core", "react", "fonts", "i18n"].filter((name) => existsSync(editorDist(name))))(
        "@docx-editor.dev/%s fetches from no CDN or font service in what the app loads",
        (name) => {
            const dist = editorDist(name);
            // Of the fonts package the app and the editor load the root alone (the test above).
            const files = name === "fonts" ? reachable(dist, ["index.js", "index.cjs"]) : shipped(dist);
            expect(files.length).toBeGreaterThan(0);
            const offenders = files.filter((file) => CDN.test(readFileSync(join(dist, file), "utf8")));
            expect(offenders).toEqual([]);
        },
    );
});

describe("PPTX viewer makes no network requests of its own", () => {
    it.each(["core", "react", "i18n"])(
        "@pptx-editor.dev/%s fetches from no CDN or font service",
        (name) => {
            const dist = join(root, "node_modules", "@pptx-editor.dev", name, "dist");
            const files = shipped(dist);
            expect(files.length).toBeGreaterThan(0);
            const offenders = files.filter((file) => CDN.test(readFileSync(join(dist, file), "utf8")));
            expect(offenders).toEqual([]);
        },
    );
});
