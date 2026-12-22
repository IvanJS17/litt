import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
    DOCUMENT_EVIDENCE_REFS,
    PROJECT_EVIDENCE_REFS,
} from "../application/accounts/dataCleanup";

// TD-008: AI evidence refers to documents and matters with `on delete restrict`.
// The bulk deletes read these references first and keep what evidence holds.
// This scan fails when schema.sql gains (or changes) an `ai_*` foreign key to
// documents/projects that the lists in dataCleanup.ts do not cover.
const schema = readFileSync(resolve(process.cwd(), "schema.sql"), "utf8");

function aiForeignKeys(target: "documents" | "projects"): string[] {
    const found = new Set<string>();
    const tables = schema.split(/create table (?:if not exists )?public\./).slice(1);
    for (const block of tables) {
        const name = block.slice(0, block.indexOf(" ("));
        if (!name.startsWith("ai_")) continue;
        const body = block.slice(0, block.indexOf("\n);"));
        const ref = new RegExp(
            `(?:foreign key \\((\\w+)\\)|^\\s*(\\w+) uuid\\b[^\\n]*?)\\s*references public\\.${target}\\(`,
            "gm",
        );
        for (const m of body.matchAll(ref)) found.add(`${name}.${m[1] ?? m[2]}`);
    }
    return [...found].sort();
}

const listed = (refs: readonly (readonly [string, string])[]) =>
    refs.map(([table, column]) => `${table}.${column}`).sort();

describe("AI-evidence guard against schema.sql", () => {
    it("DOCUMENT_EVIDENCE_REFS lists every ai_* reference to documents", () => {
        expect(listed(DOCUMENT_EVIDENCE_REFS)).toEqual(aiForeignKeys("documents"));
    });

    it("PROJECT_EVIDENCE_REFS lists every ai_* reference to projects", () => {
        expect(listed(PROJECT_EVIDENCE_REFS)).toEqual(aiForeignKeys("projects"));
    });
});
