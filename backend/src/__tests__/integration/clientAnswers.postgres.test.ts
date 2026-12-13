import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The lawyer's answers against PostgreSQL (20261213_03): an approved answer is frozen (no update, no delete, no truncate) and its
// approval must state the hash of the very text; one open draft per request; the record of what happened is insert-only, with a row
// per kind of event shaped by its action, one 'sent' and one 'piece_removed' per answer; the question keeps the ids of its WhatsApp
// group and message (together or not at all); the outbox function queues an answer once, under the same lock and the same hourly count
// as the door's own replies; the triggers are named; the migration re-runs. Every guard is asserted ON A ROW: a row-level trigger does
// not fire on an empty table. Opt in with MIKE_TEST_POSTGRES_CONTAINER=<a supabase/postgres container>; all writes target a
// disposable database dropped afterwards. Without it the whole file is skipped (CI included: no workflow sets that variable), so
// what this file proves is NOT proven by CI; clientAnswers.migration.test.ts reads the same migration as text and clientAnswers.routes.test.ts
// proves the code around it with a stand-in of the outbox function.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_test_client_answers_${process.pid}_${Date.now()}`;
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
const TYPE = 50;
const REQUEST = 60;
const ANSWER = 70;
const GROUP = "120363111@g.us";
const TEXT = "Sí, la renovación es automática.";
// The SHA-256 of TEXT as UTF-8, lower-case hex: the hash the database computes with encode(sha256(convert_to(text, 'UTF8')), 'hex').
const HASH = "f63cec146998cb769c704a14d2e7ed03b0092d36d3a46c33a3e7b135e007edb1";
const hashOf = (text: string) => `encode(sha256(convert_to('${text}', 'UTF8')), 'hex')`;
const draft = (id = ANSWER, text = TEXT, request = REQUEST, matter = MATTER) =>
  `insert into public.client_answers(id, matter_id, request_id, body, created_by) values (${q(id)}, ${q(matter)}, ${q(request)}, '${text}', ${q(USER)})`;
const approve = (id = ANSWER, text = TEXT, hash = hashOf(TEXT)) =>
  `update public.client_answers set body = '${text}', approved_by = ${q(USER)}, approved_at = now(), text_sha256 = ${hash}, title = 'Pregunta', as_piece = true where id = ${q(id)}`;
const event = (action: string, fields: string, answer = ANSWER) =>
  `insert into public.client_answer_events(matter_id, request_id, answer_id, action, actor_user_id, text_sha256, as_piece, reason, wa_message_id) values (${q(MATTER)}, ${q(REQUEST)}, ${q(answer)}, '${action}', ${fields})`;
const enqueue = (answer = ANSWER, since = "2026-12-13 17:00:00+00", limit = 3, now = "2026-12-13 18:00:00+00", group = GROUP) =>
  `select public.enqueue_client_answer_reply(${q(ORG)}, '${group}', ${q(PROJECT)}, ${q(answer)}, timestamptz '${since}', ${limit}, timestamptz '${now}')`;

