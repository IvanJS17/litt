/**
 * T17 stage 2 removed the <CITATIONS> block: every surface records its
 * citations with cite_sources. This guard fails if text parsing of a block
 * comes back (a parser, a hiding of the block in the stream, a replay of the
 * previous answer as a block, or the block named in a prompt).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const BACKEND_SRC = join(__dirname, "..");
const ADDIN_SRC = join(__dirname, "../../../word-addin/src");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === "node_modules" || name === "__tests__" ? [] : sources(path);
    }
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const FORBIDDEN: [string, RegExp][] = [
  ["the <CITATIONS> tag", /<\/?CITATIONS>/],
  ["the block's tag constants", /CITATIONS_(OPEN|CLOSE)_TAG/],
  ["the block parsers", /parseCitationsWithDiagnostics|createPartialCitationParser|parsePartialCitationObjects|\bparseCitations\b|parseTabularCitations/],
  ["the block replay", /priorCitationsBlock/],
  ["the custom builders of the old path", /\bbuildCitations\b|extractCitations|extractTabularAnnotations/],
  ["the block mode", /citationMode|CitationMode/],
];

describe("the <CITATIONS> block path no longer exists", () => {
  const files = [...sources(BACKEND_SRC), ...sources(ADDIN_SRC)].filter(
    (file) => !file.endsWith("noCitationsBlock.guard.test.ts"),
  );

  it("scans the backend and the add-in", () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it.each(FORBIDDEN)("has no %s in any source file", (_label, pattern) => {
    const hits = files.filter((file) => pattern.test(readFileSync(file, "utf8")));
    expect(hits.map((file) => relative(BACKEND_SRC, file))).toEqual([]);
  });
});
