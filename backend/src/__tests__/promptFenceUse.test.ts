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

/**
 * Whether the text neutralizes a fence by hand: a marker written in place of a removed token, or a
 * split on a closing tag (written out, or held in a variable named for it) joined back.
 */
function neutralizesByHand(text: string): boolean {
  const source = code(text);
  if (/\[redacted-(?:memory-)?boundary\]/.test(source)) return true;
  return /\.split\(\s*(?:[`"'][^`"'\n]*<\/|(?:close|closing|closer|closeTag|endTag)\w*\s*\))[^)]*\)?\s*\.join\(/i.test(source);
}

/** Files whose source writes a tag with a nonce attribute for a prompt. */
const writesNonceTag = (text: string) => / nonce="\$\{/.test(code(text));

/**
 * Whether the text reaches the shared neutralization: it imports it, or it imports `fenced` of
 * the playbook drafts or the fence builders of the chat engine, which call it.
 */
function reachesSharedNeutralization(text: string): boolean {
  return /from\s+["'][^"']*\/promptFence["']/.test(text) ||
    /from\s+["']\.\/playbooks\.draft["']/.test(text) ||
    /from\s+["'][^"']*\/contextBuilders["']/.test(text);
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
    const writers = PRODUCTION_FILES.filter((file) => writesNonceTag(readFileSync(join(SRC, file), "utf8")));
    expect(writers).toEqual(expect.arrayContaining([SHARED, "lib/memory/prompt.ts", "modules/chat/engine/contextBuilders.ts", "modules/playbooks/playbooks.draft.ts"]));
    const unreached = writers.filter(
      (file) => file !== SHARED && !NOT_A_PROMPT.has(file) && !reachesSharedNeutralization(readFileSync(join(SRC, file), "utf8")),
    );
    expect(unreached).toEqual([]);
    for (const file of NOT_A_PROMPT.keys()) expect(PRODUCTION_FILES).toContain(file);
  });

  it("refuses a private copy and accepts the shared call", () => {
    // refused
    expect(neutralizesByHand('const safe = text.split(`</doc-${id}>`).join("[x]");')).toBe(true);
    expect(neutralizesByHand("const close = `</doc-${id}>`;\nreturn text.split(close).join(\"\");")).toBe(true);
    expect(neutralizesByHand('return text.replace(x, "[redacted-boundary]");')).toBe(true);
    expect(neutralizesByHand('return text.replace(x, "[redacted-memory-boundary]");')).toBe(true);
    expect(writesNonceTag('return `<doc nonce="${nonce}">${text}</doc>`;')).toBe(true);
    expect(reachesSharedNeutralization('import { x } from "./other";')).toBe(false);
    // accepted
    expect(neutralizesByHand("const safe = neutralizeFence(text, nonce, [tag]);")).toBe(false);
    expect(neutralizesByHand("// the old [redacted-boundary] marker is gone\nconst a = 1;")).toBe(false);
    expect(neutralizesByHand('const parts = line.split(",").join(" ");')).toBe(false);
    expect(writesNonceTag("return `<doc>${text}</doc>`;")).toBe(false);
    expect(reachesSharedNeutralization('import { neutralizeFence } from "../../lib/promptFence";')).toBe(true);
    expect(reachesSharedNeutralization('import { fenced } from "./playbooks.draft";')).toBe(true);
  });
});
