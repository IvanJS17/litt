import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the migration of the client accounts (20261213_05, Donna layer 7, C7-1 and C7-2) must be, read as text (the database itself, with
// its triggers and constraints, is integration/clientAccounts.postgres.test.ts, which only runs where a disposable PostgreSQL is given
// (CI's `postgres` job does), so this file is what CI checks everywhere): re-runnable, in the ledger of schema.sql once, folded into
// schema.sql, every table insert-only with its triggers named (also against TRUNCATE), RLS on with no browser privilege, a fixed
// search_path on every function, no password or session column, no automatic deletion, and no check that compares a nullable column
// without `is [not] null` / `is not distinct from`.
const NAME = "20261213_05_litt_client_accounts.sql";
const sql = readFileSync(resolve(__dirname, "../../migrations", NAME), "utf8");
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (text: string) => text.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(sql);
const TABLES = ["org_client_accounts_events", "client_accounts", "client_account_events"];

describe("the migration of the client accounts", () => {
  it("is re-runnable: nothing is created or replaced without its guard", () => {
    for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
    for (const match of body.matchAll(/create\s+function/gi)) throw new Error(`not create or replace: ${match[0]}`);
    for (const [, name, table] of body.matchAll(/create trigger (\w+)[\s\S]*?on (public\.\w+)/gi))
      expect(body, `${name} is dropped before it is created`).toContain(`drop trigger if exists ${name} on ${table};`);
    expect(sql.startsWith("-- Migration date: 2026-12-13")).toBe(true);
  });

  it("is in the ledger of schema.sql once, after the one before it, and its statements are folded into schema.sql", () => {
    expect(schema.split(`('${NAME}')`)).toHaveLength(2);
    expect(schema.indexOf(`('${NAME}')`)).toBeGreaterThan(schema.indexOf("('20261213_04_litt_service_role_helper_grants.sql')"));
    const first = body.indexOf("create table if not exists public.org_client_accounts_events");
    expect(first).toBeGreaterThan(-1);
    expect(code(schema)).toContain(body.slice(first).trim());
  });

  it("every table is insert-only: triggers named, also against TRUNCATE; RLS on; no browser privilege; the backend role only selects and inserts", () => {
    for (const trigger of [
      "org_client_accounts_events_guard_trigger", "org_client_accounts_events_no_truncate_trigger",
      "client_accounts_guard_trigger", "client_accounts_no_truncate_trigger", "client_accounts_created_event_trigger",
      "client_account_events_guard_trigger", "client_account_events_no_truncate_trigger",
    ]) expect(body).toContain(`create trigger ${trigger}`);
    for (const table of TABLES) {
      expect(body).toMatch(new RegExp(`before insert or update or delete on public\\.${table}\\b`));
      expect(body).toMatch(new RegExp(`before truncate on public\\.${table}\\b`));
      expect(body).toContain(`alter table public.${table} enable row level security;`);
      expect(body).toContain(`revoke all on public.${table} from public, anon, authenticated;`);
      expect(body).toContain(`grant select, insert on public.${table} to service_role;`);
    }
    expect(body).not.toMatch(/create policy/i);
    expect(body).not.toMatch(/grant [^;]*\b(update|delete|truncate|all)\b[^;]* to /i);
    expect(body).not.toMatch(/grant [^;]*\bto\s+(anon|authenticated|public)\b/i);
  });

  it("every function has a fixed search_path and is not open to the public", () => {
    const functions = [...body.matchAll(/create or replace function (public\.\w+)\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$;/gi)];
    expect(functions.map((match) => match[1])).toEqual([
      "public.org_client_accounts_events_guard", "public.client_accounts_guard", "public.client_accounts_created_event", "public.client_account_events_guard",
    ]);
    for (const [whole, name] of functions) {
      expect(whole, `${name} fixes its search_path`).toContain("set search_path = public");
      expect(whole, `${name} runs with the caller's rights`).not.toMatch(/security definer/i);
      expect(body).toMatch(new RegExp(`revoke all on function ${name.replace(".", "\\.")}\\(\\) from public, anon, authenticated;`));
    }
  });

  it("an account is not a user: no credential, no session, no foreign key to auth.users, no firm or matter membership", () => {
    expect(body).not.toMatch(/\b(password|passwd|hash|token|secret|session|phone|number)\b/i);
    expect(body).not.toMatch(/references\s+(auth\.users|public\.org_members|public\.matter_memberships|public\.user_profiles)/i);
    expect(body).toMatch(/created_by uuid not null,/);
    expect(body).toContain("unique (person_id)");
  });

  it("no check compares a nullable column with = or in without is not null / is not distinct from", () => {
    const shape = body.slice(body.indexOf("constraint client_account_events_shape"), body.indexOf("create unique index if not exists client_account_events_seq_idx"));
    expect(shape).toContain("reason is null and actor_user_id is not null");
    expect(shape).toContain("reason is not null");
    expect(shape).toContain("reason is not distinct from 'system'");
    expect(shape).not.toMatch(/\b(reason|actor_user_id)\s*(=|in\b)/);
    expect(body).toContain("reason text check (reason is null or reason in ('lawyer', 'system'))");
  });

  it("deletes nothing automatically: no delete, truncate, drop table or schedule (retention is an open decision, TD-008)", () => {
    expect(body).not.toMatch(/\bdelete\s+from\b/i);
    expect(body).not.toMatch(/^\s*truncate\b/im);
    expect(body).not.toMatch(/\bdrop\s+table\b/i);
    expect(body).not.toMatch(/cron\.|pg_cron|\bschedule\b/i);
    expect(sql).toContain("TD-008");
  });
});
