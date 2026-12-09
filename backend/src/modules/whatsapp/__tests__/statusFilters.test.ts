import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Text of a client must never be cleared, deleted or overwritten on a row that is in another state than the writer thinks:
// every update or delete of `whatsapp_messages` in the module names the status it acts on (a text scan of each statement).
const FILES = ["whatsapp.batch.ts", "whatsapp.sink.ts"].map((name) => [name, readFileSync(join(__dirname, "..", name), "utf8")] as const);

const unfiltered = (source: string): string[] =>
  source
    .split(";")
    .filter((statement) => /from\("whatsapp_messages"\)[\s\S]*\.(update|delete)\(/.test(statement))
    .filter((statement) => !/\.(eq|in)\(\s*"status"/.test(statement))
    .map((statement) => statement.trim().slice(0, 120));

describe("every change of a stored message names the status it acts on", () => {
  it("finds the statements (the scan is not empty) and none lacks a status filter", () => {
    expect(FILES.flatMap(([, source]) => source.match(/from\("whatsapp_messages"\)[\s\S]*?\.(update|delete)\(/g) ?? []).length).toBeGreaterThan(8);
    for (const [name, source] of FILES) expect(unfiltered(source), name).toEqual([]);
  });
  it("sees an unfiltered one", () => {
    expect(unfiltered('await db.from("whatsapp_messages").update({ body: null }).eq("batch_id", id);')).toHaveLength(1);
    expect(unfiltered('await db.from("whatsapp_messages").update({ body: null }).eq("batch_id", id).eq("status", "written");')).toEqual([]);
  });
});
