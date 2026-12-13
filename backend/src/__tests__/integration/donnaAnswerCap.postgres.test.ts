import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The assistant's monthly cap of answers and the group door's hourly bound, against PostgreSQL (20261213_01 and _02):
// the cap record is insert-only; the reservation function is EXACT under real concurrency (separate database sessions racing on the
// advisory lock); 'prueba' never counts; a question's result consumes its place; a place held by a process that died is given back
// after the hold; the month's edges; the reply function bounds an hour of one group under a burst; the indexes exist; the migration
// re-runs. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes target a disposable database dropped
// afterwards. Without it the whole file is skipped (CI included: no workflow sets that variable), so what this file proves is NOT
// proven by CI; the in-memory suites prove the code around it with a stand-in of the same two functions.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_donna_cap_${process.pid}_${Date.now()}`;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const q = (n: number) => `'${uid(n)}'`;
const args = ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"];
const psql = (query: string) => execFileSync("docker", args, { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const psqlAsync = (query: string) =>
  new Promise<string>((resolveRun, reject) => {
    const child = execFile("docker", args, { encoding: "utf8" }, (error, stdout) => (error ? reject(error) : resolveRun(stdout.trim())));
    child.stdin!.end(query);
  });
const failure = (query: string): string => {
  try {
    psql(query);
  } catch (error) {
    return String((error as { stderr?: unknown }).stderr ?? error);
  }
  throw new Error("expected the statement to fail");
};

const USER = 1;
const ORG = 10;
const WORKSPACE = 20;
const MATTER = 30;
const PLAIN_MATTER = 31;
const PROJECT = 40;
const MONTH = "timestamptz '2026-12-01 06:00:00+00', timestamptz '2027-01-01 06:00:00+00'";
const reserve = (when: string, reserveIt = true, matter = MATTER, door = "whatsapp") =>
  `select o_allowed, o_used, o_cap, o_reservation_id is not null from public.reserve_client_assistant_answer(${q(matter)}, '${door}', ${MONTH}, timestamptz '${when}', 50, 300, ${reserveIt})`;
const capRow = (value: number) => `insert into public.client_assistant_cap_events(matter_id, monthly_cap, actor_user_id) values (${q(MATTER)}, ${value}, ${q(USER)})`;
const event = (result: "answered" | "escalated", door: string, at: string, reservation: string | null = null) =>
  `insert into public.client_assistant_events(matter_id, door, result, reason, cited, question_sha256, question_chars, question_text, answer_text, created_at, reservation_id)
   values (${q(MATTER)}, '${door}', '${result}', ${result === "answered" ? "null" : "'no_piece'"}, ${result === "answered" ? `'[{"document_id":"d","version_id":"v","version_number":1}]'::jsonb` : "'[]'::jsonb"}, '${"a".repeat(64)}', 3, 'abc', 'Respuesta', timestamptz '${at}', ${reservation ? `'${reservation}'` : "null"})`;
const TRIGGERS = (table: string) => `${table}_guard_trigger,${table}_no_truncate_trigger`;

describe.skipIf(!container)("the assistant's answer cap and the door's hourly bound in PostgreSQL", () => {
  let created = false;
  beforeAll(() => {
    execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
    created = true;
    psql(`create schema auth;
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
    psql(readFileSync(resolve(process.cwd(), "schema.sql"), "utf8"));
    // Re-running the migration over the final shape must be a no-op.
    for (const name of ["20261213_01_litt_whatsapp_donna_reply_reserve.sql", "20261213_02_litt_donna_answer_cap.sql"]) {
      const migration = readFileSync(resolve(process.cwd(), "migrations", name), "utf8");
      psql(migration);
      psql(migration);
    }
  }, 180_000);

  afterAll(() => {
    if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
  }, 60_000);

  beforeEach(() => {
    // Replica mode skips the guard triggers (insert-only) for the cleanup only.
    psql(`set session_replication_role = replica;
      truncate public.client_assistant_cap_events, public.client_assistant_reservations, public.client_assistant_events cascade;
      delete from public.whatsapp_donna_replies;
      delete from public.projects;
      delete from public.matters; delete from public.workspaces; delete from public.org_members;
      delete from public.organizations; delete from auth.users;`);
    psql(`insert into auth.users(id, email) values (${q(USER)}, 'u@example.test');
      insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
      insert into public.projects(id, name, org_id) values (${q(PROJECT)}, 'P', ${q(ORG)});
      insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
      insert into public.matters(id, workspace_id, name, is_retainer) values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);`);
  });

  it("the records have exactly their two triggers each, and the migration is in the ledger once", () => {
    for (const table of ["client_assistant_cap_events", "client_assistant_reservations"])
      expect(psql(`select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.${table}'::regclass and not tgisinternal`)).toBe(TRIGGERS(table));
    for (const name of ["20261213_01_litt_whatsapp_donna_reply_reserve.sql", "20261213_02_litt_donna_answer_cap.sql"])
      expect(psql(`select count(*) from public.schema_migrations where filename = '${name}'`)).toBe("1");
  });

  it("the cap record is insert-only, for a private retainer matter, from 0 to 2000", () => {
    psql(capRow(0));
    psql(capRow(2000));
    expect(failure(capRow(-1))).toContain("monthly_cap");
    expect(failure(capRow(2001))).toContain("monthly_cap");
    expect(failure(capRow(5).replace(q(MATTER), q(PLAIN_MATTER)))).toContain("private retainer matter");
    expect(failure("update public.client_assistant_cap_events set monthly_cap = 1")).toContain("insert-only");
    expect(failure("delete from public.client_assistant_cap_events")).toContain("insert-only");
    expect(failure("truncate public.client_assistant_cap_events")).toContain("insert-only");
    // A row-level guard fires only on a row: hold one seat first, then try to change it.
    psql(reserve("2026-12-12 18:00:00+00"));
    expect(psql("select count(*) from public.client_assistant_reservations")).toBe("1");
    expect(failure("update public.client_assistant_reservations set created_at = now()")).toContain("insert-only");
    expect(failure("delete from public.client_assistant_reservations")).toContain("insert-only");
  });

  it("with no row the cap is the default; the latest row wins; 0 allows nothing", () => {
    expect(psql(reserve("2026-12-12 18:00:00+00", false))).toBe("t|0|50|f");
    psql(capRow(3));
    psql(capRow(0));
    expect(psql(reserve("2026-12-12 18:00:00+00", false))).toBe("f|0|0|f");
    expect(psql(reserve("2026-12-12 18:00:00+00"))).toBe("f|0|0|f");
  });

  it("counts answered results of real doors inside the month only; 'prueba', escalations and other months do not count", () => {
    psql(capRow(10));
    psql(event("answered", "whatsapp", "2026-12-05 12:00:00+00"));
    psql(event("answered", "prueba", "2026-12-05 12:00:00+00"));
    psql(event("escalated", "whatsapp", "2026-12-05 12:00:00+00"));
    psql(event("answered", "whatsapp", "2026-12-01 05:59:59+00"));
    psql(event("answered", "whatsapp", "2027-01-01 06:00:00+00"));
    expect(psql(reserve("2026-12-12 18:00:00+00", false))).toBe("t|1|10|f");
  });

  it("a place is held until its result consumes it, and one whose process died is given back after the hold", () => {
    psql(capRow(1));
    expect(psql(reserve("2026-12-12 18:00:00+00"))).toBe("t|1|1|t");
    expect(psql(reserve("2026-12-12 18:00:30+00"))).toBe("f|1|1|f");
    // Past the hold (300 s) the dead process's place is free again.
    expect(psql(reserve("2026-12-12 18:06:00+00"))).toBe("t|1|1|t");
    // A hand-over result consumes its place without using the cap.
    const held = psql("select id from public.client_assistant_reservations order by seq limit 1");
    psql(event("escalated", "whatsapp", "2026-12-12 18:00:40+00", held));
    expect(failure(event("escalated", "whatsapp", "2026-12-12 18:00:41+00", held))).toContain("client_assistant_events_reservation_idx");
    expect(psql(reserve("2026-12-12 18:00:50+00", false))).toBe("f|1|1|f");
  });

  it("is exact under a real burst: twelve sessions at once for a cap of four take exactly four places", async () => {
    psql(capRow(4));
    const results = await Promise.all(Array.from({ length: 12 }, () => psqlAsync(reserve("2026-12-12 18:00:00+00"))));
    expect(results.filter((row) => row.startsWith("t|"))).toHaveLength(4);
    expect(psql("select count(*) from public.client_assistant_reservations")).toBe("4");
  }, 120_000);

  it("(R1) the group's hour is exact under a real burst: twelve sessions for a bound of three reserve exactly three rows, a message once", async () => {
    const reply = (message: string, limit = 3) =>
      `select public.reserve_whatsapp_donna_reply(${q(ORG)}, '1@g.us', ${q(PROJECT)}, '${message}', timestamptz '2026-12-12 17:00:00+00', ${limit}, timestamptz '2026-12-12 18:00:00+00')`;
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => psqlAsync(reply(`M${i}`))));
    expect(results.filter((row) => row === "t")).toHaveLength(3);
    expect(psql("select count(*) from public.whatsapp_donna_replies where status = 'reserved' and reply_text is null")).toBe("3");
    // The same message is not reserved twice; a row given back does not use the hour.
    expect(psql(reply("M-again", 3))).toBe("f");
    psql("update public.whatsapp_donna_replies set status = 'released' where wa_message_id = (select min(wa_message_id) from public.whatsapp_donna_replies)");
    expect(psql(reply("M-new", 3))).toBe("t");
    expect(psql(reply((psql("select max(wa_message_id) from public.whatsapp_donna_replies where status = 'reserved'")), 99))).toBe("f");
  }, 120_000);

  it("(R3) the indexes the hourly count and the sweep use exist, and the new states are the only ones the table takes", () => {
    for (const index of ["whatsapp_donna_replies_group_hour_idx", "whatsapp_donna_replies_reserved_idx", "whatsapp_donna_replies_pending_idx"])
      expect(psql(`select count(*) from pg_indexes where schemaname = 'public' and indexname = '${index}'`)).toBe("1");
    const row = (status: string) =>
      `insert into public.whatsapp_donna_replies(org_id, group_jid, project_id, wa_message_id, status) values (${q(ORG)}, '2@g.us', ${q(PROJECT)}, '${status}', '${status}')`;
    psql(row("reserved"));
    psql(row("released"));
    expect(failure(row("weird"))).toContain("whatsapp_donna_replies_status_check");
  });

  it("the functions and tables are the backend role's only", () => {
    for (const fn of ["reserve_client_assistant_answer", "reserve_whatsapp_donna_reply"])
      expect(psql(`select count(*) from information_schema.routine_privileges where routine_schema = 'public' and routine_name = '${fn}' and grantee in ('anon', 'authenticated', 'PUBLIC')`)).toBe("0");
    for (const table of ["client_assistant_cap_events", "client_assistant_reservations"]) {
      expect(psql(`select rowsecurity::text from pg_tables where schemaname = 'public' and tablename = '${table}'`)).toBe("true");
      expect(psql(`select count(*) from information_schema.role_table_grants where table_schema = 'public' and table_name = '${table}' and grantee in ('anon', 'authenticated', 'PUBLIC')`)).toBe("0");
    }
  });

  it("a request or an event may carry the reason cap_reached", () => {
    psql(`insert into public.client_assistant_events(matter_id, door, result, reason, question_sha256, question_chars, question_text, answer_text)
          values (${q(MATTER)}, 'whatsapp', 'escalated', 'cap_reached', '${"a".repeat(64)}', 3, 'abc', 'Respuesta')`);
    expect(failure(`insert into public.client_assistant_events(matter_id, door, result, reason, question_sha256, question_chars, question_text, answer_text)
          values (${q(MATTER)}, 'whatsapp', 'escalated', 'surprise', '${"a".repeat(64)}', 3, 'abc', 'Respuesta')`)).toContain("client_assistant_events_reason_check");
  });
});
