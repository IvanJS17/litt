import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the migration of the portal door (C7-5) must be, read as text (the database itself is integration/clientPortalDoor.postgres.test.ts,
// which only runs where a disposable PostgreSQL is given): re-runnable, in the ledger of schema.sql once, folded into schema.sql, and a
// check of `door` changed drop-before-create everywhere it is listed.
const NAME = "20261213_09_litt_client_portal_door.sql";
const migration = readFileSync(resolve(__dirname, "../../migrations", NAME), "utf8");
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (sql: string) => sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(migration);

describe("the migration of the portal door", () => {
    it("is re-runnable: nothing is created or added without its guard, and every constraint is dropped before it is added", () => {
        expect(migration.startsWith("-- Migration date: 2026-12-13")).toBe(true);
        expect(body).not.toMatch(/^\s*(begin|commit)\b/im);
        for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
        for (const match of body.matchAll(/add\s+column\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
        const added = [...body.matchAll(/alter table (public\.\w+)\s+add constraint (\w+)/gi)];
        expect(added.length).toBe(5);
        for (const [, table, name] of added) expect(body, `${name} is dropped before it is added`).toContain(`alter table ${table} drop constraint if exists ${name};`);
    });

    it("changes the check of `door` in both tables that list it, and no other table still lists only the two old doors", () => {
        expect(body).toContain("door in ('prueba', 'whatsapp', 'portal')");
        expect(body).toContain("door in ('whatsapp', 'portal')");
        expect(body).toContain("client_account_id is not null");
        expect(body).toMatch(/\(door = 'portal'\) = \(client_account_id is not null\)/);
        expect(body).toMatch(/foreign key \(client_account_id, matter_id\) references public\.client_accounts\(id, matter_id\)/);
    });

    it("is in the ledger of schema.sql once, and its statements are folded into schema.sql after the last constraint they replace", () => {
        expect(schema.split(`('${NAME}')`)).toHaveLength(2);
        const flat = code(schema);
        expect(flat).toContain(body.slice(body.indexOf("alter table public.client_assistant_events drop constraint if exists client_assistant_events_door_check")).trim());
        const folded = flat.lastIndexOf("client_assistant_events_door_check");
        for (const old of ["client_assistant_events_request_shape", "client_assistant_reservations (", "client_assistant_events_sender_shape"]) expect(flat.indexOf(old)).toBeGreaterThan(-1);
        expect(flat.lastIndexOf("client_assistant_events_request_shape")).toBeGreaterThan(folded);
    });
});
