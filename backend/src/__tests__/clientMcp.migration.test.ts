import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the migration of the client's own MCP (C7-6) must be, read as text (the database itself needs a disposable PostgreSQL): re-runnable,
// in the ledger of schema.sql once, folded into schema.sql, a holder per connection that can be neither both nor none, and every check of
// `door` changed drop-before-create.
const NAME = "20261214_02_litt_client_mcp.sql";
const migration = readFileSync(resolve(__dirname, "../../migrations", NAME), "utf8");
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (sql: string) => sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(migration);

describe("the migration of the client's own MCP", () => {
    it("is re-runnable: nothing is created or added without its guard, and every constraint is dropped before it is added", () => {
        expect(migration.startsWith("-- Migration date: 2026-12-14")).toBe(true);
        expect(body).not.toMatch(/^\s*(begin|commit)\b/im);
        for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
        for (const match of body.matchAll(/add\s+column\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
        const added = [...body.matchAll(/alter table (public\.\w+)\s+add constraint (\w+)/gi)];
        expect(added.length).toBe(7);
        for (const [, table, name] of added) expect(body, `${name} is dropped before it is added`).toContain(`alter table ${table} drop constraint if exists ${name};`);
    });

    it("gives a connection ONE holder, a user or a client account, and ties the client's resource to the account", () => {
        expect(body).toContain("alter table public.mcp_grants alter column user_id drop not null;");
        expect(body).toMatch(/client_account_id uuid references public\.client_accounts\(id\) on delete cascade/);
        expect(body).toMatch(/check \(\(user_id is null\) <> \(client_account_id is null\)\)/);
        expect(body).toMatch(/check \(\(client_account_id is not null\) = \(resource like '%\/client-mcp'\)\)/);
        // The record of calls and of decisions names the account too (no foreign key: the record outlives it).
        expect(body).toMatch(/alter table public\.mcp_oauth_audit add column if not exists client_account_id uuid;/);
        expect(body).toMatch(/alter table public\.mcp_tool_calls add column if not exists client_account_id uuid;/);
    });

    it("adds the `mcp` door to every check that lists the doors, and lets it name its account and its send like the portal", () => {
        expect(body).toContain("door in ('prueba', 'whatsapp', 'portal', 'mcp')");
        expect(body).toContain("door in ('whatsapp', 'portal', 'mcp')");
        expect(body).toMatch(/\(door in \('portal', 'mcp'\)\) = \(client_account_id is not null\)/);
        expect(body).toMatch(/client_message_id is null or door in \('portal', 'mcp'\)/);
    });

    it("is in the ledger of schema.sql once, and its statements are folded into schema.sql after every constraint they replace", () => {
        expect(schema.split(`('${NAME}')`)).toHaveLength(2);
        const flat = code(schema);
        expect(flat).toContain(body.slice(body.indexOf("alter table public.mcp_grants alter column user_id drop not null")).trim());
        const folded = flat.lastIndexOf("alter table public.mcp_grants alter column user_id drop not null");
        for (const name of ["client_assistant_events_door_check", "client_assistant_events_account_shape", "client_assistant_events_request_shape", "client_assistant_events_message_shape", "client_assistant_reservations_door_check"])
            expect(flat.lastIndexOf(`add constraint ${name}`), `${name}: the last definition is the folded one`).toBeGreaterThan(folded);
    });
});
