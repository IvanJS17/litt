import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The migration of the portal's send id (C7-5b), read as text (the database itself is integration/clientPortalDoor.postgres.test.ts):
// re-runnable, in the ledger of schema.sql once, and its statements folded into schema.sql.
const NAME = "20261214_01_litt_portal_send_id.sql";
const migration = readFileSync(resolve(__dirname, "../../migrations", NAME), "utf8");
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (sql: string) => sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(migration);

describe("the migration of the portal's send id", () => {
    it("is dated, re-runnable and has no transaction of its own", () => {
        expect(migration.startsWith("-- Migration date: 2026-12-14")).toBe(true);
        expect(body).not.toMatch(/^\s*(begin|commit)\b/im);
        for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
        for (const match of body.matchAll(/add\s+column\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
        const added = [...body.matchAll(/alter table (public\.\w+)\s+add constraint (\w+)/gi)];
        expect(added).toHaveLength(1);
        for (const [, table, name] of added) expect(body).toContain(`alter table ${table} drop constraint if exists ${name};`);
    });

    it("makes one record per account and message id, and is in the ledger once and folded into schema.sql", () => {
        expect(body).toMatch(/create unique index if not exists client_assistant_events_send_once\s+on public\.client_assistant_events \(client_account_id, client_message_id\) where client_message_id is not null/);
        expect(schema.split(`('${NAME}')`)).toHaveLength(2);
        expect(code(schema)).toContain(body.trim());
    });
});
