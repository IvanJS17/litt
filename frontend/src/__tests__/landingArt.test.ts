// scripts/checkLandingArt.mjs guards what the start page's build publishes from public/portada/: the pictures
// must be the licensed set listed in landing/arte.sha256, and nothing else may sit at the folder's root (what
// lands there is served as is).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(__dirname, "../../scripts/checkLandingArt.mjs");
const scratch: string[] = [];
afterEach(() => {
    for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function check(root: string[], ...flags: string[]) {
    const dir = mkdtempSync(join(tmpdir(), "litt-portada-"));
    scratch.push(dir);
    for (const name of root) {
        if (name.endsWith("/")) mkdirSync(join(dir, name));
        else writeFileSync(join(dir, name), "x");
    }
    try {
        const out = execFileSync("node", [SCRIPT, "--dir", dir, ...flags], { encoding: "utf8", stdio: "pipe" });
        return { code: 0, text: out };
    } catch (error) {
        const failure = error as { status: number; stderr: string };
        return { code: failure.status, text: failure.stderr };
    }
}

describe("checkLandingArt", () => {
    it("accepts the root a build without the pictures has: the generated files and the fonts", () => {
        const result = check(["estilo.css", "app.js", "datos.js", "fonts/"]);
        expect(result.code).toBe(0);
    });

    it("fails on a file at the root that does not belong, with or without the pictures", () => {
        for (const stray of ["logo.png", "notas.txt", ".env", "extra/"]) {
            const result = check(["estilo.css", "app.js", "datos.js", "fonts/", stray]);
            expect(result.code, stray).toBe(1);
            expect(result.text).toContain(stray.replace("/", ""));
        }
        expect(check(["logo.png"], "--required").code).toBe(1);
    });

    it("still refuses a build with no pictures when they are required", () => {
        expect(check(["estilo.css", "app.js", "datos.js", "fonts/"], "--required").code).toBe(1);
    });
});
