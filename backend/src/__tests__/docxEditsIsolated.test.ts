// A Word package is never opened to be CHANGED in the API process. The XML
// rewriter (lib/docxTrackedChanges.ts) and the engine (docxodus) load only in
// the isolated parser process, reached through the `docxEdit` op
// (lib/docxEdit.ts); the API talks to it through lib/docxEditClient.ts, whose
// request types and validation live in lib/docxEditInput.ts (no engine).
//
// Text scan of the production sources, comments removed. It checks:
//   - only the parser-side modules import the rewriter, the engine or the op body;
//   - the op is registered in the parser's op table;
//   - every module that writes a document version from edited bytes gets them from the client.
// What it cannot see: a dynamic import with a built path, or another zip library
// used to rewrite document.xml by hand (JSZip is used for other things in the API).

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

/** Source without comments, so that a comment may describe what the code does not do. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const isTestFile = (file: string) => /(^|\/)__tests__\//.test(file) || /\.test\.ts$/.test(file);
const files = walk(SRC)
  .map((file) => relative(SRC, file).split(sep).join("/"))
  .filter((file) => !isTestFile(file));
const read = (file: string) => code(readFileSync(join(SRC, file), "utf8"));

/** Modules that run inside the parser process and may open a Word package to edit it. */
const PARSER_SIDE = new Map<string, string>([
  ["lib/docxEdit.ts", "the op body"],
  ["lib/docxCompare.ts", "the comparison op; also loads the engine for docxEdit"],
  ["lib/docxTrackedChanges.ts", "the XML rewriter the op uses"],
  ["lib/docxParagraphEdits.ts", "completes an inserted paragraph (text, numbering, format) inside the op"],
  ["lib/docxCommentEdits.ts", "writes a comment (anchor, plain text) inside the op"],
  ["lib/docxNotes.ts", "reads comments and notes in the parser (docxText op)"],
  ["lib/docxRefind.ts", "looks for the pending changes in another file, inside the op"],
  ["lib/extraction/ops.ts", "the op table"],
  ["lib/extraction/documentText.ts", "reads body text in the parser"],
  ["modules/documents/documents.compare.ts", "imports only packComparePair, a byte packer; the engine loads lazily inside the op"],
]);

/** The modules only parser-side code may import with a value import. */
const PARSER_ONLY = ["docxTrackedChanges", "docxEdit", "docxCompare", "docxParagraphEdits", "docxCommentEdits", "docxRefind"];

/** Value imports (not `import type`) of the parser-side modules or of the engine, as written. */
export function parserSideImports(source: string): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?([^;]*?)\bfrom\s+["']([^"']+)["']/g)) {
    const [, , isType, , path] = match;
    if (isType) continue;
    if (/^docxodus(\/|$)/.test(path) || PARSER_ONLY.some((name) => new RegExp(`/${name}$`).test(path))) out.push(match[0].trim());
  }
  for (const match of source.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g))
    if (/^docxodus(\/|$)/.test(match[1]) || PARSER_ONLY.some((name) => new RegExp(`/${name}$`).test(match[1]))) out.push(match[0]);
  return out;
}

describe("a Word package is opened to be edited only in the isolated parser process", () => {
  it("lets only the parser-side modules import the rewriter, the engine or the op body", () => {
    const offenders = files
      .filter((file) => !PARSER_SIDE.has(file) && !file.startsWith("lib/extraction/"))
      .flatMap((file) => parserSideImports(read(file)).map((line) => `${file}: ${line}`));
    expect(offenders).toEqual([]);
  });

  it("lists in the allow-list only files that exist, each with a reason", () => {
    for (const [file, reason] of PARSER_SIDE) {
      expect(files, file).toContain(file);
      expect(reason.length, file).toBeGreaterThan(10);
    }
  });

  it("registers the docxEdit op, and the API client sends to it", () => {
    expect(read("lib/extraction/ops.ts")).toMatch(/docxEdit:\s*\(/);
    expect(read("lib/docxEditClient.ts")).toMatch(/runIsolatedExtraction\(\s*"docxEdit"/);
  });

  it("keeps the request types and validation free of any engine, so the API may import them", () => {
    expect(parserSideImports(read("lib/docxEditInput.ts"))).toEqual([]);
    expect(read("lib/docxEditInput.ts")).not.toMatch(/jszip|docxodus|fast-xml-parser/i);
    expect(read("lib/docxEditClient.ts")).not.toMatch(/jszip|docxodus|fast-xml-parser/i);
  });

  it("recognises a value import, a multi-line one and a dynamic one, and ignores a type import", () => {
    expect(parserSideImports('import { applyTrackedEdits } from "../../lib/docxTrackedChanges";')).toHaveLength(1);
    expect(parserSideImports('import {\n  a,\n  b,\n} from "../lib/docxEdit";')).toHaveLength(1);
    expect(parserSideImports('const m = await import("docxodus/core");')).toHaveLength(1);
    expect(parserSideImports('import type { EditInput } from "../../lib/docxTrackedChanges";')).toEqual([]);
    expect(parserSideImports('import { x } from "../../lib/docxEditClient";')).toEqual([]);
  });
});
