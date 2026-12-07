// Finds the routes that reach a primitive which destroys stored bytes, by their
// source, for any verb. A route is judged by what its handler calls, not by its
// path or its method: the bulk delete of the library is a POST.
//
// The primitives are the lowest functions that delete a document's rows and
// files, or a file in storage. A function that calls one is destroying too, and
// so is a function that calls that one (a fixed point over names), across the
// whole backend. A route whose handler text calls any destroying function is a
// destroying route. Names are matched as written: a clash can only add a route
// to the list (and a person must then classify it), never hide one.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const SRC = join(__dirname, "../..");

/** The lowest functions that remove document rows with their files (and a playbook's source files). A bare storage delete is not one: the replaced or scratch object of an edit is not a person's document being destroyed. */
export const PRIMITIVES = [
    "deleteCollectionDocuments",
    "deleteDocumentAndVersionFiles",
    "captureInlineDocumentCleanup",
    "deleteProjectsByIds",
    "removePlaybookObjects",
];

// A direct delete of a document or version row (the file cleanup follows from the row).
const DIRECT_DELETE = /from\(\s*["'`](documents|document_versions)["'`]\s*\)\s*\.delete\(/;

export function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sourceFiles(full);
        return /\.ts$/.test(name) && !/\.(test|d)\.ts$/.test(name) ? [full] : [];
    });
}

// The compiler API is not available to the tests (TypeScript 7), so the source is read as text: a function is the
// text from its declaration to the next declaration at the start of a line, a call is a name followed by "(".
const DEFINITION = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\(|function|\w+\s*=>)/gm;
const CALL = /\b(\w+)\s*\(/g;

const callsIn = (text: string) => new Set([...text.matchAll(CALL)].map((m) => m[1]));

const BOUNDARY = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\b/gm;

/** The text without comments, so an apostrophe in one is not read as a string. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

/** Every top-level function of a file with what it calls. */
function functionsOf(file: string): { name: string; calls: Set<string>; direct: boolean }[] {
    const text = withoutComments(readFileSync(file, "utf8"));
    const bounds = [...text.matchAll(BOUNDARY)].map((m) => m.index!);
    const out: { name: string; calls: Set<string>; direct: boolean }[] = [];
    for (const m of text.matchAll(DEFINITION)) {
        const next = bounds.find((b) => b > m.index!) ?? text.length;
        const body = text.slice(m.index!, next);
        out.push({ name: (m[1] ?? m[2])!, calls: callsIn(body), direct: DIRECT_DELETE.test(body) });
    }
    return out;
}

/** The names of every function that, directly or through others, reaches a primitive; `via` says through which call. */
export function destroyingFunctions(files = sourceFiles(SRC), via = new Map<string, string>(), barriers: ReadonlySet<string> = new Set()): Set<string> {
    // A routes file has router calls between its functions, which would be read as their bodies: routes are judged below.
    const all = files.filter((f) => !/\.routes\.ts$/.test(f)).flatMap(functionsOf);
    const destroying = new Set<string>(PRIMITIVES);
    for (let changed = true; changed; ) {
        changed = false;
        for (const { name, calls, direct } of all) {
            // A barrier is a function that only discards what its own operation just made: it is not followed.
            if (destroying.has(name) || barriers.has(name)) continue;
            const through = [...calls].find((c) => destroying.has(c));
            if (direct || through) {
                destroying.add(name);
                via.set(name, through ?? "a direct delete of a document row");
                changed = true;
            }
        }
    }
    return destroying;
}

const ROUTE_CALL = /\b(\w+)\.(get|post|put|patch|delete)\(\s*(["'`])([^"'`]*)\3/g;

/** The text of a call from its opening parenthesis to the matching one (strings and template text are skipped over). */
function callText(text: string, open: number): string {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'" || c === "`") {
            for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
        } else if (c === "(") depth++;
        else if (c === ")" && --depth === 0) return text.slice(open, i + 1);
    }
    return text.slice(open);
}

export type FoundRoute = { file: string; method: string; path: string; reaches: string[] };

/** The routes of the `*.routes.ts` files whose handlers call a destroying function, any verb. */
export function destroyingRoutes(modulesDir: string, destroying: ReadonlySet<string> = destroyingFunctions()): FoundRoute[] {
    const out: FoundRoute[] = [];
    for (const file of sourceFiles(modulesDir).filter((f) => /\.routes\.ts$/.test(f))) {
        const text = withoutComments(readFileSync(file, "utf8"));
        for (const m of text.matchAll(ROUTE_CALL)) {
            const body = callText(text, m.index! + m[0].indexOf("("));
            const reaches = [...callsIn(body)].filter((c) => destroying.has(c));
            if (reaches.length || DIRECT_DELETE.test(body))
                out.push({ file: relative(modulesDir, file), method: m[2], path: m[4], reaches });
        }
    }
    return out;
}
