import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the two migrations of 2026-12-13 (the reply reserve of the C6-5 review and the answer cap of C6-6) must be, read as text (the database itself, with its locks and counts, is
// donnaAnswerCap.postgres.test.ts, which only runs where a disposable PostgreSQL is given): re-runnable, in the ledger of
// schema.sql once, folded into schema.sql, with the indexes the sweep and the hourly count use, the cap and reservation tables
// insert-only with their triggers named, RLS on, minimal grants, a fixed search_path on every function, and NO automatic
// deletion of the reply rows (their retention is an open decision, TD-008).
const RESERVE = "20261213_01_litt_whatsapp_donna_reply_reserve.sql";
const CAP = "20261213_02_litt_donna_answer_cap.sql";
const read = (name: string) => readFileSync(resolve(__dirname, "../../migrations", name), "utf8");
const migration = `${read(RESERVE)}\n${read(CAP)}`;
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (sql: string) => sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(migration);

describe("the migration of the assistant's answer cap and the reserves of C6-5", () => {
  it("is re-runnable: nothing is created, added or replaced without its guard", () => {
    for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
    for (const match of body.matchAll(/add\s+column\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
    for (const match of body.matchAll(/create\s+function/gi)) throw new Error(`not create or replace: ${match[0]}`);
    for (const [, table, name] of body.matchAll(/alter table (public\.\w+)\s+add constraint (\w+)/gi))
      expect(body, `${name} is dropped before it is added`).toContain(`alter table ${table} drop constraint if exists ${name};`);
    for (const [, name, table] of body.matchAll(/create trigger (\w+)[\s\S]*?on (public\.\w+)/gi))
      expect(body, `${name} is dropped before it is created`).toContain(`drop trigger if exists ${name} on ${table};`);
  });

  it("is in the ledger of schema.sql once, and its statements are folded into schema.sql", () => {
    for (const name of [RESERVE, CAP]) expect(schema.split(`('${name}')`), name).toHaveLength(2);
    for (const marker of [
      "create table if not exists public.client_assistant_cap_events",
      "create table if not exists public.client_assistant_reservations",
      "create or replace function public.reserve_client_assistant_answer(",
      "create or replace function public.reserve_whatsapp_donna_reply(",
      "whatsapp_donna_replies_group_hour_idx",
      "whatsapp_donna_replies_reserved_idx",
    ])
      expect(schema, marker).toContain(marker);
    // The very statements of each migration, after its header, are in schema.sql.
    const flat = code(schema);
    expect(flat).toContain(code(read(CAP)).slice(code(read(CAP)).indexOf("create table if not exists public.client_assistant_cap_events")).trim());
    expect(flat).toContain(code(read(RESERVE)).slice(code(read(RESERVE)).indexOf("alter table public.whatsapp_donna_replies")).trim());
  });

  it("(R3) indexes the hourly count of a group and the sweep of rows nobody finished", () => {
    expect(body).toMatch(/create index if not exists whatsapp_donna_replies_group_hour_idx\s+on public\.whatsapp_donna_replies \(org_id, group_jid, created_at desc\)/);
    expect(body).toMatch(/create index if not exists whatsapp_donna_replies_reserved_idx\s+on public\.whatsapp_donna_replies \(created_at\)\s+where status = 'reserved'/);
    // The sweep of pending rows already has its own partial index (20261212_09).
    expect(schema).toMatch(/whatsapp_donna_replies_pending_idx\s+on public\.whatsapp_donna_replies \(created_at\)\s+where status = 'pending'/);
  });

  it("(R3) deletes nothing automatically: no delete, truncate, drop table or schedule touches the reply rows or the assistant's records", () => {
    expect(body).not.toMatch(/\bdelete\s+from\b/i);
    expect(body).not.toMatch(/^\s*truncate\b/im);
    expect(body).not.toMatch(/\bdrop\s+table\b/i);
    expect(body).not.toMatch(/cron\.|pg_cron|\bschedule\b/i);
    expect(read(RESERVE)).toContain("TD-008");
  });

  it("the cap and reservation records are insert-only with named triggers, behind RLS, with minimal grants", () => {
    for (const trigger of [
      "client_assistant_cap_events_guard_trigger",
      "client_assistant_cap_events_no_truncate_trigger",
      "client_assistant_reservations_guard_trigger",
      "client_assistant_reservations_no_truncate_trigger",
    ])
      expect(body).toContain(`create trigger ${trigger}`);
    for (const table of ["client_assistant_cap_events", "client_assistant_reservations"]) {
      expect(body).toContain(`alter table public.${table} enable row level security;`);
      expect(body).toContain(`revoke all on public.${table} from public, anon, authenticated;`);
      expect(body).toContain(`grant select, insert on public.${table} to service_role;`);
    }
    expect(body).not.toMatch(/grant [^;]*\b(update|delete|truncate|all)\b[^;]* to service_role/i);
  });

  it("every function has a fixed search_path and may be run only by the backend role", () => {
    const functions = [...body.matchAll(/create or replace function (public\.\w+)\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$;/gi)];
    expect(functions.map((match) => match[1])).toEqual([
      "public.reserve_whatsapp_donna_reply",
      "public.client_assistant_cap_events_guard",
      "public.reserve_client_assistant_answer",
    ]);
    for (const [text] of functions) expect(text).toContain("set search_path = public");
    expect(body).toMatch(/revoke all on function public\.reserve_client_assistant_answer\([^)]*\) from public, anon, authenticated;/);
    expect(body).toMatch(/grant execute on function public\.reserve_client_assistant_answer\([^)]*\) to service_role;/);
    expect(body).toMatch(/revoke all on function public\.reserve_whatsapp_donna_reply\([^)]*\) from public, anon, authenticated;/);
    expect(body).toMatch(/grant execute on function public\.reserve_whatsapp_donna_reply\([^)]*\) to service_role;/);
  });

  it("takes the lock before it counts, in both functions", () => {
    for (const fn of ["reserve_client_assistant_answer", "reserve_whatsapp_donna_reply"]) {
      const text = body.slice(body.indexOf(`function public.${fn}(`));
      expect(text.indexOf("pg_advisory_xact_lock")).toBeGreaterThan(-1);
      expect(text.indexOf("pg_advisory_xact_lock")).toBeLessThan(text.indexOf("count(*)"));
    }
  });

  it("a CHECK never compares a nullable column with = or in without saying it is not null", () => {
    expect(body).toMatch(/reason is null or reason in \(/);
    expect(body).toMatch(/origin is not distinct from 'client_donna'/);
    expect(body).not.toMatch(/\b(reason|origin|reply_text|sent_wa_message_id)\s*=\s*'/);
  });
});
