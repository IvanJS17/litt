// A fence for a model is built with the shared neutralization (`lib/promptFence.ts`) and with
// nothing of its own: a text that carries the closing tag or the nonce in any written form must
// not be able to close the block. This test reads the production sources (a text scan: it cannot
// see a delimiter built at run time) and refuses a private copy of the neutralization.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "node_modules") walk(full, out);
    } else if (/\.(ts|mts|cts)$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

const isTestFile = (file: string) => /(^|\/)__tests__\//.test(file) || /\.test\.ts$/.test(file);
const PRODUCTION_FILES = walk(SRC)
  .map((file) => relative(SRC, file).split(sep).join("/"))
  .filter((file) => !isTestFile(file));
const SHARED = "lib/promptFence.ts";

/** Source without comments, so that a comment may describe what the code does not do. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Names that hold a closing tag by convention. */
const CLOSE_NAME = String.raw`(?:close|closing|closer)\w*|end\b|end\w*Tag`;

/** Variables assigned, in the same file, from a text that starts with a closing tag. */
function closingTagVariables(source: string): string[] {
  return [...source.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*[`"']<\//g)].map((match) => match[1]);
}

/**
 * Whether the text neutralizes a fence by hand: a marker written in place of a removed token, or a
 * closing tag (written out, as a regular expression, or held in a variable named for it or assigned
 * from one) removed with `split(...).join(...)`, `replace` or `replaceAll`. A text scan: it cannot
 * see a closing tag assembled from pieces or passed in from another file.
 */
function neutralizesByHand(text: string): boolean {
  const source = code(text);
  if (/\[redacted-(?:memory-)?boundary\]/.test(source)) return true;
  const named = [CLOSE_NAME, ...closingTagVariables(source).map((name) => `${name}\\b`)].join("|");
  const closing = String.raw`(?:[` + "`\"'" + String.raw`][^` + "`\"'" + String.raw`\n]*<\/|\/(?:[^/\n\\]|\\.)*?<\\\/|(?:new\s+RegExp\(\s*)?(?:${named}))`;
  const split = new RegExp(String.raw`\.split\(\s*${closing}[^)]*\)?\s*\.join\(`, "i");
  const replace = new RegExp(String.raw`\.replace(?:All)?\(\s*${closing}`, "i");
  const regexp = new RegExp(String.raw`\.replace(?:All)?\(\s*new\s+RegExp\([^)\n]*<\\?\/`, "i");
  return split.test(source) || replace.test(source) || regexp.test(source);
}

/** Files whose source writes a fence tag for a prompt: a tag with a nonce attribute, or one with the id in its name. */
const writesFenceTag = (text: string) => / nonce="\$\{/.test(code(text)) || /<\/?(?:[a-z][\w-]*|\$\{[^}]*\})-\$\{/i.test(code(text));

/** The builders that call the shared neutralization. */
const SHARED_BUILDERS = String.raw`(?:neutralizeFence|neutralizeFenceAsync|fenced|fencedAsync|spotlight\w*)`;

/**
 * Whether the text CALLS the shared neutralization or one of the builders that does (`fenced` of
 * the playbook drafts, `spotlight…` of the chat engine). A builder defined in the file itself does
 * not count: its own body must call the shared function. An import alone does not count either.
 */
function reachesSharedNeutralization(text: string): boolean {
  const source = code(text);
  const local = new Set([...source.matchAll(new RegExp(String.raw`\bfunction\s+(${SHARED_BUILDERS})\s*\(`, "g"))].map((match) => match[1]));
  const calls = [...source.matchAll(new RegExp(String.raw`(?<![.\w])(${SHARED_BUILDERS})\s*\(`, "g"))].map((match) => match[1]);
  return calls.some((name) => !local.has(name) || /^neutralizeFence/.test(name));
}

/** Files that write a nonce attribute outside a model prompt. */
const NOT_A_PROMPT = new Map([
  ["modules/user/user.routes.ts", "an HTML <script nonce> for the browser, not a model prompt"],
]);

describe("fences for a model use the shared neutralization", () => {
  it("no production file but the shared one neutralizes a fence by hand", () => {
    expect(PRODUCTION_FILES.filter((file) => file !== SHARED && neutralizesByHand(readFileSync(join(SRC, file), "utf8")))).toEqual([]);
  });

  it("every production file that writes a tag with a nonce for a prompt reaches the shared function", () => {
    const writers = PRODUCTION_FILES.filter((file) => writesFenceTag(readFileSync(join(SRC, file), "utf8")));
    expect(writers).toEqual(expect.arrayContaining([SHARED, "lib/memory/prompt.ts", "modules/chat/engine/contextBuilders.ts", "modules/playbooks/playbooks.draft.ts"]));
    const unreached = writers.filter(
      (file) => file !== SHARED && !NOT_A_PROMPT.has(file) && !reachesSharedNeutralization(readFileSync(join(SRC, file), "utf8")),
    );
    expect(unreached).toEqual([]);
    for (const file of NOT_A_PROMPT.keys()) expect(PRODUCTION_FILES).toContain(file);
  });

  it("refuses a private copy and accepts the shared call", () => {
    // refused: a neutralization by hand
    expect(neutralizesByHand('const safe = text.split(`</doc-${id}>`).join("[x]");')).toBe(true);
    expect(neutralizesByHand("const close = `</doc-${id}>`;\nreturn text.split(close).join(\"\");")).toBe(true);
    expect(neutralizesByHand('return text.replace(x, "[redacted-boundary]");')).toBe(true);
    expect(neutralizesByHand('return text.replace(x, "[redacted-memory-boundary]");')).toBe(true);
    expect(neutralizesByHand('const safe = text.replaceAll(close, "");')).toBe(true);
    expect(neutralizesByHand("const safe = text.replaceAll(`</doc-${id}>`, \"\");")).toBe(true);
    expect(neutralizesByHand('const safe = text.replace(new RegExp(`</doc-${id}>`, "g"), "");')).toBe(true);
    expect(neutralizesByHand('const safe = text.replace(new RegExp(closeTag, "g"), "");')).toBe(true);
    expect(neutralizesByHand('const safe = text.replace(/<\\/doc-\\w+>/g, "");')).toBe(true);
    expect(neutralizesByHand("const end = `</doc-${id}>`;\nreturn text.split(end).join(\"\");")).toBe(true);
    expect(neutralizesByHand("const stop = `</doc-${id}>`;\nreturn text.replaceAll(stop, \"\");")).toBe(true);
    expect(neutralizesByHand("const endTag = `</doc-${id}>`;\nreturn text.split(endTag).join(\"\");")).toBe(true);
    // refused: a fence tag with the id in a nonce attribute or in its name, and a call is what counts
    expect(writesFenceTag('return `<doc nonce="${nonce}">${text}</doc>`;')).toBe(true);
    expect(writesFenceTag("return `<${label}-${nonce}>\\n${text}\\n</${label}-${nonce}>`;")).toBe(true);
    expect(writesFenceTag("return `<label-${id}>${text}`;")).toBe(true);
    expect(reachesSharedNeutralization('import { x } from "./other";')).toBe(false);
    expect(reachesSharedNeutralization('import { promptNonce } from "../promptFence";\nconst n = promptNonce();')).toBe(false);
    expect(reachesSharedNeutralization('import { fenced } from "./playbooks.draft";')).toBe(false);
    expect(reachesSharedNeutralization("function fenced(a) {\n  return a.split(x).join(y);\n}\nfenced(t);")).toBe(false);
    // accepted
    expect(neutralizesByHand("const safe = neutralizeFence(text, nonce, [tag]);")).toBe(false);
    expect(neutralizesByHand("// the old [redacted-boundary] marker is gone\nconst a = 1;")).toBe(false);
    expect(neutralizesByHand("// a copy would do text.replaceAll(close, \"\") and split(close).join(\"\")\nconst a = 1;")).toBe(false);
    expect(neutralizesByHand('const parts = line.split(",").join(" ");')).toBe(false);
    expect(neutralizesByHand('const rows = csv.split(endpoint).join("\\n");')).toBe(false);
    expect(neutralizesByHand('const safe = text.replace(/</g, "&lt;").replaceAll(">", "&gt;");')).toBe(false);
    expect(neutralizesByHand('const safe = text.replace(/&/g, "&amp;").replaceAll("<", "&lt;");')).toBe(false);
    expect(neutralizesByHand('const name = path.replace(/\\\\/g, "/").replace(/^\\.\\//, "");')).toBe(false);
    expect(neutralizesByHand('const key = name.replace(ending, "");')).toBe(false);
    expect(writesFenceTag('import { promptNonce } from "../promptFence";\nconst n = promptNonce();')).toBe(false);
    expect(writesFenceTag("return `<doc>${text}</doc>`;")).toBe(false);
    expect(writesFenceTag("// writes <doc nonce=\"${n}\"> here\nconst a = 1;")).toBe(false);
    expect(reachesSharedNeutralization('import { neutralizeFence } from "../../lib/promptFence";\nconst s = neutralizeFence(t, n, [tag]);')).toBe(true);
    expect(reachesSharedNeutralization('const s = fenced("tag", nonce, text);')).toBe(true);
    expect(reachesSharedNeutralization("const s = spotlightWorkflow(text, nonce);")).toBe(true);
    expect(reachesSharedNeutralization("function fenced(a) {\n  return neutralizeFence(a, n, []);\n}")).toBe(true);
    // a test file is not a production file
    expect(PRODUCTION_FILES).not.toContain("__tests__/promptFenceUse.test.ts");
  });
});

// Text of a document goes into a prompt only inside a fenced block (AGENTS rule 13). The scan above only checks the
// files that WRITE a fence tag, so a prompt that writes none (the import's `compilationPrompt` interpolated the
// document's text raw and passed it) was never asked. This one looks for the other end: a template literal that
// interpolates a variable named for a document's text (`documentText`, `structure.text`, ...) directly. A fenced
// text reaches the template as the builder's result (`source`, `fenced(...)`), never under those names. A text scan:
// it cannot see another name or a text passed in a string; the builders' own sites are the answer there.
const RAW_DOCUMENT_TEXT = /\$\{\s*(?:structure\.text|(?:[\w]+\.)?(?:documentText|sourceText|contractText|extractedText|docText))\b/g;
const rawDocumentTextSites = (text: string) => code(text).match(RAW_DOCUMENT_TEXT)?.length ?? 0;

// Known sites that still interpolate a document's text raw, with how many and why they stay for now. Each is debt
// with an owner: a fix removes its entry (the stale check below fails until it does).
const RAW_DOCUMENT_TEXT_DEBT = new Map<string, { sites: number; reason: string }>();

describe("a document's text is not interpolated raw into a prompt", () => {
  it("no production file does, except the listed debt (and each listed site still exists)", () => {
    const found = new Map(PRODUCTION_FILES.map((file) => [file, rawDocumentTextSites(readFileSync(join(SRC, file), "utf8"))] as const).filter(([, sites]) => sites > 0));
    const unexpected = [...found].filter(([file, sites]) => sites > (RAW_DOCUMENT_TEXT_DEBT.get(file)?.sites ?? 0)).map(([file]) => file);
    expect(unexpected, "fence the text with fencedAsync (lib/promptFence), or, if it truly is not a document's text, rename the variable").toEqual([]);
    const stale = [...RAW_DOCUMENT_TEXT_DEBT].filter(([file, { sites }]) => (found.get(file) ?? 0) !== sites).map(([file]) => file);
    expect(stale, "the debt listed here no longer matches the source: remove or update the entry").toEqual([]);
    for (const { reason } of RAW_DOCUMENT_TEXT_DEBT.values()) expect(reason.length).toBeGreaterThan(20);
  });

  it("sees a raw interpolation and lets a fenced one pass", () => {
    expect(rawDocumentTextSites("return `SOURCE:\n${structure.text.slice(0, 150_000)}`;")).toBe(1);
    expect(rawDocumentTextSites("return `CONTRACT:\n${documentText}`;")).toBe(1);
    expect(rawDocumentTextSites("return `X ${args.documentText}`;")).toBe(1);
    expect(rawDocumentTextSites("// `${documentText}` is what the old prompt did\nconst a = 1;")).toBe(0);
    expect(rawDocumentTextSites("const source = await fencedAsync(structure.text, TAG, nonce);\nreturn `SOURCE:\n${source}`;")).toBe(0);
  });
});

// Why a model's answer was refused (`validationError`) can quote text the model wrote (a rule name), so it is not
// document text but it is model text: in a retry prompt it goes through a fence builder, never straight into the
// template. Linear like the rule above: one pass of a fixed pattern over each file, no nested quantifiers. A text
// scan: it sees the name written in the template (`${validationError}`, `${args.previousError}`), not another name.
const RAW_MODEL_ERROR = /\$\{\s*(?:\w+\.)?(?:validationError|previousError|retryError|repairError|lastError)\s*\}/g;
const rawModelErrorSites = (text: string) => code(text).match(RAW_MODEL_ERROR)?.length ?? 0;

describe("a validation error is not interpolated raw into a prompt", () => {
  it("no production file does", () => {
    const found = PRODUCTION_FILES.filter((file) => rawModelErrorSites(readFileSync(join(SRC, file), "utf8")) > 0);
    expect(found, "fence the error with fenced / fencedAsync (the block says it is data), or cut a one-line value with promptLine").toEqual([]);
  });

  it("sees a raw interpolation and lets a fenced one pass", () => {
    expect(rawModelErrorSites("return `The reason:\n${validationError}\n`;")).toBe(1);
    expect(rawModelErrorSites("return `${base}\n${ args.previousError }`;")).toBe(1);
    expect(rawModelErrorSites("// `${validationError}` is what the old prompt did\nconst a = 1;")).toBe(0);
    expect(rawModelErrorSites('return `${fenced("error-validacion", nonce, validationError)}`;')).toBe(0);
    expect(rawModelErrorSites("return `Invalid twice. ${validationErrorMessage(retryError)}`;")).toBe(0);
  });
});

// Fences made of marker lines that carry a code instead of a tag. Their protection is that the code
// is new for each call and the text cannot know it. The rule: every production call of one of these
// builders passes a code that comes from `crypto.randomBytes` (in the call itself, or in a constant
// declared from it inside the function that builds the prompt; not one declared once at module level), or omits the parameter where the default is `randomBytes`;
// never a literal, a value derived from the text or a stored value. The builders are listed by
// name with the file that defines them: the test fails if a listed builder is gone, and if another
// production file writes a `<<<` marker line with an interpolated code without being listed.
const LINE_FENCE_BUILDERS = [
  { name: "untrusted", file: "modules/mcp/mcp.toolkit.ts", codeArgument: 1, defaultIsRandom: true },
  { name: "buildExtractionPrompt", file: "modules/client-profile/client-profile.extract.shared.ts", codeArgument: 1, defaultIsRandom: false },
  { name: "buildReadAllPrompt", file: "modules/radar/radar.suggest.all.shared.ts", codeArgument: 1, defaultIsRandom: false },
  { name: "buildTriageUserPrompt", file: "modules/requests/requests.triage.shared.ts", codeArgument: "delimiter", defaultIsRandom: false },
] as const;

/** Files that write a `<<<` marker line with an interpolated code. */
const writesLineFence = (text: string) => /<<<[^`\n]*\$\{/.test(code(text));

/** The text of the argument list that opens at `open` (the index of its `(`), without the parentheses. */
function argumentText(source: string, open: number): string {
  let depth = 0;
  for (let at = open; at < source.length; at++) {
    if (source[at] === "(" || source[at] === "[" || source[at] === "{") depth++;
    else if (source[at] === ")" || source[at] === "]" || source[at] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, at);
    }
  }
  return source.slice(open + 1);
}

/** The top-level arguments of an argument list. */
function splitArguments(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < list.length; at++) {
    if ("([{".includes(list[at])) depth++;
    else if (")]}".includes(list[at])) depth--;
    else if (list[at] === "," && depth === 0) {
      parts.push(list.slice(from, at).trim());
      from = at + 1;
    }
  }
  if (list.slice(from).trim()) parts.push(list.slice(from).trim());
  return parts;
}

const RANDOM_CODE = /^(?:crypto\.)?randomBytes\(/;

/**
 * Whether a value is made from `randomBytes` in place, or is a name declared from it inside a function of the same
 * file (the code is then made again for each call; a constant declared at module level is made once).
 */
function isRandomCode(value: string, source: string): boolean {
  const text = value.trim();
  if (RANDOM_CODE.test(text)) return true;
  if (!/^\w+$/.test(text)) return false;
  const declaration = new RegExp(String.raw`\bconst\s+${text}\s*=\s*([^;]+);`).exec(source);
  if (!declaration) return false;
  // A constant declared at module level (at the start of a line) is made once, not for each call.
  if (source.slice(source.lastIndexOf("\n", declaration.index - 1) + 1, declaration.index) === "") return false;
  const declared = declaration[1].trim();
  if (RANDOM_CODE.test(declared)) return true;
  // a call of a small function of the same file that returns a new random code
  const helper = /^(\w+)\(\)$/.exec(declared)?.[1];
  return !!helper && new RegExp(String.raw`\bconst\s+${helper}\s*=\s*\(\)\s*(?::\s*string\s*)?=>\s*(?:crypto\.)?randomBytes\(`).test(source);
}

/** The calls of `name` in the text that do not give it a new random code, as the text of each call. */
function unsafeLineFenceCalls(text: string, builder: (typeof LINE_FENCE_BUILDERS)[number]): string[] {
  const source = code(text);
  const bad: string[] = [];
  for (const match of source.matchAll(new RegExp(String.raw`(?<![.\w])${builder.name}\s*\(`, "g"))) {
    const open = match.index! + match[0].length - 1;
    const list = argumentText(source, open);
    const given =
      builder.codeArgument === "delimiter"
        ? new RegExp(String.raw`\bdelimiter\s*:\s*([^,}]+(?:\([^)]*\))?)`).exec(list)?.[1]
        : splitArguments(list)[builder.codeArgument];
    const ok = given === undefined ? builder.defaultIsRandom : isRandomCode(given, source);
    if (!ok) bad.push(`${builder.name}(${list})`);
  }
  return bad;
}

describe("line fences carry a code that is new for each call", () => {
  it("every builder listed is still defined in its file", () => {
    for (const builder of LINE_FENCE_BUILDERS) {
      expect(PRODUCTION_FILES, builder.name).toContain(builder.file);
      expect(code(readFileSync(join(SRC, builder.file), "utf8")), builder.name).toMatch(new RegExp(String.raw`\bexport\s+function\s+${builder.name}\s*\(`));
    }
  });

  it("no production file writes a marker line with a code unless its builder is listed", () => {
    const listed = new Set<string>(LINE_FENCE_BUILDERS.map((builder) => builder.file));
    const writers = PRODUCTION_FILES.filter((file) => writesLineFence(readFileSync(join(SRC, file), "utf8")));
    expect(writers.filter((file) => !listed.has(file))).toEqual([]);
    expect(writers.length).toBeGreaterThan(0);
  });

  it("every production call of a listed builder gives it a code from randomBytes", () => {
    let calls = 0;
    for (const builder of LINE_FENCE_BUILDERS) {
      for (const file of PRODUCTION_FILES) {
        if (file === builder.file) continue;
        const text = readFileSync(join(SRC, file), "utf8");
        const own = new RegExp(String.raw`\b(?:function|const)\s+${builder.name}\b`).test(code(text));
        if (own) continue; // another function that happens to share the name
        calls += [...code(text).matchAll(new RegExp(String.raw`(?<![.\w])${builder.name}\s*\(`, "g"))].length;
        expect(unsafeLineFenceCalls(text, builder), `${file}: ${builder.name}`).toEqual([]);
      }
    }
    expect(calls).toBeGreaterThan(10);
  });

  it("refuses a code that is not new and accepts one that is", () => {
    const [untrusted, extraction, readAll, triage] = LINE_FENCE_BUILDERS;
    // refused
    expect(unsafeLineFenceCalls('const a = untrusted(text, "fixed");', untrusted)).toHaveLength(1);
    expect(unsafeLineFenceCalls("const a = untrusted(text, hash(text));", untrusted)).toHaveLength(1);
    expect(unsafeLineFenceCalls("const a = untrusted(text, row.token);", untrusted)).toHaveLength(1);
    expect(unsafeLineFenceCalls("const token = row.token;\nconst a = untrusted(text, token);", untrusted)).toHaveLength(1);
    expect(unsafeLineFenceCalls('const a = buildExtractionPrompt(text, "constant");', extraction)).toHaveLength(1);
    expect(unsafeLineFenceCalls("const a = buildExtractionPrompt(text);", extraction)).toHaveLength(1);
    expect(unsafeLineFenceCalls("const a = buildReadAllPrompt(texts, sha(texts.join()));", readAll)).toHaveLength(1);
    expect(unsafeLineFenceCalls('const a = buildTriageUserPrompt({ ...input, delimiter: "DOC" });', triage)).toHaveLength(1);
    expect(unsafeLineFenceCalls("const a = buildTriageUserPrompt({ ...input });", triage)).toHaveLength(1);
    // a code made once, at module level, is the same for every call
    expect(unsafeLineFenceCalls('const token = randomBytes(9).toString("base64url");\nfunction build(text) {\n  return untrusted(text, token);\n}', untrusted)).toHaveLength(1);
    expect(unsafeLineFenceCalls('const mint = (): string => randomBytes(9).toString("base64url");\nconst token = mint();\nconst a = untrusted(text, token);', untrusted)).toHaveLength(1);
    // accepted
    expect(unsafeLineFenceCalls("const a = untrusted(text);", untrusted)).toEqual([]);
    expect(unsafeLineFenceCalls('const a = untrusted(text, randomBytes(9).toString("base64url"));', untrusted)).toEqual([]);
    expect(unsafeLineFenceCalls('function build(text) {\n  const token = randomBytes(9).toString("base64url");\n  return untrusted(text, token);\n}', untrusted)).toEqual([]);
    expect(unsafeLineFenceCalls('const mint = (): string => randomBytes(9).toString("base64url");\nfunction build(text) {\n  const token = mint();\n  return untrusted(text, token);\n}', untrusted)).toEqual([]);
    expect(unsafeLineFenceCalls('const a = buildExtractionPrompt(text, crypto.randomBytes(12).toString("hex"));', extraction)).toEqual([]);
    expect(unsafeLineFenceCalls('const a = buildReadAllPrompt(docs.map((d) => d.text), crypto.randomBytes(12).toString("hex"));', readAll)).toEqual([]);
    expect(unsafeLineFenceCalls('const a = buildTriageUserPrompt({ ...input, delimiter: crypto.randomBytes(12).toString("hex") });', triage)).toEqual([]);
    expect(unsafeLineFenceCalls("// untrusted(text, fixed) in a comment\nconst a = 1;", untrusted)).toEqual([]);
    // a marker line with a code
    expect(writesLineFence("return `<<<DOCUMENT ${nonce}`;")).toBe(true);
    expect(writesLineFence("return `<<<${input.delimiter} ${id}>>>`;")).toBe(true);
    expect(writesLineFence("return `<<<END_X ${token}>>>`;")).toBe(true);
    expect(writesLineFence("const a = `<<< fixed marker`;\nconst b = 1 << 3;")).toBe(false);
    expect(writesLineFence("// `<<<DOCUMENT ${nonce}` is a comment\nconst a = 1;")).toBe(false);
  });
});

// The state sent to Jev carries text from outside (a client's message, a title, a document) as DATA, so it is fenced like
// any other text for a model: a production file that uses `askJev` builds its state with `jevFence` (or `jevState` of the triage, which is built on it) (lib/jevState.ts, which
// calls `fencedAsync` with a nonce per call). A text scan: it sees the call and the helper's name in the same file.
const ASKS_JEV = /\baskJev\b/;
const FENCES_JEV_STATE = /(?<![.\w])(?:jevFence|jevState)\s*\(/;
const JEV_STATE_EXEMPT = new Map([
  ["lib/jev.ts", "defines the client; it sends the state its caller built"],
  [
    "lib/citationSupport/typesafe.ts",
    "a closed yes/no question about the model's own quote, whose thresholds were measured on the raw quote; fencing it needs a recalibration (debt)",
  ],
]);
const asksJevUnfenced = (text: string) => ASKS_JEV.test(code(text)) && !FENCES_JEV_STATE.test(code(text));

describe("the state sent to Jev is fenced when it holds outside text", () => {
  it("every production file that asks Jev builds its state through jevFence (or jevState, which does), except the listed ones", () => {
    const asking = PRODUCTION_FILES.filter((file) => ASKS_JEV.test(code(readFileSync(join(SRC, file), "utf8"))));
    expect(asking).toEqual(expect.arrayContaining(["modules/requests/requests.triage.run.ts"]));
    const unfenced = asking.filter((file) => !JEV_STATE_EXEMPT.has(file) && asksJevUnfenced(readFileSync(join(SRC, file), "utf8")));
    expect(unfenced, "build the state with jevFence (lib/jevState.ts): the client's text goes inside a fenced block").toEqual([]);
    for (const [file, reason] of JEV_STATE_EXEMPT) {
      expect(PRODUCTION_FILES).toContain(file);
      expect(reason.length).toBeGreaterThan(20);
    }
  });

  it("the modules that put outside text in the state call jevFence, and the helper calls the shared builder", () => {
    for (const file of ["modules/whatsapp/whatsapp.classify.ts", "modules/requests/requests.triage.shared.ts"])
      expect(/(?<![.\w])jevFence\s*\(/.test(code(readFileSync(join(SRC, file), "utf8"))), file).toBe(true);
    expect(reachesSharedNeutralization(readFileSync(join(SRC, "lib/jevState.ts"), "utf8"))).toBe(true);
  });

  it("sees a state sent raw and lets a fenced one pass", () => {
    expect(asksJevUnfenced("await askJev(key, { state: { texto: conversation }, questions });")).toBe(true);
    expect(asksJevUnfenced("const response = await (deps.askJev ?? askJev)(key, { state, questions });")).toBe(true);
    expect(asksJevUnfenced("const fence = jevFence([\"a\"]);\nawait askJev(key, { state, questions });")).toBe(false);
    expect(asksJevUnfenced("// await askJev(key, x)\nconst a = 1;")).toBe(false);
  });
});
