// Assembles the public start page (`/`) from frontend/landing/: plain HTML, CSS and JavaScript, no framework.
//
//   node scripts/buildLanding.mjs [--out <dir>] [--check]
//
// Writes  <out>/public/portada/{estilo.css,app.js,datos.js}  and  <out>/src/landing/portada.generated.ts
// (<out> is frontend/ by default). --check writes nothing and fails when the files on disk are stale.
//
// `{{key}}`        text from textos.es-MX.json, the only source of the page's wording
// `{{key|cuerpo}}` everything but the last sentence · `{{key|fin}}` the last one
// `{{> name}}`     partes/name.html
// `{{@name}}`      a value of the build (below) or of the request: the __LITT_…__ tokens, filled in by the route
//
// The artwork is NOT in this repository: its licence does not allow publishing the pieces as files. arte.sha256
// lists them; scripts/checkLandingArt.mjs compares the ones the production build brings in against that list.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LANDING = path.join(FRONTEND, "landing");
const ROOT = "/portada/";
const args = process.argv.slice(2);
const out = args.includes("--out") ? path.resolve(args[args.indexOf("--out") + 1]) : FRONTEND;
const read = (file) => readFileSync(path.join(LANDING, file), "utf8");

const texts = JSON.parse(read("textos.es-MX.json"));
/** A hard space before "%", so a figure never leaves its sign on the next line. */
const typography = (text) => text.replace(/(\d) %/g, "$1\u00a0%");
const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const missing = new Set();

function text(key) {
    const [name, part] = key.trim().split("|");
    const value = texts[name];
    if (value === undefined) {
        missing.add(name);
        return "";
    }
    if (Array.isArray(value)) return value.map((item) => `<li>${escapeHtml(typography(item))}</li>`).join("");
    if (!part) return escapeHtml(typography(value));
    const flat = value.replace(/\s*\n+\s*/g, " ").trim();
    const body = flat.replace(/\.+$/, "");
    const cut = flat.slice(-60).includes("? ") ? Math.max(body.lastIndexOf(". "), flat.lastIndexOf("? ")) : body.lastIndexOf(". ");
    return escapeHtml(typography(part === "cuerpo" ? flat.slice(0, cut + 1) : flat.slice(cut + 2)));
}

function assemble(source, values) {
    let html = source;
    while (html.includes("{{>")) html = html.replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, name) => read(`partes/${name}.html`));
    return html
        .replace(/\{\{@([\w.-]+)\}\}/g, (all, name) => {
            if (!(name in values)) missing.add("@" + name);
            return values[name] ?? "";
        })
        .replace(/\{\{([^}>]+)\}\}/g, (_, key) => text(key))
        .replace(/\b(src|href)="(art|fonts)\//g, `$1="${ROOT}$2/`);
}

const join = (dir) => readdirSync(path.join(LANDING, dir)).filter((file) => file.endsWith(`.${dir}`)).sort().map((file) => read(`${dir}/${file}`)).join("\n");
const css = join("css");
const js = join("js");
const data = `window.T=${JSON.stringify(Object.fromEntries(Object.entries(texts).map(([key, value]) => [key, Array.isArray(value) ? value.map(typography) : typography(value)])))};\nwindow.ARTE=${read("medidas.json").trim()};\n`;
const version = createHash("sha256").update(css).update(js).update(data).digest("hex").slice(0, 10);
const html = assemble(read("pagina.html"), {
    raiz: ROOT,
    v: `?v=${version}`,
    robots: "index, follow",
    cabeza: assemble(read("cabeza.html"), { raiz: ROOT, jsonld: "__LITT_JSONLD__", nonce: "__LITT_NONCE__" }),
    nonce: "__LITT_NONCE__",
    "entrar.href": "__LITT_ENTER_HREF__",
    "entrar.texto": "__LITT_ENTER_LABEL__",
    fuente: "__LITT_SOURCE_HREF__",
    sitio: "",
});
if (missing.size) {
    console.error(`landing: missing texts or values: ${[...missing].join(", ")}`);
    process.exit(1);
}

const files = {
    "public/portada/estilo.css": css,
    "public/portada/app.js": js,
    "public/portada/datos.js": data,
    "src/landing/portada.generated.ts": `// Written by scripts/buildLanding.mjs from frontend/landing/. Do not edit.\nexport const PORTADA_HTML = ${JSON.stringify(html)};\n`,
};
let stale = 0;
for (const [name, content] of Object.entries(files)) {
    const file = path.join(out, name);
    if (args.includes("--check")) {
        let current = null;
        try {
            current = readFileSync(file, "utf8");
        } catch {
            /* not written yet */
        }
        if (current !== content) {
            stale += 1;
            console.error(`landing: ${name} is stale; run node scripts/buildLanding.mjs`);
        }
        continue;
    }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
}
if (stale) process.exit(1);
console.log(`landing: ${Object.keys(files).length} files, version ${version}`);
