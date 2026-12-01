// Disposable local database only (after schema.sql or the migrations). Real concurrent
// sessions prove the member's monthly limit on jobs run with the firm's key: the
// check and the count are one step, so two jobs started together at limit - 1
// cannot both pass. The rows it makes stay (reservations are insert-only and a
// firm cannot be deleted); each run uses new ids.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = process.env.MIKE_TEST_POSTGRES_DATABASE;
const url = new URL(process.env.SUPABASE_TEST_DB_URL ?? "postgres://invalid");
if (container ? !database?.startsWith("mike_sql_") : !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
  throw new Error("Use a disposable loopback database or an explicitly named mike_sql_ test database");
}
const command = container ? "docker" : "psql";
const args = container ? ["exec", "-i", container, "psql", "-U", "postgres", "-d", database, "-XAtq", "-v", "ON_ERROR_STOP=1"] : ["-XAtq", "-v", "ON_ERROR_STOP=1"];
const env = container ? process.env : { ...process.env, PGHOST: url.hostname.replace(/[\[\]]/g, ""), PGPORT: url.port || "5432", PGDATABASE: url.pathname.slice(1), PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGCONNECT_TIMEOUT: "10" };
function session() {
  const child = spawn(command, args, { env });
  let output = "", error = "";
  const listeners = new Set();
  child.stdout.on("data", d => { output += d; for (const fn of listeners) fn(); });
  child.stderr.on("data", d => { error += d; });
  const done = new Promise((resolve, reject) => { child.on("error", reject); child.on("close", code => code === 0 ? resolve(output.trim()) : reject(new Error(error || `psql exited ${code}`))); });
  done.catch(() => {});
  return { write: sql => child.stdin.write(sql + "\n"), end: sql => child.stdin.end((sql ?? "") + "\n"), done,
    marker: text => Promise.race([new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Missing marker ${text}`)), 15000);
      const check = () => { if (output.includes(text)) { clearTimeout(timeout); listeners.delete(check); resolve(); } };
      listeners.add(check); check();
    }), done.then(() => { throw new Error(`Session ended before ${text}`); })]) };
}
async function query(sql) { const s = session(); s.end(`set statement_timeout='15s';\n${sql}`); return s.done; }

const MONTH = ["2026-12-01T06:00:00Z", "2027-01-01T06:00:00Z"];
const NEXT_MONTH = ["2027-01-01T06:00:00Z", "2027-02-01T06:00:00Z"];
const reserve = (org, user, kind, job, window = MONTH) =>
  `select public.reserve_firm_key_job('${org}','${user}','${kind}','${job}','${window[0]}','${window[1]}');`;
const lastLine = async sql => (await query(sql)).split("\n").at(-1);
const count = async (org, user) => Number(await query(`select count(*) from public.firm_key_job_reservations where org_id='${org}' and user_id='${user}';`));
// The month's rows are stamped now; the tests count them in a window around now.
const NOW_WINDOW = [new Date(Date.now() - 3600_000).toISOString(), new Date(Date.now() + 3600_000).toISOString()];
const reserveNow = (org, user, kind, job) => reserve(org, user, kind, job, NOW_WINDOW);

const ids = n => Array.from({ length: n }, () => randomUUID());
const [owner, unlimited, three, zero, pair, boundary, outsider, gone] = ids(8);
const [orgA, orgB] = ids(2);
const users = [owner, unlimited, three, zero, pair, boundary, outsider, gone];
let held;
try {
  await query(`insert into auth.users(id,email) values ${users.map(id => `('${id}','${id}@example.test')`).join(",")};
    insert into organizations(id,name,created_by) values('${orgA}','Firm A','${owner}'),('${orgB}','Firm B','${outsider}');
    insert into org_members(org_id,user_id,role,firm_key_monthly_limit) values
      ('${orgA}','${owner}','owner',null),('${orgA}','${unlimited}','member',null),('${orgA}','${three}','member',3),
      ('${orgA}','${zero}','member',0),('${orgA}','${pair}','member',2),('${orgA}','${boundary}','member',1),
      ('${orgA}','${gone}','member',1),('${orgB}','${outsider}','owner',1);`);

  // No limit: every job is reserved and counted.
  for (let n = 0; n < 5; n++) assert.equal(await lastLine(reserveNow(orgA, unlimited, "chat", randomUUID())), "ok");
  assert.equal(await count(orgA, unlimited), 5);

  // Below the limit, then at it: the next new job is refused and writes nothing.
  const first = randomUUID();
  assert.equal(await lastLine(reserveNow(orgA, three, "chat", first)), "ok");
  assert.equal(await lastLine(reserveNow(orgA, three, "playbook_review", randomUUID())), "ok");
  assert.equal(await lastLine(reserveNow(orgA, three, "tabular_run", randomUUID())), "ok");
  assert.equal(await lastLine(reserveNow(orgA, three, "chat", randomUUID())), "limit");
  assert.equal(await count(orgA, three), 3);
  // The same job again, at the limit: ok, and not counted twice.
  assert.equal(await lastLine(reserveNow(orgA, three, "chat", first)), "ok");
  assert.equal(await count(orgA, three), 3);
  // The same reference under another kind is another job.
  assert.equal(await lastLine(reserveNow(orgA, three, "workflow", first)), "limit");

  // 0 is a valid limit: nothing runs on the firm's key.
  assert.equal(await lastLine(reserveNow(orgA, zero, "chat", randomUUID())), "limit");
  assert.equal(await count(orgA, zero), 0);

  // Another member and another firm are untouched by a member at the limit.
  assert.equal(await lastLine(reserveNow(orgA, unlimited, "chat", randomUUID())), "ok");
  assert.equal(await lastLine(reserveNow(orgB, outsider, "chat", randomUUID())), "ok");
  assert.equal(await lastLine(reserveNow(orgB, outsider, "chat", randomUUID())), "limit");
  // A person is counted only in the firm they are a member of.
  await assert.rejects(query(reserveNow(orgB, three, "chat", randomUUID())), /not a member/);
  assert.equal(await count(orgB, three), 0);
  // A window that is not a month it can count (inverted or empty) is refused, and counts nothing.
  await assert.rejects(query(reserve(orgA, unlimited, "chat", randomUUID(), [NOW_WINDOW[1], NOW_WINDOW[0]])), /window that ends after it starts/);
  await assert.rejects(query(reserve(orgA, unlimited, "chat", randomUUID(), [MONTH[0], MONTH[0]])), /window that ends after it starts/);

  // Two sessions at limit - 1: the second waits for the first, then is refused.
  assert.equal(await lastLine(reserveNow(orgA, pair, "chat", randomUUID())), "ok");
  held = session();
  held.write(`begin; ${reserveNow(orgA, pair, "chat", randomUUID())}\n\\echo RESERVED`);
  await held.marker("RESERVED");
  const application = `mike_firm_key_${randomUUID()}`;
  const second = query(`set application_name='${application}'; ${reserveNow(orgA, pair, "chat", randomUUID())}`);
  let waiting = false;
  for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
    waiting = await query(`select exists(select 1 from pg_stat_activity where application_name='${application}' and wait_event_type='Lock');`) === "t";
    if (!waiting) await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(waiting, "the second job waits for the first member's reservation");
  held.end("commit;"); await held.done; held = null;
  assert.equal((await second).split("\n").at(-1), "limit");
  assert.equal(await count(orgA, pair), 2);

  // Many pairs started together at limit - 1: exactly one passes each time.
  for (let trial = 0; trial < 8; trial++) {
    const racer = randomUUID();
    users.push(racer);
    await query(`insert into auth.users(id,email) values('${racer}','${racer}@example.test');
      insert into org_members(org_id,user_id,role,firm_key_monthly_limit) values('${orgA}','${racer}','member',3);`);
    for (let n = 0; n < 2; n++) assert.equal(await lastLine(reserveNow(orgA, racer, "chat", randomUUID())), "ok");
    const answers = await Promise.all(Array.from({ length: 4 }, () => lastLine(reserveNow(orgA, racer, "chat", randomUUID()))));
    assert.deepEqual(answers.slice().sort(), ["limit", "limit", "limit", "ok"]);
    assert.equal(await count(orgA, racer), 3);
  }

  // Month boundary: last month's jobs do not count; the window is [start, end).
  await query(`insert into public.firm_key_job_reservations(org_id,user_id,kind,job_ref,created_at) values
    ('${orgA}','${boundary}','chat','${randomUUID()}','2026-12-01T05:59:59Z');`);
  assert.equal(await lastLine(reserve(orgA, boundary, "chat", randomUUID(), MONTH)), "ok");
  assert.equal(await lastLine(reserve(orgA, boundary, "chat", randomUUID(), MONTH)), "limit");
  // A job stamped exactly at the end of the month counts in the next one.
  await query(`insert into public.firm_key_job_reservations(org_id,user_id,kind,job_ref,created_at) values
    ('${orgA}','${boundary}','chat','${randomUUID()}','2027-01-01T06:00:00Z');`);
  assert.equal(await lastLine(reserve(orgA, boundary, "chat", randomUUID(), NEXT_MONTH)), "limit");

  // The administrators' counts for a month.
  const counts = await query(`select user_id||'='||jobs from public.firm_key_job_counts('${orgA}','${NOW_WINDOW[0]}','${NOW_WINDOW[1]}') order by 1;`);
  assert.ok(counts.split("\n").includes(`${unlimited}=6`));
  assert.ok(counts.split("\n").includes(`${three}=3`));

  // A member removed and added again keeps the month's count and starts without a limit.
  assert.equal(await lastLine(reserveNow(orgA, gone, "chat", randomUUID())), "ok");
  assert.equal(await lastLine(reserveNow(orgA, gone, "chat", randomUUID())), "limit");
  await query(`delete from org_members where org_id='${orgA}' and user_id='${gone}'; insert into org_members(org_id,user_id,role) values('${orgA}','${gone}','member');`);
  assert.equal(await count(orgA, gone), 1);
  assert.equal(await query(`select firm_key_monthly_limit is null from org_members where org_id='${orgA}' and user_id='${gone}';`), "t");
  assert.equal(await lastLine(reserveNow(orgA, gone, "chat", randomUUID())), "ok");

  // The records are insert-only, the limit is never negative, and only the backend's role runs the function.
  await assert.rejects(query(`update public.firm_key_job_reservations set kind='chat' where org_id='${orgA}';`), /insert-only/);
  await assert.rejects(query(`delete from public.firm_key_job_reservations where org_id='${orgA}';`), /insert-only/);
  await assert.rejects(query(`truncate public.firm_key_job_reservations;`), /insert-only/);
  await assert.rejects(query(`update org_members set firm_key_monthly_limit=-1 where org_id='${orgA}' and user_id='${three}';`), /firm_key_monthly_limit_check/);
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(query(`set role ${role}; ${reserveNow(orgA, three, "chat", randomUUID())}`), /permission denied/);
    await assert.rejects(query(`set role ${role}; select count(*) from public.firm_key_job_reservations;`), /permission denied/);
  }
  assert.equal(await lastLine(`set role service_role; ${reserveNow(orgA, three, "chat", first)}`), "ok");
  console.log("Firm key job reservation: limits, the same job twice, concurrent sessions, other members and firms, the month boundary, re-added members and privileges hold.");
} finally {
  if (held) { held.end("rollback;"); await held.done.catch(() => {}); }
}
