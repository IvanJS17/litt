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
