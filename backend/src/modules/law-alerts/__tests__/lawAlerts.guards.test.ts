import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

// The migration of law_alert_runs says what the code relies on: no foreign
// key to an account, backend-only access, rows that are never changed.

const migrationsDir = resolve(__dirname, "../../../../migrations");
const file = readdirSync(migrationsDir).find((name) => /^20261209_08_litt_law_alert_runs\.sql$/.test(name));
const sql = file ? readFileSync(join(migrationsDir, file), "utf8").toLowerCase() : "";

describe("law_alert_runs migration", () => {
  it("exists as the next free 20261209 number", () => {
    expect(file).toBe("20261209_08_litt_law_alert_runs.sql");
  });
  it("is insert-only, backend-only, with RLS on", () => {
    expect(sql).toMatch(/create table if not exists public\.law_alert_runs/);
    expect(sql).toMatch(/before update or delete on public\.law_alert_runs/);
    expect(sql).toMatch(/alter table public\.law_alert_runs enable row level security/);
    expect(sql).toMatch(/revoke all on public\.law_alert_runs from public, anon, authenticated/);
    expect(sql).toMatch(/grant select, insert on public\.law_alert_runs to service_role/);
    expect(sql).not.toMatch(/grant [^;]*(update|delete)[^;]* to service_role/);
    expect(sql).not.toMatch(/to authenticated/);
  });
  it("has no foreign key to an account or the organization, so erasing is never blocked", () => {
    expect(sql).not.toMatch(/references\s+(auth\.users|public\.organizations)/);
  });
  it("holds no notice content", () => {
    for (const column of ["title", "notice_url", "body", "text", "token", "summary"]) {
      expect(sql, column).not.toMatch(new RegExp(`\\b${column}\\b\\s+(text|jsonb|varchar)`));
    }
  });
  it("has the failure codes the code maps", () => {
    for (const code of ["no_connection", "revoked", "quota", "service_down", "invalid_response", "switch_off", "not_allowed"]) {
      expect(sql).toContain(`'${code}'`);
    }
  });
});

const sweepFile = readdirSync(migrationsDir).find((name) => /^20261209_11_litt_law_alert_sweep\.sql$/.test(name));
const sweepSql = sweepFile ? readFileSync(join(migrationsDir, sweepFile), "utf8").toLowerCase() : "";

describe("law_alert_sweep migration", () => {
  it("is the next free 20261209 number and is in schema.sql and its ledger", () => {
    expect(sweepFile).toBe("20261209_11_litt_law_alert_sweep.sql");
    const schema = readFileSync(resolve(migrationsDir, "../schema.sql"), "utf8");
    expect(schema).toContain("-- 20261209_11_litt_law_alert_sweep.sql");
    expect(schema).toContain("('20261209_11_litt_law_alert_sweep.sql')");
  });
  it("creates the four tables, each with RLS on and no write for the browser", () => {
    for (const table of ["matter_law_alert_settings", "law_alert_sweeps", "law_alert_notices", "law_alerts"]) {
      expect(sweepSql).toMatch(new RegExp(`create table if not exists public\\.${table}\\b`));
      expect(sweepSql).toMatch(new RegExp(`alter table public\\.${table} enable row level security`));
      expect(sweepSql).toMatch(new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`));
    }
    expect(sweepSql).not.toMatch(/grant [^;]*(insert|update|delete)[^;]* to authenticated/);
    // Nothing is ever deleted by the backend.
    expect(sweepSql).not.toMatch(/grant [^;]*delete[^;]* to service_role/);
  });
  it("has no foreign key to an account or a firm", () => {
    expect(sweepSql).not.toMatch(/references\s+(auth\.users|public\.organizations)/);
  });
  it("holds no law text and no token", () => {
    for (const column of ["body", "text_of_law", "content", "token", "summary"])
      expect(sweepSql, column).not.toMatch(new RegExp(`\\b${column}\\b\\s+(text|jsonb|varchar)`));
  });
  it("is re-runnable: tables if not exists, triggers and policies dropped first", () => {
    expect(sweepSql.match(/create trigger/g)?.length).toBe(sweepSql.match(/drop trigger if exists/g)?.length);
    expect(sweepSql.match(/create policy/g)?.length).toBe(sweepSql.match(/drop policy if exists/g)?.length);
  });
});

const internalFile = readdirSync(migrationsDir).find((name) => /^20261209_12_litt_law_alert_sweep_internal_failure\.sql$/.test(name));
const internalSql = internalFile ? readFileSync(join(migrationsDir, internalFile), "utf8").toLowerCase() : "";

describe("law_alert_sweep internal-failure migration", () => {
  it("adds the 'internal' code, re-runnably, and is in schema.sql and its ledger", () => {
    expect(internalFile).toBe("20261209_12_litt_law_alert_sweep_internal_failure.sql");
    expect(internalSql).toMatch(/drop constraint if exists law_alert_sweeps_failure_code_check/);
    expect(internalSql).toContain("'internal'");
    // it does not make the table writable by anyone else
    expect(internalSql).not.toMatch(/\bgrant\b/);
    const schema = readFileSync(resolve(migrationsDir, "../schema.sql"), "utf8");
    expect(schema).toContain("-- 20261209_12_litt_law_alert_sweep_internal_failure.sql");
    expect(schema).toContain("('20261209_12_litt_law_alert_sweep_internal_failure.sql')");
  });
});
