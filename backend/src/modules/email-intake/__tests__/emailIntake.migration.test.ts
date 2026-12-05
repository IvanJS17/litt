import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The migration of the email intake (20261204_07), read as text: the shape every table must keep.
// (migrationLedger.test.ts checks that the file is listed in schema.sql; the Postgres suites are opt in.)
const backend = resolve(__dirname, "../../../..");
const FILE = "20261204_07_litt_email_intake.sql";
const migration = readFileSync(join(backend, "migrations", FILE), "utf8");
const schema = readFileSync(join(backend, "schema.sql"), "utf8");
const TABLES = ["email_intake_mailboxes", "email_intake_rules", "email_intake_messages"];

describe("migration 20261204_07 (email intake)", () => {
  it("starts with its date and holds no transaction statements", () => {
    expect(migration.startsWith("-- Migration date: 2026-12-04")).toBe(true);
    expect(migration).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });

  it.each(TABLES)("%s has RLS on, no policy, no browser privilege and only service_role writes", (table) => {
    expect(migration).toMatch(new RegExp(`alter table public\\.${table} enable row level security`));
    expect(migration).not.toMatch(new RegExp(`create policy[^;]*public\\.${table}`, "i"));
    expect(migration).toMatch(new RegExp(`revoke all on [^;]*public\\.${table}[^;]*from public, anon, authenticated`));
    expect(migration).toMatch(new RegExp(`grant select, insert, update, delete on public\\.${table} to service_role`));
    expect(migration).not.toMatch(new RegExp(`grant [^;]*public\\.${table}[^;]* to (anon|authenticated)`));
  });

  it("stores the password only as three encrypted columns and never in clear", () => {
    const mailbox = migration.slice(migration.indexOf("create table if not exists public.email_intake_mailboxes"), migration.indexOf("create table if not exists public.email_intake_rules"));
    expect(mailbox).toMatch(/password_encrypted text not null/);
    expect(mailbox).toMatch(/password_iv text not null/);
    expect(mailbox).toMatch(/password_tag text not null/);
    expect(mailbox).not.toMatch(/\bpassword text\b/);
  });

  it("allows no unencrypted connection", () => {
    expect(migration).toMatch(/security text not null default 'tls' check \(security in \('tls', 'starttls'\)\)/);
  });

  it("holds no message body and no attachment", () => {
    const messages = migration.slice(migration.indexOf("create table if not exists public.email_intake_messages"));
    expect(messages).not.toMatch(/\b(body|content|attachment_bytes|raw|source)\b\s+(text|bytea)/i);
  });

  it("records a message once per firm", () => {
    expect(migration).toMatch(/constraint email_intake_messages_once unique \(org_id, message_key\)/);
  });

  it("is repeated, as its final shape, in schema.sql, and the version source is admitted", () => {
    expect(schema).toContain(`-- ${FILE}`);
    expect(schema).toContain("create table if not exists public.email_intake_messages");
    expect(migration).toMatch(/'email_intake'::text/);
  });

  it("declares no column twice and creates the same tables in schema.sql as in the migration", () => {
    for (const table of TABLES) {
      const body = (text: string) => {
        const start = text.indexOf(`create table if not exists public.${table} (`);
        return text.slice(start, text.indexOf("\n);", start));
      };
      const columns = body(migration)
        .split("\n")
        .map((line) => line.match(/^  ([a-z_]+) [a-z]/)?.[1])
        .filter((name): name is string => !!name && name !== "constraint");
      expect(new Set(columns).size, `${table} repeats a column`).toBe(columns.length);
      // The failure reasons grew in 20261205_16 (the schema has the final list, checked below).
      const withoutReasons = (text: string) => text.split("\n").filter((line) => !line.includes("failure_code text check")).join("\n");
      expect(withoutReasons(body(schema)), `${table} differs between schema.sql and the migration`).toBe(withoutReasons(body(migration)));
    }
  });

  it("keeps in schema.sql the failure reasons 20261205_16 ended with", () => {
    const later = readFileSync(join(backend, "migrations", "20261205_16_litt_email_intake_donna_failure_codes.sql"), "utf8");
    const list = (text: string) => text.match(/failure_code in \(([^)]*)\)/)?.[1];
    expect(list(later)).toContain("donna_key_missing");
    expect(list(schema.slice(schema.indexOf("create table if not exists public.email_intake_messages")))).toBe(list(later));
  });
});
