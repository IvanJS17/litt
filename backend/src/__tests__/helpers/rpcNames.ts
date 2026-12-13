// Reads which database functions (RPCs) the backend source calls, as text. Used by the service_role guard
// (integration/serviceRoleCallees.postgres.test.ts) and unit-tested on small fixtures (rpcNames.test.ts, no Postgres).
//
// What it understands, per call site of `rpc(...)` (`db.rpc(...)`, `client.rpc(...)`, a local `rpc(client, name, args)` helper) and of
// `callRpc(client, name, ...)`:
//   - "name", 'name', `name`                       -> an exact name
//   - `prefix_${x}`, `${x}_suffix`, "prefix_" + x  -> a PATTERN (every public function that fits it is treated as called)
//   - NAME, NAMES.key, NAMES[x] / an array element -> resolved through `const NAME = "..."`, `const NAME = ["a", "b"]` and
//                                                     `const NAMES = Object.freeze({ k: "a" })` found in ANY scanned file
//   - anything else (a call, a ternary, a spread, an identifier no file defines as a constant) -> the file is "dynamic": every quoted
//     snake_case string of the file, and every value of a constant the file defines or imports, counts as a name when it is the name of
//     a public function (over-reports, cannot miss a function named in that file).
// Not seen: a name assembled at run time from data (a database row, a request).

export type Source = { file: string; text: string };

export type RpcPattern = { regex: RegExp; source: string; file: string };

export type RpcScan = {
    /** Exact names written in the call: name -> first file. */
    literal: Map<string, string>;
    /** Exact names reached through a constant: name -> first file. */
    viaConstant: Map<string, string>;
    /** Prefix / template / concatenation names. */
    patterns: RpcPattern[];
    /** Files with a call whose name cannot be read as one of the above. */
    dynamicFiles: Source[];
    constants: Map<string, Constant>;
};

type Constant = { values: string[]; members: Map<string, string> };

const NAME = /^[A-Za-z0-9_]+$/;

/** Index just after the string / template literal that starts at `i` (text[i] is its quote). Nested templates inside `${}` are handled. */
function skipString(text: string, i: number): number {
    const quote = text[i];
    let at = i + 1;
    while (at < text.length) {
        const ch = text[at];
        if (ch === "\\") at += 2;
        else if (ch === quote) return at + 1;
        else if (quote === "`" && ch === "$" && text[at + 1] === "{") at = skipBraces(text, at + 1);
        else at += 1;
    }
    return text.length;
}

/** Index just after the `{...}` that starts at `i`. */
function skipBraces(text: string, i: number): number {
    let depth = 0;
    let at = i;
    while (at < text.length) {
        const ch = text[at];
        if (ch === '"' || ch === "'" || ch === "`") {
            at = skipString(text, at);
            continue;
        }
        if (ch === "{") depth += 1;
        else if (ch === "}") {
            depth -= 1;
            if (depth === 0) return at + 1;
        }
        at += 1;
    }
    return text.length;
}

/** The arguments of the call whose "(" is at `open`, split at top-level commas (at most `limit` of them). */
function readArgs(text: string, open: number, limit = 3): string[] {
    const args: string[] = [];
    let depth = 0;
    let start = open + 1;
    let at = open + 1;
    while (at < text.length && args.length < limit) {
        const ch = text[at];
        if (ch === '"' || ch === "'" || ch === "`") {
            at = skipString(text, at);
            continue;
        }
        if (ch === "(" || ch === "[" || ch === "{") depth += 1;
        else if (ch === ")" || ch === "]" || ch === "}") {
            if (depth === 0) {
                const last = text.slice(start, at).trim();
                if (last) args.push(last);
                return args;
            }
            depth -= 1;
        } else if (ch === "," && depth === 0) {
            args.push(text.slice(start, at).trim());
            start = at + 1;
        }
        at += 1;
    }
    return args;
}

/** Every plain string literal inside `text` (quotes " ' or a template without `${}`). */
function stringsIn(text: string): string[] {
    const out: string[] = [];
    let at = 0;
    while (at < text.length) {
        const ch = text[at];
        if (ch === '"' || ch === "'" || ch === "`") {
            const end = skipString(text, at);
            const body = text.slice(at + 1, end - 1);
            if (!(ch === "`" && body.includes("${"))) out.push(body);
            at = end;
        } else at += 1;
    }
    return out;
}

