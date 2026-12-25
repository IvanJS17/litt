// Is the start page's artwork complete? Compares public/portada/art/ and public/portada/og.png with landing/arte.sha256.
//
//   node scripts/checkLandingArt.mjs [--required] [--dir <public/portada>]
//
// The pieces are licensed artwork that may be shown on the site but not published as files, so they are not in this
// repository; the production build copies them in (frontend/Dockerfile, deploy/prod/README.md). Without --required a
// build with no artwork at all is accepted, with a warning: the page works and shows no pictures. An incomplete or
// different set always fails, and so does anything else at the root of public/portada/: what lands there is
// published, and only the generated page files, the fonts and the pictures belong.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dir = args.includes("--dir") ? path.resolve(args[args.indexOf("--dir") + 1]) : path.join(FRONTEND, "public/portada");
const ROOT_ALLOWED = new Set(["og.png", "art", "fonts", "estilo.css", "app.js", "datos.js"]);
const wanted = readFileSync(path.join(FRONTEND, "landing/arte.sha256"), "utf8").trim().split("\n").map((line) => line.split(/\s+/));
const present = wanted.filter(([, name]) => existsSync(path.join(dir, name)));

const stray = existsSync(dir) ? readdirSync(dir).filter((name) => !ROOT_ALLOWED.has(name)) : [];
if (stray.length) {
    console.error(`landing: not allowed at the root of public/portada/ (it would be published): ${stray.sort().join(", ")}`);
    process.exit(1);
}

if (!present.length) {
    const say = `landing: no artwork (0 of ${wanted.length}); the start page will show no pictures`;
    if (args.includes("--required")) {
        console.error(say);
        process.exit(1);
    }
    console.warn(say);
    process.exit(0);
}
const wrong = wanted.filter(([sha, name]) => !existsSync(path.join(dir, name)) || createHash("sha256").update(readFileSync(path.join(dir, name))).digest("hex") !== sha).map(([, name]) => name);
const names = new Set(wanted.map(([, name]) => name));
const extra = (existsSync(path.join(dir, "art")) ? readdirSync(path.join(dir, "art")) : []).map((name) => `art/${name}`).filter((name) => !names.has(name));
if (wrong.length || extra.length) {
    console.error(`landing: artwork does not match landing/arte.sha256: ${[...wrong.map((name) => `missing or different ${name}`), ...extra.map((name) => `not listed ${name}`)].join("; ")}`);
    process.exit(1);
}
console.log(`landing: artwork complete, ${wanted.length} files`);
