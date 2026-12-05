import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The migration of the follow-ups (20261204_12), read as text.
const backend = resolve(__dirname, "../../../..");
const FILE = "20261204_12_litt_email_intake_rules_personal.sql";
const migration = readFileSync(join(backend, "migrations", FILE), "utf8");
const schema = readFileSync(join(backend, "schema.sql"), "utf8");
const TABLES = ["email_intake_authorizations", "email_intake_personal_mailboxes"];

describe("migration 20261204_12 (direct rules and personal mailboxes)", () => {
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

  it("backfills a Microsoft 365 mailbox connected before the sentinel existed to the sentinel, worldwide and regional hosts included", () => {
    const backfill = migration.slice(migration.indexOf("update public.email_intake_mailboxes"), migration.indexOf("alter table public.email_intake_rules"));
    expect(backfill).toMatch(/set authserv_id = 'unverifiable\.invalid'/);
    for (const host of ["outlook.office365.com", "outlook.office.com", "outlook.office.de", "outlook.office365.us"]) {
      expect(backfill).toContain(`'${host}'`);
    }
  });

  it("the direct switch is off by default and only a rule of the firm's mailbox can have it on", () => {
    expect(migration).toMatch(/add column if not exists direct boolean not null default false/);
    expect(migration).toMatch(/check \(not direct or mailbox_user_id is null\)/);
  });

  it("a personal password is only the three encrypted columns", () => {
    const personal = migration.slice(migration.indexOf("create table if not exists public.email_intake_personal_mailboxes"));
    expect(personal).toMatch(/password_encrypted text not null/);
    expect(personal).not.toMatch(/\bpassword text\b/);
    expect(personal).toMatch(/security in \('tls', 'starttls'\)/);
  });

  it("a rule is unique per mailbox, and the same text is in schema.sql", () => {
    expect(migration).toMatch(/email_intake_rules_once_idx[\s\S]*coalesce\(mailbox_user_id/);
    expect(schema).toContain(`-- ${FILE}`);
    expect(schema).toContain("create table if not exists public.email_intake_personal_mailboxes");
  });

  it("leaving, removal and erasure of an account delete the person's authorization, credential, rules and waiting mail", () => {
    for (const text of [migration, schema]) {
      const fn = text.slice(text.indexOf("function public.email_intake_cleanup_departed_member"));
      expect(fn).toMatch(/delete from public\.email_intake_authorizations where org_id = old\.org_id and user_id = old\.user_id/);
      expect(fn).toMatch(/delete from public\.email_intake_personal_mailboxes where org_id = old\.org_id and user_id = old\.user_id/);
      expect(fn).toMatch(/delete from public\.email_intake_rules where org_id = old\.org_id and mailbox_user_id = old\.user_id/);
      expect(fn).toMatch(/delete from public\.email_intake_messages[\s\S]*mailbox_user_id = old\.user_id/);
      expect(fn).toMatch(/after delete\s+on public\.org_members\s+for each row execute function public\.email_intake_cleanup_departed_member/);
    }
  });
});