/** `const NAME = "x"`, `const NAME = ["a", "b"] as const`, `const NAME = Object.freeze({ k: "a" })`, `const NAME = { k: "a" }` (exported or not). */
function collectConstants(sources: readonly Source[]): Map<string, Constant> {
    const constants = new Map<string, Constant>();
    for (const { text } of sources) {
        // Top-level constants only (no indentation): a local `const name = "x"` inside a function is not a shared constant.
        for (const m of text.matchAll(/^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+?)?=\s*/gm)) {
            const name = m[1];
            let at = m.index! + m[0].length;
            const wrapped = /^Object\.freeze\(\s*/.exec(text.slice(at));
            if (wrapped) at += wrapped[0].length;
            const head = text[at];
            const entry: Constant = constants.get(name) ?? { values: [], members: new Map() };
            if (head === '"' || head === "'" || head === "`") {
                const end = skipString(text, at);
                const body = text.slice(at + 1, end - 1);
                if (!(head === "`" && body.includes("${"))) entry.values.push(body);
            } else if (head === "[") {
                const end = matching(text, at);
                entry.values.push(...stringsIn(text.slice(at, end)));
            } else if (head === "{") {
                const end = matching(text, at);
                const body = text.slice(at, end);
                entry.values.push(...stringsIn(body));
                for (const member of body.matchAll(/(?:^|[{,\s])([A-Za-z_$][\w$]*)\s*:\s*(["'])([^"']*)\2/g)) entry.members.set(member[1], member[3]);
            } else continue;
            constants.set(name, entry);
        }
    }
    return constants;
}

/** Index just after the bracket group that starts at `i` ("[" or "{"). */
function matching(text: string, i: number): number {
    let depth = 0;
    let at = i;
    while (at < text.length) {
        const ch = text[at];
        if (ch === '"' || ch === "'" || ch === "`") {
            at = skipString(text, at);
            continue;
        }
        if (ch === "[" || ch === "{" || ch === "(") depth += 1;
        else if (ch === "]" || ch === "}" || ch === ")") {
            depth -= 1;
            if (depth === 0) return at + 1;
        }
        at += 1;
    }
    return text.length;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Classified =
    | { kind: "literal"; name: string }
    | { kind: "pattern"; regex: RegExp; source: string }
    | { kind: "reference"; base: string; member: string | null }
    | { kind: "dynamic" };

/** What one argument expression says about the name. */
function classify(arg: string): Classified {
    const text = arg.trim();
    if (/^(["'`])/.test(text)) {
        const end = skipString(text, 0);
        const rest = text.slice(end).trim();
        const body = text.slice(1, end - 1);
        if (rest === "") {
            if (text[0] === "`" && body.includes("${")) {
                // A template: static parts around `${}` holes.
                const parts: string[] = [];
                let last = 0;
                for (let at = 0; at < body.length; at += 1) {
                    if (body[at] === "$" && body[at + 1] === "{") {
                        parts.push(body.slice(last, at));
                        at = skipBraces(body, at + 1) - 1;
                        last = at + 1;
                    }
                }
                parts.push(body.slice(last));
                if (parts.every((part) => part === "")) return { kind: "dynamic" };
                return { kind: "pattern", regex: new RegExp(`^${parts.map(escape).join("[a-z0-9_]+")}$`), source: text };
            }
            return NAME.test(body) ? { kind: "literal", name: body } : { kind: "dynamic" };
        }
        // "prefix_" + something
        if (rest.startsWith("+") && body !== "") return { kind: "pattern", regex: new RegExp(`^${escape(body)}[a-z0-9_]+$`), source: text };
        return { kind: "dynamic" };
    }
    const ref = /^([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*)|\[[^\]]*\])?$/.exec(text);
    if (ref) return { kind: "reference", base: ref[1], member: ref[2] ?? null };
    return { kind: "dynamic" };
}

export function scanRpcNames(sources: readonly Source[]): RpcScan {
    const constants = collectConstants(sources);
    const scan: RpcScan = { literal: new Map(), viaConstant: new Map(), patterns: [], dynamicFiles: [], constants };
    for (const source of sources) {
        let dynamic = false;
        const add = (found: Classified, file: string): void => {
            if (found.kind === "literal") scan.literal.has(found.name) || scan.literal.set(found.name, file);
            else if (found.kind === "pattern") scan.patterns.push({ regex: found.regex, source: found.source, file });
            else if (found.kind === "reference") {
                const constant = constants.get(found.base);
                const names = constant ? (found.member && constant.members.has(found.member) ? [constant.members.get(found.member)!] : constant.values) : [];
                const usable = names.filter((name) => NAME.test(name));
                if (usable.length === 0) dynamic = true;
                for (const name of usable) scan.viaConstant.has(name) || scan.viaConstant.set(name, file);
            } else dynamic = true;
        };
        for (const m of source.text.matchAll(/(?<![\w$])(callRpc|rpc)\s*(?:<[^()]*>)?\(/g)) {
            // A declaration (`function rpc(`, `async function callRpc(`, a method signature) is not a call.
            const before = source.text.slice(Math.max(0, m.index! - 12), m.index!);
            if (/function\s*\*?\s*$/.test(before)) continue;
            const open = m.index! + m[0].length - 1;
            const args = readArgs(source.text, open, 3);
            if (args.length === 0) continue;
            if (m[1] === "callRpc") {
                // callRpc(client, name, args): the name is the second argument; an object second argument is a local options form.
                if (args.length >= 2 && !args[1].startsWith("{")) add(classify(args[1]), source.file);
                continue;
            }
            const first = classify(args[0]);
            const clientFirst = first.kind === "reference" && !scan.constants.has(first.base) && args.length >= 2 && !args[1].startsWith("{") && !args[1].startsWith("...");
            if (clientFirst) add(classify(args[1]), source.file); // rpc(client, name, args)
            else add(first, source.file);
        }
        if (dynamic) scan.dynamicFiles.push(source);
    }
    return scan;
}

/** Names that the patterns and the dynamic files put in play, restricted to `isFunction` (a public function of the schema). */
export function dynamicNames(scan: RpcScan, functionNames: readonly string[], isFunction: (name: string) => boolean): { viaPattern: Map<string, string>; viaNonLiteral: Map<string, string> } {
    const viaPattern = new Map<string, string>();
    for (const pattern of scan.patterns)
        for (const name of functionNames) if (pattern.regex.test(name) && !viaPattern.has(name)) viaPattern.set(name, pattern.file);
    const viaNonLiteral = new Map<string, string>();
    for (const source of scan.dynamicFiles) {
        const candidates = new Set(stringsIn(source.text).filter((s) => /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(s)));
        // The constants the file defines or imports (by name), whatever they hold.
        for (const [name, constant] of scan.constants) if (new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`).test(source.text)) for (const value of constant.values) candidates.add(value);
        for (const name of candidates) if (isFunction(name) && !scan.literal.has(name) && !viaNonLiteral.has(name)) viaNonLiteral.set(name, source.file);
    }
    return { viaPattern, viaNonLiteral };
}
