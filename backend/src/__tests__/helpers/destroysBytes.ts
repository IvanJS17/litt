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
//
// Followed:
// - names across files, per file: a name a file imports (`import { x as y }`) is
//   followed through the module it comes from, through `export { x as y } from`,
//   `export { x as y }` of a local name, and any depth of those. An alias of one
//   file never renames a name in another;
// - the helpers declared inside a `.routes.ts` file (read up to the next router
//   call), also `const h = asyncRoute(async (req, res) => ...)`;
// - a handler passed by reference (`r.post("/x", named)`, `asyncRoute(named)`);
// - a route registered with an array of literal paths (`r.get(["/a", "/b"], h)`);
// - a linear `.route("/x").get(h).post(h2)` chain (one route per verb).
//
// Known limits (not followed): a raw storage delete (`deleteFile`) is NOT a
// primitive. It is also how edits, conversions, staged uploads and cleanup jobs
// drop their own scratch objects (documents.markdown/convert, uploads.sessions,
// playbooks.jobs, dbq cleanup), so counting it would flag every edit as a
// person's permanent delete. A route that deletes a document's bytes with a bare
// `deleteFile` and without a primitive is therefore not caught: review it by hand.
// Also not followed: a default-export rename, `export * from` barrels, an import
// from outside the backend source (a package or a path alias), `import * as ns`
// (ns.fn() reads as `fn`, which does match), paths or handlers held in a
// variable (`const paths = [...]; r.get(paths, h)`, `r.route(PATH)`), a handler
// picked at run time (`cond ? a : b` is read as both, `handlers[kind]` as none),
// a `.route()` chain broken across statements, `router.use(sub)` mounting (a
// sub-router file is scanned on its own), and functions built dynamically. The
// scan is textual (the compiler API is not available), so a form outside this
// list needs a person's review.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve as resolvePath } from "node:path";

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
const DEFINITION = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:asyncRoute\s*\(\s*)?(?:async\s*)?(?:\(|function|\w+\s*=>)/gm;
const CALL = /\b(\w+)\s*\(/g;

type Binding = { orig: string; from?: string };
/** What one file imports (local name -> where from) and exports under another name. */
type Scope = { imports: Map<string, Binding>; exports: Map<string, Binding> };
type Scopes = ReadonlyMap<string, Scope>;

const CLAUSE = /\b(import|export)\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/g;

function partsOf(clause: string): { name: string; as: string }[] {
    return clause.split(",").flatMap((part) => {
        const m = /^\s*(?:type\s+)?(\w+)(?:\s+as\s+(\w+))?\s*$/.exec(part);
        return m && m[1] !== "default" && m[2] !== "default" ? [{ name: m[1], as: m[2] ?? m[1] }] : [];
    });
}

/** The imports and renaming exports of every file, each kept to its own file. */
function scopesOf(files: string[]): Scopes {
    const scopes = new Map<string, Scope>();
    for (const file of files) {
        const scope: Scope = { imports: new Map(), exports: new Map() };
        const text = withoutComments(readFileSync(file, "utf8"));
        for (const m of text.matchAll(CLAUSE))
            for (const { name, as } of partsOf(m[2])) {
                if (m[1] === "import") scope.imports.set(as, { orig: name, from: m[3] });
                else if (as !== name) scope.exports.set(as, { orig: name, from: m[3] });
            }
        scopes.set(file, scope);
    }
    return scopes;
}

/** The source file a relative module specifier names, if it is one of the known files. */
function moduleOf(file: string, spec: string | undefined, scopes: Scopes): string | null {
    if (!spec || !spec.startsWith(".")) return null;
    const base = resolvePath(dirname(file), spec).replace(/\.[jt]s$/, "");
    return [`${base}.ts`, join(base, "index.ts")].find((c) => scopes.has(c)) ?? null;
}

/**
 * The name a call in `file` has where it is declared: the file's own imports are followed to the module they
 * name, and there through its renaming exports (`export { x as y }`, with or without `from`), to any depth (a cycle stops at the repeat).
 */
function resolve(name: string, file: string, scopes: Scopes): string {
    const seen = new Set<string>();
    let inside = true; // true: `name` is a name in `file`'s own scope; false: the name `file` exports
    for (;;) {
        const key = `${file}\0${name}\0${inside}`;
        const scope = scopes.get(file);
        if (!scope || seen.has(key)) return name;
        seen.add(key);
        if (inside) {
            const binding = scope.imports.get(name);
            if (!binding) return name;
            const target = moduleOf(file, binding.from, scopes);
            if (!target) return binding.orig;
            [file, name, inside] = [target, binding.orig, false];
        } else {
            const binding = scope.exports.get(name);
            if (!binding) {
                inside = true; // declared here, or imported here and exported as it is
                continue;
            }
            const target = binding.from === undefined ? file : moduleOf(file, binding.from, scopes);
            if (!target) return binding.orig;
            [file, name, inside] = [target, binding.orig, binding.from === undefined];
        }
    }
}

const callsIn = (text: string, file: string, scopes: Scopes) =>
    new Set([...text.matchAll(CALL)].map((m) => resolve(m[1], file, scopes)));

/**
 * The handlers a route call names without calling them: an argument of the call that is a bare name, or
 * `asyncRoute(name)`. Only these count, not every word, so a variable that shares a function's name is not a handler.
 */
function handlersNamed(call: string): string[] {
    const args: string[] = [];
    let depth = 0;
    let start = 1;
    for (let i = 0; i < call.length; i++) {
        const c = call[i];
        if (c === '"' || c === "'" || c === "`") {
            for (i++; i < call.length && call[i] !== c; i++) if (call[i] === "\\") i++;
        } else if (c === "(" || c === "[" || c === "{") depth++;
        else if (c === ")" || c === "]" || c === "}") {
            if (--depth === 0) args.push(call.slice(start, i));
        } else if (c === "," && depth === 1) {
            args.push(call.slice(start, i));
            start = i + 1;
        }
    }
    return args.flatMap((arg) => {
        const m = /^\s*(?:asyncRoute\s*\(\s*)?([A-Za-z_$][\w$]*)\s*\)?\s*$/.exec(arg);
        return m && !/\(/.test(arg.replace(/^\s*asyncRoute\s*\(/, "")) ? [m[1]] : [];
    });
}

// In a routes file a router call at the start of a line ends the function before it.
const BOUNDARY = /^(?:\w+\.(?:get|post|put|patch|delete|use|all)\(|(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\b)/gm;

/** The text without comments, so an apostrophe in one is not read as a string. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

/** Every top-level function of a file with what it calls. */
function functionsOf(file: string, scopes: Scopes): { name: string; calls: Set<string>; direct: boolean }[] {
    const text = withoutComments(readFileSync(file, "utf8"));
    const bounds = [...text.matchAll(BOUNDARY)].map((m) => m.index!);
    const out: { name: string; calls: Set<string>; direct: boolean }[] = [];
    for (const m of text.matchAll(DEFINITION)) {
        const next = bounds.find((b) => b > m.index!) ?? text.length;
        const body = text.slice(m.index!, next);
        out.push({ name: (m[1] ?? m[2])!, calls: callsIn(body, file, scopes), direct: DIRECT_DELETE.test(body) });
    }
    return out;
}

/** The names of every function that, directly or through others, reaches a primitive; `via` says through which call. */
export function destroyingFunctions(files = sourceFiles(SRC), via = new Map<string, string>(), barriers: ReadonlySet<string> = new Set()): Set<string> {
    const scopes = scopesOf(files);
    // A routes file's own helpers count too: a router call at the start of a line ends the function before it (BOUNDARY).
    const all = files.flatMap((f) => functionsOf(f, scopes));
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

const VERBS = "get|post|put|patch|delete";
const STRING = "[\"'`][^\"'`]*[\"'`]";
// `r.post("/x", ...)`, `r.get(["/a", "/b"], ...)`
const ROUTE_CALL = new RegExp(`\\b(\\w+)\\.(${VERBS})\\(\\s*(${STRING}|\\[[^\\]]*\\])`, "g");
// `r.route("/x")`, followed by its chained verbs
const ROUTE_CHAIN = new RegExp(`\\b\\w+\\.route\\(\\s*(${STRING})\\s*\\)`, "g");
const CHAINED_VERB = new RegExp(`^\\s*\\.(${VERBS})\\(`);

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

const literals = (text: string) => [...text.matchAll(/["'`]([^"'`]*)["'`]/g)].map((m) => m[1]);

/** The routes of the `*.routes.ts` files whose handlers call or name (as a bare handler) a destroying function, any verb. */
export function destroyingRoutes(modulesDir: string, destroying: ReadonlySet<string> = destroyingFunctions()): FoundRoute[] {
    const out: FoundRoute[] = [];
    const scopes = scopesOf([...new Set([...sourceFiles(SRC), ...sourceFiles(modulesDir)])]);
    for (const file of sourceFiles(modulesDir).filter((f) => /\.routes\.ts$/.test(f))) {
        const text = withoutComments(readFileSync(file, "utf8"));
        const add = (method: string, paths: string[], body: string) => {
            const names = new Set([...callsIn(body, file, scopes), ...handlersNamed(body).map((n) => resolve(n, file, scopes))]);
            const reaches = [...names].filter((c) => destroying.has(c));
            if (reaches.length || DIRECT_DELETE.test(body))
                for (const path of paths) out.push({ file: relative(modulesDir, file), method, path, reaches });
        };
        for (const m of text.matchAll(ROUTE_CALL))
            add(m[2], literals(m[3]), callText(text, m.index! + m[0].indexOf("(", m[1].length)));
        for (const m of text.matchAll(ROUTE_CHAIN)) {
            // Each chained verb is its own route; the chain ends at the first call that is not a verb.
            for (let at = m.index! + m[0].length, v; (v = CHAINED_VERB.exec(text.slice(at))); ) {
                const body = callText(text, at + v[0].length - 1);
                add(v[1], [m[1].slice(1, -1)], body);
                at += v[0].length - 1 + body.length;
            }
        }
    }
    return out;
}
