import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the migration of a client's access (20261213_08, Donna layer 7, C7-4) must be, read as text (the database itself, with its
// triggers and constraints, is integration/clientAccess.postgres.test.ts, which only runs where a disposable PostgreSQL is given):
// re-runnable, in the ledger of schema.sql once and folded into it, every table guarded with its triggers named (also against
// TRUNCATE), RLS on with no browser privilege, a fixed search_path on every function, no automatic deletion, no check that
// leaves a NULL hole, and no grant beyond select/insert (and the one column of a session).
const NAME = "20261213_08_litt_client_access.sql";
const sql = readFileSync(resolve(__dirname, "../../migrations", NAME), "utf8");
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (text: string) => text.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(sql);
const TABLES = ["client_account_totp_setups", "client_account_credentials", "client_terms_acceptances", "client_sessions", "client_session_revocations", "client_account_totp_uses"];

describe("the migration of a client's access", () => {
  it("is re-runnable: nothing is created or replaced without its guard", () => {
    for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
    for (const match of body.matchAll(/create\s+function/gi)) throw new Error(`not create or replace: ${match[0]}`);
    for (const [, name, table] of body.matchAll(/create trigger (\w+)[\s\S]*?on (public\.\w+)/gi))
      expect(body, `${name} is dropped before it is created`).toContain(`drop trigger if exists ${name} on ${table};`);
    expect(sql.startsWith("-- Migration date: 2026-12-13")).toBe(true);
    expect(body).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });

  it("is in the ledger of schema.sql once, after the one before it, and its statements are folded into schema.sql", () => {
    expect(schema.split(`('${NAME}')`)).toHaveLength(2);
    expect(schema.indexOf(`('${NAME}')`)).toBeGreaterThan(schema.indexOf("('20261213_07_litt_donna_conversations.sql')"));
    const first = body.indexOf("create table if not exists public.client_account_totp_setups");
    expect(first).toBeGreaterThan(-1);
    expect(code(schema)).toContain(body.slice(first).trim());
  });

  it("every table is guarded: triggers named, also against TRUNCATE; RLS on; no browser privilege; no policy", () => {
    for (const trigger of [
      "client_account_totp_setups_guard_trigger", "client_account_totp_setups_no_truncate_trigger",
      "client_account_credentials_guard_trigger", "client_account_credentials_no_truncate_trigger",
      "client_account_credentials_used_event_trigger", "client_account_credentials_revoke_sessions_trigger",
      "client_terms_acceptances_guard_trigger", "client_terms_acceptances_no_truncate_trigger",
      "client_sessions_guard_trigger", "client_sessions_no_truncate_trigger",
      "client_session_revocations_guard_trigger", "client_session_revocations_no_truncate_trigger",
      "client_account_totp_uses_guard_trigger", "client_account_totp_uses_no_truncate_trigger",
    ]) expect(body).toContain(`create trigger ${trigger}`);
    for (const table of TABLES) {
      expect(body).toMatch(new RegExp(`before insert or update or delete on public\\.${table}\\b`));
      expect(body).toMatch(new RegExp(`before truncate on public\\.${table}\\b`));
      expect(body).toContain(`alter table public.${table} enable row level security;`);
      expect(body).toContain(`revoke all on public.${table} from public, anon, authenticated;`);
      expect(body).toContain(`grant select, insert on public.${table} to service_role;`);
    }
    expect(body).not.toMatch(/create policy/i);
    expect(body).not.toMatch(/grant [^;]*\b(delete|truncate|all)\b[^;]* to /i);
    expect(body).not.toMatch(/grant [^;]*\bto\s+(anon|authenticated|public)\b/i);
  });

  it("the only update the backend role may do is last_seen_at of a session", () => {
    const updates = [...body.matchAll(/grant\s+[^;]*\bupdate\b[^;]*;/gi)].map((match) => match[0].replace(/\s+/g, " "));
    expect(updates).toEqual(["grant update (last_seen_at) on public.client_sessions to service_role;"]);
  });

  it("every function has a fixed search_path and is not open to the public, and none is security definer", () => {
    const functions = [...body.matchAll(/create or replace function (public\.\w+)\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$;/gi)];
    expect(functions.map((match) => match[1])).toEqual([
      "public.client_account_totp_setups_guard", "public.client_account_credentials_guard", "public.client_account_credentials_used_event",
      "public.client_account_credentials_revoke_sessions", "public.client_terms_acceptances_guard", "public.client_sessions_guard",
      "public.client_session_revocations_guard", "public.client_account_totp_uses_guard",
    ]);
    for (const [whole, name] of functions) {
      expect(whole, `${name} fixes its search_path`).toContain("set search_path = public");
      expect(whole, `${name} runs with the caller's rights`).not.toMatch(/security definer/i);
      expect(body).toMatch(new RegExp(`revoke all on function ${name.replace(".", "\\.")}\\(\\) from public, anon, authenticated;`));
    }
  });

  it("an account is not a firm user, and no password, secret or token is kept in the clear", () => {
    expect(body).not.toMatch(/references\s+(auth\.users|public\.org_members|public\.matter_memberships|public\.user_profiles)/i);
    const columns = [...body.matchAll(/^\s{2}(\w+)\s+(?:uuid|text|bigint|timestamptz)\b/gim)].map((match) => match[1]);
    for (const name of columns.filter((column) => /password|secret|token|totp|code/i.test(column)))
      expect(["password_hash", "secret_encrypted", "secret_iv", "secret_tag", "token_hash"], name).toContain(name);
    expect(body).toContain("password_hash ~ '^scrypt[$]");
  });

  it("no check leaves a NULL hole: every constrained column is not null", () => {
    for (const table of TABLES) {
      const definition = body.slice(body.indexOf(`create table if not exists public.${table} (`));
      const create = definition.slice(0, definition.indexOf("\n);"));
      for (const [, column] of create.matchAll(/^\s{2}(version|token_hash|password_hash|secret_encrypted|secret_iv|secret_tag|expires_at|last_seen_at|reason)\s+\w+(?![^\n]*not null)/gm))
        throw new Error(`${table}.${column} is constrained but can be NULL`);
    }
  });

  it("deletes nothing automatically: no delete, truncate, drop table or schedule (retention is an open decision, TD-008)", () => {
    expect(body).not.toMatch(/\bdelete\s+from\b/i);
    expect(body).not.toMatch(/^\s*truncate\b/im);
    expect(body).not.toMatch(/\bdrop\s+table\b/i);
    expect(body).not.toMatch(/cron\.|pg_cron|\bschedule\b/i);
    expect(sql).toContain("TD-008");
  });
});
