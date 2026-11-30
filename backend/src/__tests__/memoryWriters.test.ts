// The text of a memory document is bounded where it is written, and every writer of it goes through
// `normalizeMemoryMarkdown` (size, markup, characters), because the reader fences it as it is.
// The rule: the only production code that writes `memory_files.content` is `writeMemoryFile` in
// `lib/memory/files.ts`, which normalizes the text before the one `write_memory_file` call; no other
// production file writes the column or calls that function of the database, and the schema writes
// the column only there (or to wipe it). A text scan of the sources: it sees a table or a function named by a
// literal, and refuses a name that is not one (a variable or a computed key) in a file that mentions the table or
// the function; it cannot see a call built at run time in a file that mentions neither.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "..");
const SCHEMA = resolve(SRC, "..", "schema.sql");
const WRITER = "lib/memory/files.ts";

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

/** Source without comments, so that a comment may describe what the code does not do. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Whether the source calls the database function that writes the memory text. */
function callsWriteFunction(text: string): boolean {
  return /\.rpc\(\s*["'`]write_memory_file["'`]/.test(code(text));
}

/** Whether the source inserts, updates or upserts `memory_files` with a `content` key in the same statement. */
function writesContentColumn(text: string): boolean {
  const source = code(text);
  for (const match of source.matchAll(/\.from\(\s*["'`]memory_files["'`]\s*\)/g)) {
    const semicolon = source.indexOf(";", match.index!);
    const chain = source.slice(match.index!, semicolon < 0 ? undefined : semicolon);
    const write = chain.search(/\.(?:insert|update|upsert)\(/);
    if (write >= 0 && /\bcontent\s*:/.test(chain.slice(write))) return true;
  }
  return false;
}

/**
 * Whether a source that names the memory table or the write function reaches either through a name that is not a
 * literal (a variable, a computed key, `db["rpc"](...)`): a write like that is refused here, as it cannot be traced.
 */
function writesThroughComputedName(text: string): boolean {
  const source = code(text);
  if (/\[\s*["'`](?:from|rpc)["'`]\s*\]\s*\(/.test(source) && /memory_files|write_memory_file/.test(source)) return true;
  if (/write_memory_file/.test(source) && /\.rpc\(\s*(?![\s"'`])/.test(source)) return true;
  if (!/memory_files/.test(source)) return false;
  for (const match of source.matchAll(/\.from\(\s*(?![\s"'`])/g)) {
    const semicolon = source.indexOf(";", match.index!);
    const chain = source.slice(match.index!, semicolon < 0 ? undefined : semicolon);
    const write = chain.search(/\.(?:insert|update|upsert)\(/);
    if (write >= 0 && /\bcontent\s*:/.test(chain.slice(write))) return true;
  }
  return false;
}

/** The files (name to source text) that write the memory text, by any of the three ways the scan knows. */
function filesThatWrite(sources: Record<string, string>): string[] {
  return Object.entries(sources)
    .filter(([, text]) => callsWriteFunction(text) || writesContentColumn(text) || writesThroughComputedName(text))
    .map(([file]) => file);
}

/** Whether the writer normalizes the text and sends only the normalized text to the database function. */
function writerNormalizes(text: string): boolean {
  const source = code(text);
  const normalized = source.search(/\bconst\s+content\s*=\s*normalizeMemoryMarkdown\(/);
  const call = source.search(/\.rpc\(\s*["'`]write_memory_file["'`]/);
  return normalized >= 0 && call > normalized && /\bp_content:\s*content\s*,/.test(source.slice(call));
}

/** The values the schema assigns to `memory_files.content`, and whether any insert names the column. */
function schemaContentWrites(sql: string): { assigned: string[]; inserted: boolean } {
  const assigned = [...sql.matchAll(/update\s+public\.memory_files\s+set([\s\S]*?)(?:\bwhere\b|;)/gi)].flatMap((match) =>
    [...match[1].matchAll(/(?:^|[\s,])content\s*=\s*([^,\n]+)/g)].map((value) => value[1].trim()),
  );
  const inserted = [...sql.matchAll(/insert\s+into\s+public\.memory_files\s*\(([^)]*)\)/gi)].some((match) => /\bcontent\b/.test(match[1]));
  return { assigned, inserted };
}

describe("the memory document is written only through its normalization", () => {
  it("no production file but the memory file module writes the text", () => {
    const writers = filesThatWrite(Object.fromEntries(PRODUCTION_FILES.map((file) => [file, readFileSync(join(SRC, file), "utf8")])));
    expect(writers).toEqual([WRITER]);
  });

  it("the writer normalizes the text before the one call that stores it", () => {
    expect(writerNormalizes(readFileSync(join(SRC, WRITER), "utf8"))).toBe(true);
  });

  it("the schema writes the column only with the text it was given, or to empty it", () => {
    const { assigned, inserted } = schemaContentWrites(readFileSync(SCHEMA, "utf8"));
    expect(inserted).toBe(false);
    expect(assigned.length).toBeGreaterThan(0);
    expect(assigned.every((value) => value === "p_content" || value === "''")).toBe(true);
  });

  it("the scan lists a file that writes through a computed name, and not one that only reads", () => {
    expect(
      filesThatWrite({
        "a.ts": 'const table = "memory_files";\nawait db.from(table).update({ content: text }).eq("id", id);',
        "b.ts": 'await db.from("memory_files").select("content").eq("id", id);',
        "c.ts": 'const fn = "write_memory_file";\nawait db.rpc(fn, { p_content: text });',
      }),
    ).toEqual(["a.ts", "c.ts"]);
  });

  it("refuses another writer and accepts the ordinary reads", () => {
    // refused
    expect(callsWriteFunction('await db.rpc("write_memory_file", { p_content: text });')).toBe(true);
    expect(callsWriteFunction("await db\n  .rpc(\n    'write_memory_file',\n    args);")).toBe(true);
    expect(writesContentColumn('await db.from("memory_files").update({ content: text }).eq("id", id);')).toBe(true);
    expect(writesContentColumn('await db\n  .from("memory_files")\n  .upsert({ scope, content: text })\n  .select();')).toBe(true);
    expect(writesContentColumn("await db.from('memory_files').insert({ content: x });")).toBe(true);
    expect(writesThroughComputedName('const table = "memory_files";\nawait db.from(table).update({ content: text }).eq("id", id);')).toBe(true);
    expect(writesThroughComputedName('const fn = "write_memory_file";\nawait db.rpc(fn, { p_content: text });')).toBe(true);
    expect(writesThroughComputedName('await db["rpc"]("write_memory_file", { p_content: text });')).toBe(true);
    expect(writerNormalizes('await db.rpc("write_memory_file", { p_content: args.content });')).toBe(false);
    expect(writerNormalizes('const content = normalizeMemoryMarkdown(a);\nawait db.rpc("write_memory_file", { p_content: args.content });')).toBe(false);
    expect(schemaContentWrites("update public.memory_files\n  set content = p_other,\n      size_bytes = 1\n  where id = x;").assigned).toEqual(["p_other"]);
    expect(schemaContentWrites("insert into public.memory_files(scope, content) values ('user', 'x');").inserted).toBe(true);
    // accepted
    expect(callsWriteFunction('// db.rpc("write_memory_file", x) is the one writer\nconst a = 1;')).toBe(false);
    expect(callsWriteFunction('await db.rpc("wipe_memory_file", { p_memory_file_id: id });')).toBe(false);
    expect(writesThroughComputedName('await db.from(table).update({ content: text });')).toBe(false);
    expect(writesThroughComputedName('await db.from("memory_files").select("content").eq("id", id);')).toBe(false);
    expect(writesContentColumn('await db.from("memory_files").select("project_id, content").eq("scope", "project");')).toBe(false);
    expect(writesContentColumn('await db.from("memory_files").upsert({ scope, enabled: true }, { onConflict: "user_id" }).select("*");')).toBe(false);
    expect(writerNormalizes('const content = normalizeMemoryMarkdown(args.content);\nawait db.rpc("write_memory_file", {\n  p_content: content,\n});')).toBe(true);
    expect(schemaContentWrites("update public.memory_files\n  set content = '',\n      size_bytes = 0\n  where id = x;").assigned).toEqual(["''"]);
    expect(schemaContentWrites("insert into public.memory_files(scope, user_id, enabled) values ('user', u, true);").inserted).toBe(false);
    expect(PRODUCTION_FILES).not.toContain("__tests__/memoryWriters.test.ts");
  });
});
