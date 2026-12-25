// Every production file that creates stored document bytes asks the storage limit in the same
// file, before it writes: through `requireStorageRoom`, through the copy check (`askRoomForBatch`,
// or a `room` passed to `copyDocumentVersionFiles`), or through the upload-session function that
// checks in the database (`create_upload_session`). A file that creates stored bytes and does
// none of these must be in ALLOWED_WITHOUT_ASKING, each entry saying why it adds no counted bytes
// or who asks for it.
//
// "Creates stored document bytes" is a text scan of the production sources (comments removed):
//   - a call of a version-creating function of the documents module
//     (createDocumentVersion, createDocumentVersions, updateDocumentVersion);
//   - `.rpc("<name>")` of a database function that inserts into `document_versions`, directly
//     or by calling another function that does; the names are derived from `schema.sql` here,
//     so a new function is noticed;
//   - an insert into `document_versions` written in the file (query builder or SQL text).
//
// What it cannot see: a writer that reaches those functions only through another file's helper
// (the helper's file is the one that is checked, so each caller is only as covered as its
// helper); a function name or table built at run time; a database function that gets its caller
// through a trigger or a scheduled job instead of `.rpc`; an ask that is present but placed
// after the write, or made for the wrong size or space (the tests of each writer cover that);
// bytes stored without a `document_versions` row. Only presence of the ask in the same file is
// checked.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "..");
const SCHEMA = resolve(SRC, "..", "schema.sql");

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

/** Source without comments, so that a comment may describe what the code does not do. */
export function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Version-creating functions of the documents module (`documents.lifecycle.ts`, re-exported by `documents.service.ts`). */
const VERSION_FUNCTIONS = ["createDocumentVersion", "createDocumentVersions", "updateDocumentVersion", "commitDocumentEditBatch", "commitDocumentBatchWithdrawal"];

/**
 * Names of the database functions that insert into `document_versions`, directly or by calling
 * one that does, read from the schema text.
 */
export function versionInsertingFunctions(schema: string): string[] {
  const bodies = new Map<string, string>();
  for (const part of schema.split(/(?=create or replace function public\.)/)) {
    const name = /^create or replace function public\.(\w+)/.exec(part)?.[1];
    if (!name) continue;
    const end = part.indexOf("\n$$;");
    bodies.set(name, end > 0 ? part.slice(0, end) : part);
  }
  const found = new Set(
    [...bodies].filter(([, body]) => /insert\s+into\s+public\.document_versions\b/i.test(body)).map(([name]) => name),
  );
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, body] of bodies) {
      if (!found.has(name) && [...found].some((known) => new RegExp(String.raw`\b${known}\s*\(`).test(body))) {
        found.add(name);
        grew = true;
      }
    }
  }
  return [...found].sort();
}

/** What in a file's source creates stored document bytes; empty when nothing does. */
export function creations(text: string, rpcNames: string[]): string[] {
  const source = code(text);
  const out: string[] = [];
  for (const name of VERSION_FUNCTIONS)
    if (new RegExp(String.raw`(?<![.\w])(?<!function\s)${name}\s*\(`).test(source)) out.push(name);
  for (const name of rpcNames)
    if (new RegExp(String.raw`\.rpc\(\s*["'\x60]${name}["'\x60]`).test(source)) out.push(`rpc ${name}`);
  if (/from\(\s*["']document_versions["']\s*\)\s*\.(?:insert|upsert)\b/.test(source)) out.push("insert document_versions");
  if (/insert\s+into\s+(?:public\.)?document_versions\b/i.test(source)) out.push("insert document_versions (sql)");
  return out;
}

/** Whether the file asks the storage limit, by one of the three known ways. */
export function asks(text: string): boolean {
  const source = code(text);
  return (
    /\brequireStorageRoom\b/.test(source) ||
    /\baskRoomForBatch\b/.test(source) ||
    /copyDocumentVersionFiles\([\s\S]{0,800}?\broom\b/.test(source) ||
    /\bcreate_upload_session\b/.test(source)
  );
}

/** Files that create stored bytes without asking in the same file, and why that is right. */
const ALLOWED_WITHOUT_ASKING = new Map<string, string>([
  [
    "modules/documents/documents.lifecycle.ts",
    "defines the version-creating functions; every caller asks before it calls them (this test checks the callers)",
  ],
  [
    "modules/uploads/uploads.processing.ts",
    "completes an upload session: its bytes were asked for when the session was opened, by create_upload_session in uploads.sessions.ts",
  ],
]);

const files = walk(SRC)
  .map((file) => relative(SRC, file).split(sep).join("/"))
  .filter((file) => !isTestFile(file));
const read = (file: string) => readFileSync(join(SRC, file), "utf8");

describe("a writer of stored document bytes asks the storage limit", () => {
  const rpcNames = versionInsertingFunctions(readFileSync(SCHEMA, "utf8"));

  it("derives the database functions that insert a document version from the schema", () => {
    expect(rpcNames).toEqual(
      expect.arrayContaining(["create_document_version", "create_document_versions", "append_ai_review_export"]),
    );
  });

  it("is true of every production file that creates them, or the file is listed with its reason", () => {
    const writers = files.filter((file) => creations(read(file), rpcNames).length > 0);
    expect(writers.length).toBeGreaterThan(8);
    const silent = writers.filter((file) => !asks(read(file)) && !ALLOWED_WITHOUT_ASKING.has(file));
    expect(silent).toEqual([]);
  });

  it("lists in the allow-list only files that create bytes and do not ask, each with a reason", () => {
    for (const [file, reason] of ALLOWED_WITHOUT_ASKING) {
      expect(files, file).toContain(file);
      expect(reason.length, file).toBeGreaterThan(20);
      expect(creations(read(file), rpcNames).length, file).toBeGreaterThan(0);
      expect(asks(read(file)), file).toBe(false);
    }
  });

  it("recognises each way of creating bytes and each way of asking", () => {
    expect(creations("await createDocumentVersion(db, v);", rpcNames)).toEqual(["createDocumentVersion"]);
    expect(creations("function createDocumentVersion(db) {}", rpcNames)).toEqual([]);
    expect(creations("// createDocumentVersion(db, v)", rpcNames)).toEqual([]);
    expect(creations('await db.rpc("create_document_version", {})', rpcNames)).toEqual(["rpc create_document_version"]);
    expect(creations('await db.from("document_versions").insert(row)', rpcNames)).toEqual(["insert document_versions"]);
    expect(asks("await requireStorageRoom(db, a, 1)")).toBe(true);
    expect(asks("await askRoomForBatch(room, 1)")).toBe(true);
    expect(asks("await copyDocumentVersionFiles(db, { room })")).toBe(true);
    expect(asks('await db.rpc("create_upload_session", {})')).toBe(true);
    expect(asks("// requireStorageRoom would go here")).toBe(false);
    expect(asks("await copyDocumentVersionFiles(db, {})")).toBe(false);
  });

  it("derives a function that inserts a version, or calls one that does", () => {
    const schema = [
      "create or replace function public.a_writer(x int)\nreturns void as $$\nbegin\n  insert into public.document_versions(id) values (x);\nend;\n$$;",
      "create or replace function public.a_caller(x int)\nreturns void as $$\nbegin\n  perform public.a_writer(x);\nend;\n$$;",
      "create or replace function public.unrelated(x int)\nreturns void as $$\nbegin\n  perform 1;\nend;\n$$;",
    ].join("\n");
    expect(versionInsertingFunctions(schema)).toEqual(["a_caller", "a_writer"]);
  });
});
