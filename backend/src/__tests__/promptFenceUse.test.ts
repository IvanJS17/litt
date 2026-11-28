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