describe.skipIf(!container)("the lawyer's answers in PostgreSQL", () => {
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
    const migration = readFileSync(resolve(process.cwd(), "migrations", "20261213_03_litt_client_answers.sql"), "utf8");
    psql(migration);
    psql(migration);
  }, 180_000);

  afterAll(() => {
    if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
  }, 60_000);

  beforeEach(() => {
    // Replica mode skips the guard triggers (frozen, insert-only) for the cleanup only.
    psql(`set session_replication_role = replica;
      delete from public.client_answer_events; delete from public.whatsapp_donna_replies; delete from public.client_answers;
      delete from public.matter_requests; delete from public.matter_request_types;
      delete from public.projects; delete from public.matters; delete from public.workspaces; delete from public.org_members;
      delete from public.organizations; delete from auth.users;`);
    psql(`insert into auth.users(id, email) values (${q(USER)}, 'u@example.test');
      insert into public.organizations(id, name, kind) values (${q(ORG)}, 'Firm', 'team');
      insert into public.projects(id, name, org_id) values (${q(PROJECT)}, 'P', ${q(ORG)});
      insert into public.workspaces(id, organization_id, name) values (${q(WORKSPACE)}, ${q(ORG)}, 'W');
      insert into public.matters(id, workspace_id, name, is_retainer) values (${q(MATTER)}, ${q(WORKSPACE)}, 'Iguala', true), (${q(PLAIN_MATTER)}, ${q(WORKSPACE)}, 'Juicio', false);
      insert into public.matter_request_types(id, organization_id, seed_key, sort_order) values (${q(TYPE)}, ${q(ORG)}, 'client_query', 10);
      insert into public.matter_requests(id, matter_id, type_id, title, complexity, origin, client_question, escalation_reason, client_sender_hash, client_wa_group_jid, client_wa_message_id)
        values (${q(REQUEST)}, ${q(MATTER)}, ${q(TYPE)}, 'Pregunta', 'standard', 'client_donna', '¿Renovamos?', 'no_piece', '${"a".repeat(32)}', '${GROUP}', 'WAMSG1');`);
  });

  it("the records have exactly their two triggers each, and the migration is in the ledger once", () => {
    for (const table of ["client_answers", "client_answer_events"])
      expect(psql(`select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.${table}'::regclass and not tgisinternal`)).toBe(`${table}_guard_trigger,${table}_no_truncate_trigger`);
    expect(psql("select count(*) from public.schema_migrations where filename = '20261213_03_litt_client_answers.sql'")).toBe("1");
    expect(HASH).toHaveLength(64);
  });

  it("a draft changes while it is a draft; its approval must state the hash of the text; then it is frozen for good", () => {
    psql(draft());
    psql(`update public.client_answers set body = 'Otro texto', updated_at = now() where id = ${q(ANSWER)}`);
    // Approving with a hash that is not the text's is refused.
    expect(failure(approve(ANSWER, "Otro texto", `'${"b".repeat(64)}'`))).toContain("hash of the text");
    psql(approve(ANSWER, "Otro texto", hashOf("Otro texto")));
    // From here on: no update, no delete, no truncate (each on a row that exists).
    expect(failure(`update public.client_answers set body = 'Cambiado' where id = ${q(ANSWER)}`)).toContain("frozen");
    expect(failure(`update public.client_answers set as_piece = false where id = ${q(ANSWER)}`)).toContain("frozen");
    expect(failure(`delete from public.client_answers where id = ${q(ANSWER)}`)).toContain("never deleted");
    // A plain TRUNCATE stops first at the foreign key from the outbox; CASCADE reaches the guard itself.
    expect(failure("truncate public.client_answers cascade")).toContain("never truncated");
    expect(psql(`select body, as_piece from public.client_answers where id = ${q(ANSWER)}`)).toBe("Otro texto|t");
    expect(psql(`select text_sha256 = ${hashOf("Otro texto")} from public.client_answers where id = ${q(ANSWER)}`)).toBe("t");
  });

  it("a draft cannot change what it is about, nor start approved; one open draft per request; an approved one makes room for a new one", () => {
    psql(draft());
    expect(failure(`update public.client_answers set request_id = ${q(REQUEST + 1)} where id = ${q(ANSWER)}`)).toContain("only the text of a draft changes");
    expect(failure(`update public.client_answers set created_by = null where id = ${q(ANSWER)}`)).toContain("only the text of a draft changes");
    expect(failure(draft(ANSWER + 1))).toContain("client_answers_one_draft_idx");
    psql(approve());
    psql(draft(ANSWER + 1, "Segunda"));
    expect(psql("select count(*) from public.client_answers")).toBe("2");
    expect(failure(`insert into public.client_answers(matter_id, request_id, body, approved_at, approved_by, text_sha256, title) values (${q(MATTER)}, ${q(REQUEST)}, 'x', now(), ${q(USER)}, '${"c".repeat(64)}', 't')`)).toContain("starts as a draft");
  });

  it("the shape of an answer: text bounded and not blank, the approval all together", () => {
    expect(failure(draft(ANSWER, "   "))).toContain("body");
    expect(failure(draft(ANSWER, "x".repeat(1801)))).toContain("body");
    psql(draft(ANSWER, "x".repeat(1800)));
    // The database checks the hash before the shape: an approval without the text's hash is refused for that.
    expect(failure(`update public.client_answers set approved_at = now() where id = ${q(ANSWER)}`)).toContain("hash of the text");
    // With the right hash but no title, or no one who approved, the shape of an approval refuses it.
    const hash = hashOf("x".repeat(1800));
    expect(failure(`update public.client_answers set approved_at = now(), approved_by = ${q(USER)}, text_sha256 = ${hash}, title = null where id = ${q(ANSWER)}`)).toContain("client_answers_approval_shape");
    expect(failure(`update public.client_answers set approved_at = now(), approved_by = null, text_sha256 = ${hash}, title = 't' where id = ${q(ANSWER)}`)).toContain("client_answers_approval_shape");
  });

  it("answers belong to a private retainer matter, and to a request of that matter", () => {
    // The matter guard fires before the foreign key: a matter that is not a private retainer is refused first.
    expect(failure(draft(ANSWER, TEXT, REQUEST, PLAIN_MATTER))).toContain("private retainer matter");
    // In a retainer matter, a request that does not exist there is refused by the composite foreign key.
    expect(failure(draft(ANSWER, TEXT, REQUEST + 1, MATTER))).toContain("client_answers_request_fk");
  });

  it("the record is insert-only, each action has its shape, and an answer is sent once and its piece removed once", () => {
    psql(draft());
    psql(approve());
    psql(event("draft_saved", `${q(USER)}, '${HASH}', null, null, null`));
    psql(event("approved", `${q(USER)}, '${HASH}', true, null, null`));
    psql(event("not_sent", "null, null, null, 'switch_off', null"));
    psql(event("sent", "null, null, null, null, 'WA-1'"));
    psql(event("piece_removed", `${q(USER)}, null, null, null, null`));
    // Each shape refuses the fields of another action, and a missing one.
    expect(failure(event("sent", "null, null, null, null, null", ANSWER))).toContain("client_answer_events");
    expect(failure(event("not_sent", "null, null, null, null, null"))).toContain("client_answer_events_shape");
    expect(failure(event("not_sent", "null, null, null, 'because', null"))).toContain("reason");
    expect(failure(event("approved", `${q(USER)}, '${HASH}', null, null, null`))).toContain("client_answer_events_shape");
    expect(failure(event("draft_saved", `null, '${HASH}', null, null, null`))).toContain("client_answer_events_shape");
    expect(failure(event("sent", "null, null, null, null, 'WA-2'"))).toContain("client_answer_events_sent_once_idx");
    expect(failure(event("piece_removed", `${q(USER)}, null, null, null, null`))).toContain("client_answer_events_removed_once_idx");
    // Insert-only, on rows that exist.
    expect(failure("update public.client_answer_events set reason = null")).toContain("insert-only");
    expect(failure("delete from public.client_answer_events")).toContain("insert-only");
    expect(failure("truncate public.client_answer_events")).toContain("insert-only");
  });

  it("the question keeps the ids of its group and message together, or neither; never for any other origin", () => {
    expect(failure(`update public.matter_requests set client_wa_message_id = null where id = ${q(REQUEST)}`)).toContain("matter_requests_client_donna_shape");
    expect(failure(`update public.matter_requests set client_wa_group_jid = '${"g".repeat(129)}' where id = ${q(REQUEST)}`)).toContain("matter_requests_client_donna_shape");
    psql(`update public.matter_requests set client_wa_group_jid = null, client_wa_message_id = null where id = ${q(REQUEST)}`);
    psql(`insert into public.matter_requests(id, matter_id, type_id, title, complexity) values (${q(REQUEST + 2)}, ${q(MATTER)}, ${q(TYPE)}, 'A mano', 'standard')`);
    expect(failure(`update public.matter_requests set client_wa_group_jid = 'x@g.us', client_wa_message_id = 'm' where id = ${q(REQUEST + 2)}`)).toContain("matter_requests_client_donna_shape");
  });

  it("the outbox function queues an answer once, under the group's hourly bound shared with the door's own replies", () => {
    psql(draft());
    psql(approve());
    expect(psql(enqueue())).toBe("queued");
    expect(psql(`select status, reply_text is null, answer_id = ${q(ANSWER)}, wa_message_id = 'answer:${uid(ANSWER)}' from public.whatsapp_donna_replies`)).toBe("reserved|t|t|t");
    expect(psql(enqueue())).toBe("exists");
    expect(psql("select count(*) from public.whatsapp_donna_replies")).toBe("1");
    // The door's own reservation sees the answer's row in the hour, and an answer sees the door's.
    const reply = (message: string) =>
      `select public.reserve_whatsapp_donna_reply(${q(ORG)}, '${GROUP}', ${q(PROJECT)}, '${message}', timestamptz '2026-12-13 17:00:00+00', 3, timestamptz '2026-12-13 18:00:00+00')`;
    expect(psql(reply("M1"))).toBe("t");
    expect(psql(reply("M2"))).toBe("t");
    expect(psql(reply("M3"))).toBe("f");
    psql(draft(ANSWER + 1, "Segunda"));
    psql(approve(ANSWER + 1, "Segunda", hashOf("Segunda")));
    expect(psql(enqueue(ANSWER + 1))).toBe("bound");
    expect(psql("select count(*) from public.whatsapp_donna_replies")).toBe("3");
    // A reply that failed is queued again by the same row, once the hour has room.
    psql(`set session_replication_role = replica; update public.whatsapp_donna_replies set status = 'failed' where answer_id = ${q(ANSWER)}; delete from public.whatsapp_donna_replies where wa_message_id = 'M1'`);
    expect(psql(enqueue())).toBe("queued");
    expect(psql(`select status, attempts from public.whatsapp_donna_replies where answer_id = ${q(ANSWER)}`)).toBe("reserved|0");
    expect(psql(`select count(*) from public.whatsapp_donna_replies where answer_id = ${q(ANSWER)}`)).toBe("1");
  });

  it("is exact under a real burst: twelve sessions queue one answer once", async () => {
    psql(draft());
    psql(approve());
    const results = await Promise.all(Array.from({ length: 12 }, () => psqlAsync(enqueue(ANSWER, "2026-12-13 17:00:00+00", 20))));
    expect(results.filter((row) => row === "queued")).toHaveLength(1);
    expect(psql("select count(*) from public.whatsapp_donna_replies")).toBe("1");
  }, 120_000);

  it("the backend role reads and writes what it needs and nothing more; the browser's roles reach nothing", () => {
    expect(psql("select has_table_privilege('service_role', 'public.client_answers', 'update'), has_table_privilege('service_role', 'public.client_answers', 'delete'), has_table_privilege('service_role', 'public.client_answers', 'truncate')")).toBe("t|f|f");
    expect(psql("select has_table_privilege('service_role', 'public.client_answer_events', 'insert'), has_table_privilege('service_role', 'public.client_answer_events', 'update'), has_table_privilege('service_role', 'public.client_answer_events', 'delete')")).toBe("t|f|f");
    for (const table of ["client_answers", "client_answer_events"]) {
      expect(psql(`select has_table_privilege('anon', 'public.${table}', 'select'), has_table_privilege('authenticated', 'public.${table}', 'select'), (select relrowsecurity from pg_class where oid = 'public.${table}'::regclass)`)).toBe("f|f|t");
    }
    expect(psql("select has_function_privilege('anon', 'public.enqueue_client_answer_reply(uuid, text, uuid, uuid, timestamptz, integer, timestamptz)', 'execute'), has_function_privilege('service_role', 'public.enqueue_client_answer_reply(uuid, text, uuid, uuid, timestamptz, integer, timestamptz)', 'execute')")).toBe("f|t");
  });
});
